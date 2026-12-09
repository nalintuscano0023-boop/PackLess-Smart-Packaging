import { describe, expect, it } from 'vitest';
import {
  buildAnalysisMessages,
  calibrate2DFromReference,
  classifyBoxImageContent,
  classifyProductImageContent,
  estimateBoxDimensionsFromAnalysis,
  estimateOrthogonalFromReference,
  hasValidImageMagicBytes,
  inferProductSuggestions,
  parsePrintedBoxText,
  validatePhotoFile,
} from './boxPhotoAnalyzer';
import { evaluatePackagingWorkflow, optimizePackaging } from './optimizer';
import { DEFAULT_SETTINGS } from '../data/presets';
import {
  DEMO_BOX_PRESETS,
  SAMPLE_SCENARIOS,
  STARTER_SAVED_PRODUCTS,
} from '../test/fixtures';
import {
  deleteBoxPhoto,
  loadAllBoxPhotos,
  loadBoxPhoto,
  saveBoxPhoto,
} from '../storage/photoStore';
import { BoxOption, ProductSpec } from '../types/packaging';

describe('PackLess Box Photo Analysis & Storage', () => {
  it('accepts JPG/PNG/WebP uploads and rejects invalid types, empty files, and oversized files', () => {
    expect(validatePhotoFile({ type: 'image/jpeg', size: 250_000 }).valid).toBe(true);
    expect(validatePhotoFile({ type: 'image/png', size: 120_000 }).valid).toBe(true);
    expect(validatePhotoFile({ type: 'image/webp', size: 90_000 }).valid).toBe(true);

    expect(validatePhotoFile({ type: 'image/svg+xml', size: 1024 }).valid).toBe(false);
    expect(validatePhotoFile({ type: 'text/html', size: 512 }).valid).toBe(false);
    expect(validatePhotoFile({ type: 'image/jpeg', size: 0 }).valid).toBe(false);
    expect(validatePhotoFile({ type: 'image/jpeg', size: 20 * 1024 * 1024 }).valid).toBe(false);
  });

  it('verifies image magic bytes and rejects spoofed files renamed to .jpg', () => {
    const jpegHeader = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const webpHeader = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
    ]);
    const spoofedSvg = new TextEncoder().encode('<svg onload=alert(1)>');

    expect(hasValidImageMagicBytes(jpegHeader)).toBe(true);
    expect(hasValidImageMagicBytes(pngHeader)).toBe(true);
    expect(hasValidImageMagicBytes(webpHeader)).toBe(true);
    expect(hasValidImageMagicBytes(spoofedSvg)).toBe(false);
  });

  it('extracts printed dimensions, units, and packaging cues from box stamp text', () => {
    const metric = parsePrintedBoxText('INSIDE 30 x 20 x 15 cm DOUBLE WALL');
    expect(metric.length).toBe(30);
    expect(metric.width).toBe(20);
    expect(metric.height).toBe(15);
    expect(metric.unit).toBe('cm');
    expect(metric.dimensionBasisHint).toBe('internal');
    expect(metric.materialHint).toBe('double-wall');
    expect(metric.missingFields).toEqual([]);

    const imperial = parsePrintedBoxText('12" x 8" x 6" RETURNABLE CARTON');
    expect(imperial.length).toBe(12);
    expect(imperial.width).toBe(8);
    expect(imperial.height).toBe(6);
    expect(imperial.unit).toBe('in');
    expect(imperial.reusableHint).toBe(true);
    expect(imperial.missingFields).toEqual([]);

    const labeled = parsePrintedBoxText('L: 280 mm W: 200 mm H: 140 mm');
    expect(labeled.length).toBe(280);
    expect(labeled.width).toBe(200);
    expect(labeled.height).toBe(140);
    expect(labeled.unit).toBe('mm');
  });

  it('handles partial and missing dimensions honestly without inventing numbers', () => {
    const partial = parsePrintedBoxText('Top stamp: 24 x 18 cm');
    expect(partial.length).toBe(24);
    expect(partial.width).toBe(18);
    expect(partial.height).toBeNull();
    expect(partial.unit).toBe('cm');
    expect(partial.missingFields).toEqual(['height']);

    const partialMsg = buildAnalysisMessages(partial, true, true, true);
    expect(partialMsg.status).toBe('printed-partial');

    const empty = parsePrintedBoxText('Kraft corrugated box no numbers');
    expect(empty.length).toBeNull();
    expect(empty.width).toBeNull();
    expect(empty.height).toBeNull();
    expect(empty.unit).toBeNull();

    const emptyMsg = buildAnalysisMessages(empty, true, true, false);
    expect(emptyMsg.status).toBe('needs-confirmation');
    expect(emptyMsg.cautionMessage).toContain('cannot measure physical box size');
  });

  it('stores validated raster photos safely outside localStorage and feeds confirmed boxes to optimizer', async () => {
    const validTinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const xssSvg = 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9ImFsZXJ0KDEpIi8+';

    expect(await saveBoxPhoto('box-photo-test', xssSvg)).toBe(false);
    expect(await saveBoxPhoto('box-photo-test', validTinyPng)).toBe(true);
    expect(await loadBoxPhoto('box-photo-test')).toBe(validTinyPng);

    const map = await loadAllBoxPhotos(['box-photo-test', 'missing-box']);
    expect(map['box-photo-test']).toBe(validTinyPng);
    expect(map['missing-box']).toBeUndefined();

    await deleteBoxPhoto('box-photo-test');
    expect(await loadBoxPhoto('box-photo-test')).toBeNull();

    // Verify a confirmed photo box optimizes properly in the existing engine
    const photoBox: BoxOption = {
      id: 'box-photo-test',
      name: 'Photo Box 24x18x12',
      length: 24,
      width: 18,
      height: 12,
      dimensionUnit: 'cm',
      dimensionBasis: 'internal',
      materialType: 'single-wall',
      wallThicknessMm: 3,
      boardGsm: 450,
      availableQty: 50,
      hasPhoto: true,
      dimensionsConfirmed: true,
    };

    const legacyBox: BoxOption = {
      id: 'box-legacy-big',
      name: 'Oversized Carton',
      length: 44,
      width: 34,
      height: 24,
      dimensionUnit: 'cm',
      dimensionBasis: 'internal',
      materialType: 'double-wall',
      wallThicknessMm: 6,
      boardGsm: 780,
      availableQty: 100,
    };

    const product: ProductSpec = {
      name: 'Ceramic Cup',
      length: 14,
      width: 12,
      height: 8,
      dimensionUnit: 'cm',
      weight: 450,
      weightUnit: 'g',
      fragile: true,
      allowRotation: true,
      keepUpright: true,
    };

    // Fragile needs 20mm/side => 18 x 16 x 12 cm => Photo Box (24x18x12) height=12cm fits cleanly!
    const result = optimizePackaging(product, [photoBox, legacyBox], DEFAULT_SETTINGS, legacyBox.id);
    expect(result.recommended?.box.id).toBe('box-photo-test');
    expect(result.comparison?.surfaceAreaSavedCm2).toBeGreaterThan(0);
  });

  it('provides 3 Demo Products and 3 Demo Boxes that produce meaningful real optimization results', () => {
    expect(SAMPLE_SCENARIOS.map((s) => s.label)).toEqual(['Shoes', 'Water Bottle', 'Smartphone']);
    expect(DEMO_BOX_PRESETS.map((b) => b.label)).toEqual(['Small Box', 'Medium Box', 'Large Box']);

    for (const sc of SAMPLE_SCENARIOS) {
      expect(sc.imagePath).toMatch(/^\/demo-products\/[a-z0-9-]+\.png$/);
    }

    for (const preset of DEMO_BOX_PRESETS) {
      expect(preset.box.isDemo).toBe(true);
      expect(preset.box.hasPhoto).toBe(true);
      expect(preset.imagePath).toMatch(/^\/demo-boxes\/[a-z0-9-]+\.png$/);
    }

    const demoBoxes = DEMO_BOX_PRESETS.map((p) => p.box);
    const largeDemoId = 'demo-box-large';

    const smartphone = SAMPLE_SCENARIOS.find((s) => s.id === 'smartphone')!.product;
    const resPhone = optimizePackaging(smartphone, demoBoxes, DEFAULT_SETTINGS, largeDemoId);
    expect(resPhone.recommended?.box.id).toBe('demo-box-small');
    expect(resPhone.comparison?.surfaceAreaSavedPct).toBeGreaterThan(50);

    const bottle = SAMPLE_SCENARIOS.find((s) => s.id === 'water-bottle')!.product;
    const resBottle = optimizePackaging(bottle, demoBoxes, DEFAULT_SETTINGS, largeDemoId);
    expect(resBottle.recommended?.box.id).toBe('demo-box-medium');
    expect(resBottle.evaluations.find((e) => e.box.id === 'demo-box-small')?.status).toBe('rejected');
    expect(resBottle.comparison?.surfaceAreaSavedPct).toBeGreaterThan(20);

    const shoes = SAMPLE_SCENARIOS.find((s) => s.id === 'shoes')!.product;
    const resShoes = optimizePackaging(shoes, demoBoxes, DEFAULT_SETTINGS, largeDemoId);
    expect(resShoes.recommended?.box.id).toBe('demo-box-large');
    expect(resShoes.evaluations.find((e) => e.box.id === 'demo-box-small')?.status).toBe('rejected');
    expect(resShoes.evaluations.find((e) => e.box.id === 'demo-box-medium')?.status).toBe('rejected');
  });

  it('validates product & box selections and evaluates checked demo boxes with baseline comparison in evaluatePackagingWorkflow', () => {
    const demoBoxes = DEMO_BOX_PRESETS.map((p) => p.box);
    const smartphone = SAMPLE_SCENARIOS.find((s) => s.id === 'smartphone')!.product;
    const bottle = SAMPLE_SCENARIOS.find((s) => s.id === 'water-bottle')!.product;
    const shoes = SAMPLE_SCENARIOS.find((s) => s.id === 'shoes')!.product;

    // 1. No available boxes checked
    const noBoxRun = evaluatePackagingWorkflow(
      smartphone,
      [],
      demoBoxes,
      DEFAULT_SETTINGS,
      'demo-box-large'
    );
    expect(noBoxRun.ready).toBe(false);
    expect(noBoxRun.errorMessage).toBe('Select or add at least one available box in Step 2.');

    // 2. Invalid product dimensions
    const invalidProduct: ProductSpec = { ...smartphone, length: 0 };
    const invalidProductRun = evaluatePackagingWorkflow(
      invalidProduct,
      demoBoxes,
      demoBoxes,
      DEFAULT_SETTINGS,
      'demo-box-large'
    );
    expect(invalidProductRun.ready).toBe(false);
    expect(invalidProductRun.errorMessage).toContain('Product length');

    // 3. Smartphone with Small & Medium selected in Step 2, while Large is selected as baseline in Step 3
    const phoneSubset = demoBoxes.filter((b) => b.id !== 'demo-box-large');
    const phoneRun = evaluatePackagingWorkflow(
      smartphone,
      phoneSubset,
      demoBoxes,
      DEFAULT_SETTINGS,
      'demo-box-large',
      10
    );
    expect(phoneRun.ready).toBe(true);
    expect(phoneRun.errorMessage).toBeNull();
    expect(phoneRun.optimization.valid).toBe(true);
    expect(phoneRun.optimization.recommended?.box.id).toBe('demo-box-small');
    expect(phoneRun.optimization.baseline?.box.id).toBe('demo-box-large');
    expect(phoneRun.optimization.comparison?.cardboardMassSavedG).toBeGreaterThan(0);
    expect(phoneRun.optimization.comparison?.surfaceAreaSavedPct).toBeGreaterThan(50);

    // 4. Water bottle & Shoes end-to-end demo selections
    const bottleRun = evaluatePackagingWorkflow(
      bottle,
      demoBoxes,
      demoBoxes,
      DEFAULT_SETTINGS,
      'demo-box-large'
    );
    expect(bottleRun.ready).toBe(true);
    expect(bottleRun.optimization.recommended?.box.id).toBe('demo-box-medium');

    const shoesRun = evaluatePackagingWorkflow(
      shoes,
      demoBoxes,
      demoBoxes,
      DEFAULT_SETTINGS,
      'demo-box-large'
    );
    expect(shoesRun.ready).toBe(true);
    expect(shoesRun.optimization.recommended?.box.id).toBe('demo-box-large');
  });

  it('infers product category, fragile defaults, and saved matches without guessing physical dimensions from ordinary photos', () => {
    // Photo of ceramic mug with no printed dimensions -> Glassware & Ceramics, fragile=true, printedDims=null
    const mugHint = inferProductSuggestions('', 'handmade_ceramic_mug_01.jpg', STARTER_SAVED_PRODUCTS);
    expect(mugHint.category).toBe('glassware-ceramics');
    expect(mugHint.suggestedFragile).toBe(true);
    expect(mugHint.printedDims).toBeNull();
    expect(mugHint.dimensionsWarning).toContain('cannot be measured');
    expect(mugHint.matchedSavedProduct).toBeNull();

    // Photo matching a previously saved product (Shoes) allows instant reuse
    const shoeHint = inferProductSuggestions('', 'running-shoes-pair.png', STARTER_SAVED_PRODUCTS);
    expect(shoeHint.category).toBe('footwear');
    expect(shoeHint.matchedSavedProduct?.id).toBe('prod-shoes');
    expect(shoeHint.confidenceNote).toContain('reuse in 1 click');

    // Photo with explicit printed box text populates printedDims and reports high confidence
    const printedBox = parsePrintedBoxText('Inside 28 x 20 x 14 cm Double Wall');
    expect(printedBox.confidence).toBe('high');
    expect(printedBox.detectedFieldsCount).toBe(4);
    expect(printedBox.materialHint).toBe('double-wall');

    const partialStamp = parsePrintedBoxText('24 x 18 cm');
    expect(partialStamp.confidence).toBe('partial');

    const retailBoxHint = inferProductSuggestions('16 x 8 x 3 cm Smartphone', 'IMG_1022.jpg', []);
    expect(retailBoxHint.category).toBe('electronics');
    expect(retailBoxHint.dimensionStatus).toBe('verified');
    expect(retailBoxHint.printedDims?.length).toBe(16);
    expect(retailBoxHint.printedDims?.unit).toBe('cm');
  });

  it('distinguishes verified specs, category estimates, poor-quality rejections, and unrecognised items honestly', () => {
    // Bottle, Shoe, and Smartphone photo cues -> category estimates marked estimated with honest warnings
    const bottleHint = inferProductSuggestions('', 'stainless_water_bottle.jpg', [], null, {
      shapeAspectRatio: 0.35,
      imageQualityOk: true,
    });
    expect(bottleHint.category).toBe('drinkware');
    expect(bottleHint.dimensionStatus).toBe('estimated');
    expect(bottleHint.estimatedDimensions).not.toBeNull();
    expect(bottleHint.dimensionsWarning).toContain('cannot be measured');

    const shoeHint2 = inferProductSuggestions('', 'running_sneakers_front.png', [], null, {
      shapeAspectRatio: 1.6,
      imageQualityOk: true,
    });
    expect(shoeHint2.category).toBe('footwear');
    expect(shoeHint2.dimensionStatus).toBe('estimated');
    expect(shoeHint2.estimatedDimensions).not.toBeNull();

    const phoneHint = inferProductSuggestions('', 'smartphone_front.jpg', [], null, {
      shapeAspectRatio: 0.52,
      imageQualityOk: true,
    });
    expect(phoneHint.category).toBe('electronics');
    expect(phoneHint.dimensionStatus).toBe('estimated');
    expect(phoneHint.estimatedDimensions).not.toBeNull();

    // Poor quality / dark photo -> blocks fabricated estimates even with category keyword
    const darkHint = inferProductSuggestions('', 'water_bottle.jpg', [], null, {
      shapeAspectRatio: 0.4,
      imageQualityOk: false,
      qualityIssue: 'Photo is too dark—retake in brighter lighting for better inspection.',
    });
    expect(darkHint.dimensionStatus).toBe('needs-confirmation');
    expect(darkHint.estimatedDimensions).toBeNull();

    // Unrecognised arbitrary photo -> never invents dimensions
    const unknownHint = inferProductSuggestions('', 'IMG_4021.jpg', [], null, {
      shapeAspectRatio: 1.1,
      imageQualityOk: true,
    });
    expect(unknownHint.category).toBe('general');
    expect(unknownHint.dimensionStatus).toBe('needs-confirmation');
    expect(unknownHint.estimatedDimensions).toBeNull();

    // Single-reference 2D aspect scaling calculates only the visible orthogonal axis cleanly
    expect(estimateOrthogonalFromReference(20, 0.5, 'height')).toBe(10);
    expect(estimateOrthogonalFromReference(12, 1.5, 'width')).toBe(8);
    expect(estimateOrthogonalFromReference(-5, 1.0, 'width')).toBeNull();
  });

  it('strictly validates product photos vs cardboard box photos across valid, wrong-type, unrelated, unclear, and uncertain inputs', () => {
    const validProductCues = {
      imageQualityOk: true,
      qualityIssue: null,
      cardboardFgRatio: 0.04,
      nonKraftColorRatio: 0.42,
      boxShapeDetected: false,
      hasForegroundBounds: true,
      edgeRatio: 0.09,
      foregroundOccupancy: 0.35,
    };

    const validBoxCues = {
      imageQualityOk: true,
      qualityIssue: null,
      cardboardToneDetected: true,
      cardboardFgRatio: 0.68,
      nonKraftColorRatio: 0.03,
      boxShapeDetected: true,
      hasForegroundBounds: true,
      edgeRatio: 0.11,
      foregroundOccupancy: 0.62,
    };

    // 1. Valid product in product upload -> accepted
    expect(classifyProductImageContent(validProductCues)).toEqual({
      valid: true,
      reason: 'valid',
      message: null,
    });

    // 2. Valid cardboard box in box upload -> accepted
    expect(classifyBoxImageContent(validBoxCues)).toEqual({
      valid: true,
      reason: 'valid',
      message: null,
    });

    // 3. Cardboard box uploaded to product slot -> rejected immediately
    const boxInProductByVisual = classifyProductImageContent(validBoxCues);
    expect(boxInProductByVisual.valid).toBe(false);
    expect(boxInProductByVisual.reason).toBe('wrong-type-box');

    const boxInProductByOcr = classifyProductImageContent(
      validProductCues,
      'CORRUGATED SHIPPING CARTON DOUBLE WALL'
    );
    expect(boxInProductByOcr.valid).toBe(false);
    expect(boxInProductByOcr.reason).toBe('wrong-type-box');

    // 4. Product uploaded to cardboard box slot -> rejected immediately
    const productInBoxByVisual = classifyBoxImageContent({
      ...validProductCues,
      cardboardToneDetected: false,
    });
    expect(productInBoxByVisual.valid).toBe(false);
    expect(productInBoxByVisual.reason).toBe('wrong-type-product');

    const productInBoxByOcr = classifyBoxImageContent(
      {
        ...validProductCues,
        cardboardToneDetected: false,
      },
      'Running Sneaker Footwear'
    );
    expect(productInBoxByOcr.valid).toBe(false);
    expect(productInBoxByOcr.reason).toBe('wrong-type-product');

    // 5. Unrelated / featureless scene in either upload -> rejected
    const emptyScene = {
      imageQualityOk: true,
      qualityIssue: null,
      cardboardToneDetected: false,
      cardboardFgRatio: 0,
      nonKraftColorRatio: 0.01,
      boxShapeDetected: false,
      hasForegroundBounds: false,
      edgeRatio: 0.004,
      foregroundOccupancy: 0.01,
    };
    expect(classifyProductImageContent(emptyScene)).toMatchObject({
      valid: false,
      reason: 'unrelated',
    });
    expect(classifyBoxImageContent(emptyScene)).toMatchObject({
      valid: false,
      reason: 'unrelated',
    });

    // 6. Unclear / blurry dark image in either upload -> requests clearer image
    const unclearImage = {
      imageQualityOk: false,
      qualityIssue: 'Photo is too dark—retake in brighter lighting for better inspection.',
      cardboardToneDetected: false,
      cardboardFgRatio: 0,
      nonKraftColorRatio: 0,
      boxShapeDetected: false,
      hasForegroundBounds: false,
      edgeRatio: 0,
      foregroundOccupancy: 0,
    };
    expect(classifyProductImageContent(unclearImage)).toMatchObject({
      valid: false,
      reason: 'unclear',
    });
    expect(classifyBoxImageContent(unclearImage)).toMatchObject({
      valid: false,
      reason: 'unclear',
    });

    // 7. Uncertain kraft-like scene in product upload or unstructured tan swatch in box upload -> rejected as uncertain
    expect(
      classifyProductImageContent({
        ...validProductCues,
        cardboardFgRatio: 0.42,
        nonKraftColorRatio: 0.05,
        boxShapeDetected: false,
      })
    ).toMatchObject({ valid: false, reason: 'uncertain' });

    expect(
      classifyBoxImageContent({
        imageQualityOk: true,
        qualityIssue: null,
        cardboardToneDetected: true,
        cardboardFgRatio: 0.2,
        nonKraftColorRatio: 0.05,
        boxShapeDetected: false,
        hasForegroundBounds: false,
        edgeRatio: 0.01,
        foregroundOccupancy: 0.1,
      })
    ).toMatchObject({ valid: false, reason: 'uncertain' });
  });

  it('estimates product and internal box dimensions via calibration, external-to-internal wall subtraction, verified models, and visual silhouettes', () => {
    // 1. Printed external box stamp converts automatically to internal usable dimensions (never confuses external with internal)
    const externalStamp = parsePrintedBoxText('Outside 30 x 20 x 15 cm Double Wall');
    const convertedBox = estimateBoxDimensionsFromAnalysis(
      {
        imageQualityOk: true,
        cardboardToneDetected: true,
        boxShapeDetected: true,
        structureState: 'closed',
        shapeAspectRatio: 1.5,
        foregroundPx: { width: 300, height: 200 },
        calibrationDetected: null,
        darkCavityRatio: 0.05,
      },
      externalStamp
    );
    expect(convertedBox.measurementMethod).toBe('printed-external-converted');
    expect(convertedBox.dimensionStatus).toBe('estimated');
    expect(convertedBox.estimatedInternalDims).toEqual({
      length: 28.8,
      width: 18.8,
      height: 13.8,
      unit: 'cm',
      wallDeductionMm: 12,
    });

    // 2. Printed internal stamp stays verified with zero wall deduction
    const internalStamp = parsePrintedBoxText('Inside 30 x 20 x 15 cm');
    const verifiedBox = estimateBoxDimensionsFromAnalysis(
      {
        imageQualityOk: true,
        cardboardToneDetected: true,
        boxShapeDetected: true,
        structureState: 'open',
        shapeAspectRatio: 1.5,
        foregroundPx: { width: 300, height: 200 },
        calibrationDetected: null,
        darkCavityRatio: 0.3,
      },
      internalStamp
    );
    expect(verifiedBox.measurementMethod).toBe('printed-internal');
    expect(verifiedBox.dimensionStatus).toBe('verified');
    expect(verifiedBox.estimatedInternalDims?.wallDeductionMm).toBe(0);

    // 3. Auto-detected calibration sheet computes real 2D outer -> internal box dims
    const calBox = estimateBoxDimensionsFromAnalysis(
      {
        imageQualityOk: true,
        cardboardToneDetected: true,
        boxShapeDetected: true,
        structureState: 'open',
        shapeAspectRatio: 1.5,
        foregroundPx: { width: 300, height: 150 },
        calibrationDetected: { label: 'ID / Credit Card (8.56 × 5.40 cm)', pixelsPerCm: 10 },
        darkCavityRatio: 0.28,
      },
      parsePrintedBoxText('')
    );
    expect(calBox.measurementMethod).toBe('calibrated-geometry');
    expect(calBox.dimensionStatus).toBe('estimated');
    expect(calBox.estimatedInternalDims?.length).toBe(29.4);
    expect(calBox.estimatedInternalDims?.height).toBe(14.4);

    // 4. Uncalibrated valid box geometry automatically populates internal L/W/H estimate (never blank)
    const geomBox = estimateBoxDimensionsFromAnalysis(
      {
        imageQualityOk: true,
        cardboardToneDetected: true,
        boxShapeDetected: true,
        structureState: 'open',
        shapeAspectRatio: 1.25,
        foregroundPx: { width: 250, height: 200 },
        calibrationDetected: null,
        darkCavityRatio: 0.26,
      },
      parsePrintedBoxText('')
    );
    expect(geomBox.measurementMethod).toBe('visual-geometry-estimate');
    expect(geomBox.dimensionStatus).toBe('estimated');
    expect(geomBox.estimatedInternalDims).not.toBeNull();
    expect(geomBox.estimatedInternalDims!.length).toBeGreaterThan(0);
    expect(geomBox.estimatedInternalDims!.width).toBeGreaterThan(0);
    expect(geomBox.estimatedInternalDims!.height).toBeGreaterThan(0);

    // 5. Pixel calibration helper computes exact cm from known physical edge
    const cal2d = calibrate2DFromReference(20, 200, 400, 'height');
    expect(cal2d).toEqual({
      visibleLengthCm: 10,
      visibleHeightCm: 20,
      pixelsPerCm: 20,
    });

    // 6. Verified hardware spec matching vs calibrated product vs generic unlabelled visual silhouette
    const iphoneHint = inferProductSuggestions('iPhone 15 Pro', 'IMG_202.jpg', [], null, {
      shapeAspectRatio: 0.48,
      foregroundPx: { width: 96, height: 200 },
      imageQualityOk: true,
    });
    expect(iphoneHint.dimensionStatus).toBe('verified');
    expect(iphoneHint.measurementMethod).toBe('verified-model');
    expect(iphoneHint.estimatedDimensions?.length).toBeGreaterThan(14);

    const visualGenericHint = inferProductSuggestions('', 'IMG_9911.jpg', [], 'Tall vertical silhouette', {
      shapeAspectRatio: 0.45,
      foregroundPx: { width: 90, height: 200 },
      imageQualityOk: true,
    });
    expect(visualGenericHint.dimensionStatus).toBe('estimated');
    expect(visualGenericHint.measurementMethod).toBe('visual-silhouette');
    expect(visualGenericHint.estimatedDimensions).not.toBeNull();
    expect(visualGenericHint.dimensionsWarning).toContain('cannot be measured');
  });
});
