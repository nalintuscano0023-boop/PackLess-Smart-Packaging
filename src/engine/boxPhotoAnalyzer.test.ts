import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CALIBRATION_REFERENCES,
  analyzeRgbaVisualCues,
  buildAnalysisMessages,
  calibrate2DFromReference,
  classifyBoxImageContent,
  classifyProductImageContent,
  computeCalibrationInputFingerprint,
  computeFingerprint,
  estimateBoxDimensionsFromAnalysis,
  estimateOrthogonalFromReference,
  hasValidImageMagicBytes,
  inferDetectedViewAngle,
  inferProductSuggestions,
  isStageAPhotoAccepted,
  mapPointHomography,
  materializeUploadFile,
  measureCalibratedDualView,
  measureImageSharpness,
  parsePrintedBoxText,
  reprocessMeasurementViews,
  solveMultiViewReconstruction,
  solvePlanarHomography,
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
  CalibrationReferenceSpec,
  CaptureViewId,
  CapturedViewAnalysis,
} from '../types/packaging';
import {
  deleteBoxCaptureSet,
  deleteBoxPhoto,
  loadAllBoxCaptureSets,
  loadAllBoxPhotos,
  loadBoxCaptureSet,
  loadBoxPhoto,
  saveBoxCaptureSet,
  saveBoxPhoto,
  saveBoxPhotoDetailed,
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

  it('enforces strict Verified/Estimated/Insufficient-data rules and never invents uncalibrated dimensions', () => {
    // Uncalibrated category keyword photos detect category safely WITHOUT substituting typical cm guesses
    const bottleHint = inferProductSuggestions('', 'stainless_water_bottle.jpg', [], null, {
      shapeAspectRatio: 0.35,
      imageQualityOk: true,
    });
    expect(bottleHint.category).toBe('drinkware');
    expect(bottleHint.dimensionStatus).toBe('insufficient-data');
    expect(bottleHint.estimatedDimensions).toBeNull();
    expect(bottleHint.dimensionsWarning).toContain('Insufficient data');

    // Poor quality / dark photo -> insufficient-data, zero dimensions fabricated
    const darkHint = inferProductSuggestions('', 'water_bottle.jpg', [], null, {
      shapeAspectRatio: 0.4,
      imageQualityOk: false,
      qualityIssue: 'Photo is too dark—retake in brighter lighting for better inspection.',
    });
    expect(darkHint.dimensionStatus).toBe('insufficient-data');
    expect(darkHint.estimatedDimensions).toBeNull();

    // Unrecognised arbitrary photo -> insufficient-data, zero dimensions fabricated
    const unknownHint = inferProductSuggestions('', 'IMG_4021.jpg', [], null, {
      shapeAspectRatio: 1.1,
      imageQualityOk: true,
    });
    expect(unknownHint.category).toBe('general');
    expect(unknownHint.dimensionStatus).toBe('insufficient-data');
    expect(unknownHint.estimatedDimensions).toBeNull();

    // Calibrated single-view photo -> populates ONLY the 2 visible calibrated axes as Estimated (never guesses 3rd depth)
    const singleCalProduct = inferProductSuggestions('', 'IMG_4021.jpg', [], null, {
      shapeAspectRatio: 0.5,
      foregroundPx: { width: 100, height: 200 },
      calibrationDetected: { label: 'ID Card', pixelsPerCm: 10 },
      imageQualityOk: true,
    });
    expect(singleCalProduct.dimensionStatus).toBe('estimated');
    expect(singleCalProduct.measurementMethod).toBe('calibrated-single-view');
    expect(singleCalProduct.estimatedDimensions).toBeNull();
    expect(singleCalProduct.calibratedPartialAxes).toEqual({
      lengthCm: 20,
      heightCm: 10,
      depthCm: null,
      pixelsPerCm: 10,
      sourceLabel: 'ID Card',
    });

    // Dual-view calibrated photo (Front + Side depth) -> Verified full 3D measurement
    const dualCalProduct = inferProductSuggestions('', 'IMG_4021.jpg', [], null, {
      shapeAspectRatio: 0.5,
      foregroundPx: { width: 100, height: 200 },
      calibrationDetected: { label: 'ID Card', pixelsPerCm: 10 },
      sideDepthCm: 8.5,
      imageQualityOk: true,
    });
    expect(dualCalProduct.dimensionStatus).toBe('verified');
    expect(dualCalProduct.measurementMethod).toBe('calibrated-dual-view');
    expect(dualCalProduct.estimatedDimensions).toEqual({
      length: 20,
      width: 10,
      height: 8.5,
      unit: 'cm',
    });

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

    // 3. Calibrated single-view box: measures ONLY 2 visible calibrated axes minus wall thickness; depth remains null
    const calBoxSingle = estimateBoxDimensionsFromAnalysis(
      {
        imageQualityOk: true,
        cardboardToneDetected: true,
        boxShapeDetected: true,
        structureState: 'open',
        shapeAspectRatio: 2.0,
        foregroundPx: { width: 300, height: 150 },
        calibrationDetected: { label: 'ID / Credit Card (8.56 × 5.40 cm)', pixelsPerCm: 10 },
        darkCavityRatio: 0.28,
      },
      parsePrintedBoxText('')
    );
    expect(calBoxSingle.measurementMethod).toBe('calibrated-single-view');
    expect(calBoxSingle.dimensionStatus).toBe('estimated');
    expect(calBoxSingle.estimatedInternalDims).toBeNull();
    expect(calBoxSingle.calibratedPartialAxes).toEqual({
      lengthCm: 29.4,
      heightCm: 14.4,
      depthCm: null,
      pixelsPerCm: 10,
      wallDeductionMm: 6,
      sourceLabel: 'ID / Credit Card (8.56 × 5.40 cm)',
    });

    // 4. Calibrated dual-view box (Front + Side depth) -> computes all 3 internal dims minus walls
    const calBoxDual = estimateBoxDimensionsFromAnalysis(
      {
        imageQualityOk: true,
        cardboardToneDetected: true,
        boxShapeDetected: true,
        structureState: 'open',
        shapeAspectRatio: 2.0,
        foregroundPx: { width: 300, height: 150 },
        calibrationDetected: { label: 'ID / Credit Card (8.56 × 5.40 cm)', pixelsPerCm: 10 },
        darkCavityRatio: 0.28,
      },
      parsePrintedBoxText(''),
      { sideDepthCm: 20 }
    );
    expect(calBoxDual.measurementMethod).toBe('calibrated-dual-view');
    expect(calBoxDual.dimensionStatus).toBe('verified');
    expect(calBoxDual.estimatedInternalDims).toEqual({
      length: 29.4,
      width: 19.4,
      height: 14.4,
      unit: 'cm',
      wallDeductionMm: 6,
    });

    // 5. Uncalibrated single box photo -> Insufficient data (never substitutes 30x20x15 guesses)
    const uncalibratedBox = estimateBoxDimensionsFromAnalysis(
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
    expect(uncalibratedBox.measurementMethod).toBe('insufficient-data');
    expect(uncalibratedBox.dimensionStatus).toBe('insufficient-data');
    expect(uncalibratedBox.estimatedInternalDims).toBeNull();

    // 6. Dual-view calibrated pixel math & accuracy verification
    const dual3d = measureCalibratedDualView(
      { width: 240, height: 160 },
      10,
      { width: 120, height: 160 },
      10
    );
    expect(dual3d).toEqual({
      lengthCm: 24,
      widthCm: 16,
      heightCm: 12,
      pixelsPerCm: 10,
    });

    // 7. Pixel calibration helper computes exact cm from known physical edge
    const cal2d = calibrate2DFromReference(20, 200, 400, 'height');
    expect(cal2d).toEqual({
      visibleLengthCm: 10,
      visibleHeightCm: 20,
      pixelsPerCm: 20,
    });

    // 8. Verified hardware spec matching vs generic unlabelled uncalibrated photo
    const iphoneHint = inferProductSuggestions('iPhone 15 Pro', 'IMG_202.jpg', [], null, {
      shapeAspectRatio: 0.48,
      foregroundPx: { width: 96, height: 200 },
      imageQualityOk: true,
    });
    expect(iphoneHint.dimensionStatus).toBe('verified');
    expect(iphoneHint.measurementMethod).toBe('verified-model');
    expect(iphoneHint.estimatedDimensions?.length).toBeGreaterThan(14);

    const uncalibratedGeneric = inferProductSuggestions('', 'IMG_9911.jpg', [], 'Tall vertical silhouette', {
      shapeAspectRatio: 0.45,
      foregroundPx: { width: 90, height: 200 },
      imageQualityOk: true,
    });
    expect(uncalibratedGeneric.dimensionStatus).toBe('insufficient-data');
    expect(uncalibratedGeneric.measurementMethod).toBe('insufficient-data');
    expect(uncalibratedGeneric.estimatedDimensions).toBeNull();
  });

  it('reconstructs calibrated 3-view Product and Internal Box dimensions, enforces open interior & consistency, and solves planar homography', () => {
    const emptyStamp = parsePrintedBoxText('');
    const mkView = (
      viewId: 'front' | 'side' | 'top' | 'angled',
      wPx: number,
      hPx: number,
      pxCm = 10,
      structureState: 'open' | 'closed' = 'open',
      cameraCalibrated = true
    ) => ({
      viewId,
      valid: true,
      rejectedReason: null,
      errorMessage: null,
      previewDataUrl: 'data:image/jpeg;base64,test',
      foregroundPx: { width: wPx, height: hPx },
      edgeClipped: false,
      imageQualityOk: true,
      calibrationDetected: {
        label: 'Checkerboard (2 cm squares)',
        pixelsPerCm: pxCm,
        kind: 'checkerboard' as const,
        cameraCalibrated,
      },
      checkerboardDetected: true,
      structureState,
      ocrRawText: '',
      parsedStamp: emptyStamp,
    });

    // 1. Single view -> Insufficient data (needs at least 1 perpendicular view, returns honest 2D plane)
    const incomplete = solveMultiViewReconstruction(
      { front: mkView('front', 200, 120, 10) },
      { targetKind: 'product' }
    );
    expect(incomplete.status).toBe('insufficient-data');
    expect(incomplete.dimensionsCm).toBeNull();
    expect(incomplete.missingViews).toContain('side');
    expect(incomplete.partialDimensionsCm?.axis1Cm).toBe(20);
    expect(incomplete.partialDimensionsCm?.axis2Cm).toBe(12);
    expect(incomplete.partialDimensionsCm?.axis3Cm).toBeNull();

    // 2. Uncalibrated camera intrinsics (cameraCalibrated=false) -> strictly Estimated, never Verified
    const uncalibratedCam = solveMultiViewReconstruction(
      {
        front: mkView('front', 200, 120, 10, 'open', false),
        side: mkView('side', 150, 120, 10, 'open', false),
        top: mkView('top', 200, 150, 10, 'open', false),
      },
      { targetKind: 'product' }
    );
    expect(uncalibratedCam.status).toBe('estimated');
    expect(uncalibratedCam.cameraCalibrated).toBe(false);
    expect(uncalibratedCam.dimensionsCm).toEqual({ length: 20, width: 15, height: 12 });

    // 3. Full camera-calibrated 3-view Product (20 x 15 x 12 cm) -> Verified!
    const prodRec = solveMultiViewReconstruction(
      {
        front: mkView('front', 200, 120, 10, 'open', true),
        side: mkView('side', 150, 120, 10, 'open', true),
        top: mkView('top', 200, 150, 10, 'open', true),
      },
      { targetKind: 'product' }
    );
    expect(prodRec.status).toBe('verified');
    expect(prodRec.cameraCalibrated).toBe(true);
    expect(prodRec.crossViewDiscrepancyPct).toBe(0);
    expect(prodRec.dimensionsCm).toEqual({ length: 20, width: 15, height: 12 });

    // 4. Calibrated 3-view Cardboard Box (30 x 20 x 15 cm outer, single-wall 3mm -> 29.4 x 19.4 x 14.4 cm internal)
    const boxRec = solveMultiViewReconstruction(
      {
        front: mkView('front', 300, 150, 10, 'closed', true),
        side: mkView('side', 200, 150, 10, 'closed', true),
        top: mkView('top', 300, 200, 10, 'open', true),
      },
      { targetKind: 'box', materialType: 'single-wall', establishedWallThicknessMm: 3 }
    );
    expect(boxRec.status).toBe('verified');
    expect(boxRec.wallDeductionMm).toBe(6);
    expect(boxRec.dimensionsCm).toEqual({ length: 29.4, width: 19.4, height: 14.4 });

    // 5. Severe cross-view / off-plane mismatch (>25%) -> rejected as Insufficient data
    const inconsistent = solveMultiViewReconstruction(
      {
        front: mkView('front', 200, 120, 10),
        side: mkView('side', 150, 240, 10),
        top: mkView('top', 200, 150, 10),
      },
      { targetKind: 'product' }
    );
    expect(inconsistent.status).toBe('insufficient-data');
    expect(inconsistent.dimensionsCm).toBeNull();
    expect(inconsistent.crossViewDiscrepancyPct).toBeGreaterThan(25);

    // 5. Planar 4-corner perspective homography maps tilted quad onto exact 8.56 x 5.40 cm card coordinates
    const H = solvePlanarHomography(
      [
        [100, 100],
        [320, 120],
        [300, 260],
        [90, 250],
      ],
      [
        [0, 0],
        [8.56, 0],
        [8.56, 5.4],
        [0, 5.4],
      ]
    );
    expect(H).not.toBeNull();
    const mappedCorner = mapPointHomography(H!, 320, 120);
    expect(mappedCorner![0]).toBeCloseTo(8.56, 2);
    expect(mappedCorner![1]).toBeCloseTo(0, 2);
  });

  it('tracks image-set/calibration/reconstruction versions, reuses unchanged slots, and blocks stale data on invalid replacement', () => {
    const cr80: CalibrationReferenceSpec = DEFAULT_CALIBRATION_REFERENCES['credit-card'];
    const calFp = computeCalibrationInputFingerprint(cr80);
    const makeCalibratedView = (
      viewId: CaptureViewId,
      targetKind: 'product' | 'box',
      wPx: number,
      hPx: number,
      tag: string,
      opts?: { valid?: boolean; rejectedReason?: CapturedViewAnalysis['rejectedReason']; pxPerCm?: number; markerKind?: CalibrationReferenceSpec['type'] }
    ): CapturedViewAnalysis => {
      const pxPerCm = opts?.pxPerCm ?? 10;
      const valid = opts?.valid ?? true;
      const imgFp = computeFingerprint(`${targetKind}|${viewId}|${wPx}x${hPx}|${tag}`);
      return {
        viewId,
        valid,
        rejectedReason: valid ? null : (opts?.rejectedReason ?? 'perspective-tilt'),
        errorMessage: valid ? null : 'Rejected view',
        previewDataUrl: `data:image/png;base64,${btoa(tag)}`,
        foregroundPx: { width: wPx, height: hPx },
        edgeClipped: false,
        imageQualityOk: true,
        calibrationDetected: valid
          ? {
              label: 'CR80',
              pixelsPerCm: pxPerCm,
              kind: opts?.markerKind ?? 'credit-card',
              cameraCalibrated: true,
            }
          : null,
        checkerboardDetected: opts?.markerKind === 'checkerboard',
        structureState: targetKind === 'box' && viewId === 'top' ? 'open' : 'unknown',
        ocrRawText: '',
        parsedStamp: {
          length: null,
          width: null,
          height: null,
          unit: null,
          dimensionBasisHint: null,
          materialHint: null,
          reusableHint: false,
          fragileHint: false,
          matchedText: null,
          missingFields: ['length', 'width', 'height', 'unit'],
          confidence: 'manual-needed',
          detectedFieldsCount: 0,
        },
        imageFingerprint: imgFp,
        calibrationInputFingerprint: calFp,
        calibrationVersion: `cal-${computeFingerprint(`${imgFp}|${calFp}|${pxPerCm}`)}`,
        rawPixelsPerCmBase: pxPerCm,
        rawMarkerKind: opts?.markerKind ?? 'credit-card',
        rawMarkerRectSpanPx: 86,
      };
    };

    // 1. Initial product capture (22 x 9 x 8 cm)
    const prodViewsV1: Partial<Record<CaptureViewId, CapturedViewAnalysis>> = {
      front: makeCalibratedView('front', 'product', 90, 220, 'p1-f'),
      side: makeCalibratedView('side', 'product', 80, 220, 'p1-s'),
      top: makeCalibratedView('top', 'product', 90, 80, 'p1-t'),
    };
    const pRun1 = reprocessMeasurementViews({
      targetKind: 'product',
      targetId: 'prod-abc',
      previousViews: {},
      nextViews: prodViewsV1,
      refSpec: cr80,
    });
    expect(pRun1.reconstruction?.status).toBe('verified');
    expect(pRun1.reconstruction?.dimensionsCm).toEqual({ length: 22, width: 9, height: 8 });
    expect(pRun1.reconstruction?.lineage?.processingStatus).toBe('valid');

    // Initial box capture (30 x 20 x 15 cm outer - 6mm walls = 29.4 x 19.4 x 14.4 cm)
    const boxViewsV1: Partial<Record<CaptureViewId, CapturedViewAnalysis>> = {
      front: makeCalibratedView('front', 'box', 300, 150, 'b1-f'),
      side: makeCalibratedView('side', 'box', 200, 150, 'b1-s'),
      top: makeCalibratedView('top', 'box', 300, 200, 'b1-t'),
    };
    const bRun1 = reprocessMeasurementViews({
      targetKind: 'box',
      targetId: 'box-xyz',
      previousViews: {},
      nextViews: boxViewsV1,
      refSpec: cr80,
      materialType: 'single-wall',
      establishedWallThicknessMm: 3,
    });
    expect(bRun1.reconstruction?.dimensionsCm).toEqual({ length: 29.4, width: 19.4, height: 14.4 });

    const prodSpec1: ProductSpec = {
      name: 'Measured Item',
      length: pRun1.reconstruction!.dimensionsCm!.length,
      width: pRun1.reconstruction!.dimensionsCm!.width,
      height: pRun1.reconstruction!.dimensionsCm!.height,
      dimensionUnit: 'cm',
      weight: 0.6,
      weightUnit: 'kg',
      fragile: false,
      allowRotation: true,
      keepUpright: false,
      measurementLineage: pRun1.reconstruction!.lineage,
    };
    const boxOpt1: BoxOption = {
      id: 'box-xyz',
      name: 'Calibrated Box 1',
      length: bRun1.reconstruction!.dimensionsCm!.length,
      width: bRun1.reconstruction!.dimensionsCm!.width,
      height: bRun1.reconstruction!.dimensionsCm!.height,
      dimensionUnit: 'cm',
      dimensionBasis: 'internal',
      materialType: 'single-wall',
      wallThicknessMm: 3,
      boardGsm: 500,
      availableQty: 10,
      hasPhoto: true,
      dimensionsConfirmed: true,
      measurementLineage: bRun1.reconstruction!.lineage,
    };

    const opt1 = evaluatePackagingWorkflow(prodSpec1, [boxOpt1], [boxOpt1], DEFAULT_SETTINGS);
    expect(opt1.ready).toBe(true);
    expect(opt1.optimization.inputAudit?.productMeasurementVersion).toBe(
      pRun1.reconstruction?.lineage?.measurementResultVersion
    );
    expect(opt1.optimization.inputAudit?.boxes[0].measurementVersion).toBe(
      bRun1.reconstruction?.lineage?.measurementResultVersion
    );

    // 2. Replace only Top/Side/Front product set -> untouched views reused, versions bump, new dimensions reach optimizer
    const prodViewsV2: Partial<Record<CaptureViewId, CapturedViewAnalysis>> = {
      front: makeCalibratedView('front', 'product', 60, 150, 'p2-f'),
      side: makeCalibratedView('side', 'product', 50, 150, 'p2-s'),
      top: prodViewsV1.top, // simulate partial unchanged check when view matches vs replaced:
    };
    const pRunPartialSameTop = reprocessMeasurementViews({
      targetKind: 'product',
      targetId: 'prod-abc',
      previousViews: prodViewsV1,
      nextViews: prodViewsV2,
      refSpec: cr80,
      previousResult: pRun1.reconstruction,
    });
    // Cross-view mismatch because top is still 9x8 while front/side changed to 6x15 & 5x15 (>25%) -> fails cleanly!
    expect(pRunPartialSameTop.reconstruction?.status).toBe('insufficient-data');
    expect(pRunPartialSameTop.reconstruction?.lineage?.processingStatus).toBe('failed');
    expect(pRunPartialSameTop.reconstruction?.lineage?.reusedViewIds).toEqual(['top']);
    expect(pRunPartialSameTop.reconstruction?.lineage?.recomputedViewIds).toEqual(['front', 'side']);

    // Complete replacement with matching smaller Top (15 x 6 x 5 cm)
    const pRun2 = reprocessMeasurementViews({
      targetKind: 'product',
      targetId: 'prod-abc',
      previousViews: pRunPartialSameTop.views,
      nextViews: {
        ...prodViewsV2,
        top: makeCalibratedView('top', 'product', 60, 50, 'p2-t'),
      },
      refSpec: cr80,
      previousResult: pRunPartialSameTop.reconstruction,
    });
    expect(pRun2.reconstruction?.status).toBe('verified');
    expect(pRun2.reconstruction?.dimensionsCm).toEqual({ length: 15, width: 6, height: 5 });
    expect(pRun2.reconstruction?.lineage?.reusedViewIds).toEqual(['front', 'side']);
    expect(pRun2.reconstruction?.lineage?.recomputedViewIds).toEqual(['top']);
    expect(pRun2.reconstruction?.lineage?.imageSetVersion).not.toBe(
      pRun1.reconstruction?.lineage?.imageSetVersion
    );
    expect(pRun2.reconstruction?.lineage?.measurementResultVersion).not.toBe(
      pRun1.reconstruction?.lineage?.measurementResultVersion
    );

    // 3. Reference spec change recalibrates existing views without stale pixels/cm cache
    const customRef: CalibrationReferenceSpec = {
      type: 'checkerboard',
      widthCm: 4, // double square size -> half pixelsPerCm? Wait: 2x physical size -> half px/cm -> 2x physical cm
      heightCm: 4,
      label: 'Checkerboard 4 cm',
    };
    const checkerBoxViews: Partial<Record<CaptureViewId, CapturedViewAnalysis>> = {
      front: makeCalibratedView('front', 'box', 300, 150, 'cb-f', { markerKind: 'checkerboard' }),
      side: makeCalibratedView('side', 'box', 200, 150, 'cb-s', { markerKind: 'checkerboard' }),
      top: makeCalibratedView('top', 'box', 300, 200, 'cb-t', { markerKind: 'checkerboard' }),
    };
    const cbRun1 = reprocessMeasurementViews({
      targetKind: 'box',
      targetId: 'box-xyz',
      previousViews: {},
      nextViews: checkerBoxViews,
      refSpec: DEFAULT_CALIBRATION_REFERENCES.checkerboard,
      materialType: 'single-wall',
      establishedWallThicknessMm: 3,
    });
    const cbRun2 = reprocessMeasurementViews({
      targetKind: 'box',
      targetId: 'box-xyz',
      previousViews: cbRun1.views,
      nextViews: cbRun1.views,
      refSpec: customRef,
      materialType: 'single-wall',
      establishedWallThicknessMm: 3,
      previousResult: cbRun1.reconstruction,
    });
    expect(cbRun2.reconstruction?.lineage?.recomputedViewIds).toEqual(['front', 'side', 'top']);
    expect(cbRun2.reconstruction?.lineage?.calibrationVersion).not.toBe(
      cbRun1.reconstruction?.lineage?.calibrationVersion
    );
    expect(cbRun2.reconstruction?.dimensionsCm?.length).toBeGreaterThan(50);

    // 4. Invalid replacement blocks optimizer cleanly instead of falling back to old dimensions
    const failedBox = {
      ...boxOpt1,
      measurementLineage: pRunPartialSameTop.reconstruction?.lineage,
    };
    const optAfterFailed = optimizePackaging(prodSpec1, [failedBox], DEFAULT_SETTINGS);
    expect(optAfterFailed.recommended).toBeNull();
    expect(optAfterFailed.evaluations[0].status).toBe('rejected');
  });

  it('detects checkerboard, CR80 card, A4 sheet, rotated markers, bright surfaces, and emits specific failure diagnostics', () => {
    const mkRgba = (
      w: number,
      h: number,
      pixelFn: (x: number, y: number) => [number, number, number]
    ): Uint8ClampedArray => {
      const buf = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const [r, g, b] = pixelFn(x, y);
          const idx = (y * w + x) * 4;
          buf[idx] = r;
          buf[idx + 1] = g;
          buf[idx + 2] = b;
          buf[idx + 3] = 255;
        }
      }
      return buf;
    };

    // 1. Warm indoor-lit checkerboard (black lum ~80, white lum ~182 -> old lum < 65 / > 190 failed!)
    const warmChecker = mkRgba(360, 280, (x, y) => {
      if (x >= 30 && x <= 140 && y >= 30 && y <= 210) return [30, 110, 200]; // blue bottle
      if (x >= 200 && x <= 312 && y >= 150 && y <= 234) {
        const sx = Math.floor((x - 200) / 14);
        const sy = Math.floor((y - 150) / 14);
        return (sx + sy) % 2 === 0 ? [84, 78, 74] : [188, 182, 174];
      }
      return [112, 108, 102];
    });
    const warmRes = analyzeRgbaVisualCues(warmChecker, 360, 280, DEFAULT_CALIBRATION_REFERENCES.checkerboard);
    expect(warmRes.checkerboardDetected).toBe(true);
    expect(warmRes.calibrationDetected?.kind).toBe('checkerboard');
    expect(warmRes.calibrationDetected?.pixelsPerCm).toBeCloseTo(7, 0);

    // 2. Contrasting CR80 ID card on a WHITE table (bgLum ~232 -> old bgLum <= 195 skipped completely!)
    const whiteDeskCard = mkRgba(400, 300, (x, y) => {
      if (x >= 40 && x <= 140 && y >= 40 && y <= 220) return [184, 140, 92]; // box
      if (x >= 240 && x <= 326 && y >= 190 && y <= 244) return [36, 78, 145]; // blue CR80 card on white desk
      return [234, 234, 232];
    });
    const whiteDeskRes = analyzeRgbaVisualCues(whiteDeskCard, 400, 300, DEFAULT_CALIBRATION_REFERENCES['credit-card']);
    expect(whiteDeskRes.calibrationDetected?.kind).toBe('credit-card');
    expect(whiteDeskRes.calibrationDetected?.pixelsPerCm).toBeGreaterThan(8.5);
    expect(whiteDeskRes.calibrationDetected?.pixelsPerCm).toBeLessThan(11.5);

    // 3. Diagonal rotated CR80 card (35 degrees) on dark desk -> PCA handles rotation!
    const rad = (35 * Math.PI) / 180;
    const cosR = Math.cos(rad);
    const sinR = Math.sin(rad);
    const rotatedCard = mkRgba(420, 320, (x, y) => {
      if (x >= 30 && x <= 140 && y >= 40 && y <= 240) return [28, 120, 210];
      const dx = x - 290;
      const dy = y - 200;
      const u = dx * cosR + dy * sinR;
      const v = -dx * sinR + dy * cosR;
      if (Math.abs(u) <= 43 && Math.abs(v) <= 27) return [240, 238, 234]; // warm white CR80 rotated 35 deg
      return [72, 74, 78];
    });
    const rotRes = analyzeRgbaVisualCues(rotatedCard, 420, 320, DEFAULT_CALIBRATION_REFERENCES['credit-card']);
    expect(rotRes.calibrationDetected?.kind).toBe('credit-card');
    expect(rotRes.calibrationDetected?.solidity).toBeGreaterThanOrEqual(0.78);
    expect(rotRes.calibrationDetected?.pixelsPerCm).toBeGreaterThan(8.5);
    expect(rotRes.calibrationDetected?.pixelsPerCm).toBeLessThan(11.5);

    // 4. A4 Sheet (1.414:1 aspect ratio -> 141 x 100 px) beside product
    const a4Scene = mkRgba(420, 320, (x, y) => {
      if (x >= 28 && x <= 128 && y >= 32 && y <= 240) return [32, 130, 190];
      if (x >= 220 && x <= 361 && y >= 150 && y <= 250) return [236, 235, 230];
      return [80, 82, 86];
    });
    const a4Res = analyzeRgbaVisualCues(a4Scene, 420, 320, DEFAULT_CALIBRATION_REFERENCES['a4-sheet']);
    expect(a4Res.calibrationDetected?.kind).toBe('a4-sheet');

    // 5. Partially occluded CR80 card (L-shaped notch cutting ~40% of card -> low solidity -> rejected)
    const occludedCard = mkRgba(400, 300, (x, y) => {
      if (x >= 30 && x <= 130 && y >= 40 && y <= 220) return [26, 122, 215];
      if (x >= 230 && x <= 330 && y >= 180 && y <= 245 && !(x > 265 && y < 220)) {
        return [242, 242, 240];
      }
      return [75, 78, 84];
    });
    const occRes = analyzeRgbaVisualCues(occludedCard, 400, 300, DEFAULT_CALIBRATION_REFERENCES['credit-card']);
    expect(occRes.calibrationDetected).toBeNull();
    expect(occRes.calibrationDiagnostic?.reasonCode).toBe('partially-occluded');

    // 6. Solitary white rectangular box/product alone on dark surface -> must NOT falsely match CR80/A4!
    const solitaryWhiteObj = mkRgba(360, 280, (x, y) => {
      if (x >= 110 && x <= 252 && y >= 90 && y <= 190) return [242, 242, 240];
      return [68, 72, 76];
    });
    const solRes = analyzeRgbaVisualCues(solitaryWhiteObj, 360, 280, DEFAULT_CALIBRATION_REFERENCES['a4-sheet']);
    expect(solRes.calibrationDetected).toBeNull();
  });

  it('handles empty-MIME valid image filenames, slim product silhouettes, and invalid reconstruction values cleanly', () => {
    // 1. OS drag-drop often provides empty MIME string '' while filename has valid extension
    expect(validatePhotoFile({ name: 'phone-side.png', type: '', size: 42_000 }).valid).toBe(true);
    expect(validatePhotoFile({ name: 'box-front.jpg', type: '', size: 120_000 }).valid).toBe(true);
    expect(validatePhotoFile({ name: 'malicious.svg', type: '', size: 1024 }).valid).toBe(false);
    expect(validatePhotoFile({ type: '', size: 1024 }).valid).toBe(false);

    // 2. Slim product profile (e.g. Smartphone side/top edge ~ 130x18 px in 480x480 => 1.0% occupancy)
    const slimOk = classifyProductImageContent({
      imageQualityOk: true,
      qualityIssue: null,
      cardboardFgRatio: 0,
      nonKraftColorRatio: 0.9,
      boxShapeDetected: true,
      hasForegroundBounds: true,
      edgeRatio: 0.004,
      foregroundOccupancy: 0.01,
      foregroundPx: { width: 130, height: 18 },
    });
    expect(slimOk.valid).toBe(true);

    // Tiny noise speck (< 48px or < 6px) must still be rejected
    const tinyRejected = classifyProductImageContent({
      imageQualityOk: true,
      qualityIssue: null,
      cardboardFgRatio: 0,
      nonKraftColorRatio: 0.8,
      boxShapeDetected: false,
      hasForegroundBounds: true,
      edgeRatio: 0.004,
      foregroundOccupancy: 0.005,
      foregroundPx: { width: 12, height: 10 },
    });
    expect(tinyRejected.valid).toBe(false);

    // 3. Invalid NaN / zero scale in reconstruction must return insufficient-data, never fake numbers
    const makeBadView = (viewId: CaptureViewId): CapturedViewAnalysis => ({
      viewId,
      valid: true,
      rejectedReason: null,
      errorMessage: null,
      previewDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      foregroundPx: { width: 100, height: 100 },
      edgeClipped: false,
      imageQualityOk: true,
      calibrationDetected: {
        label: 'CR80',
        pixelsPerCm: NaN,
        kind: 'credit-card',
      },
      checkerboardDetected: false,
      structureState: 'unknown',
      ocrRawText: '',
      parsedStamp: parsePrintedBoxText(''),
    });
    const invalidRec = solveMultiViewReconstruction(
      {
        front: makeBadView('front'),
        side: makeBadView('side'),
        top: makeBadView('top'),
      },
      { targetKind: 'product' }
    );
    expect(invalidRec.status).toBe('insufficient-data');
    expect(invalidRec.dimensionsCm).toBeNull();
    expect(invalidRec.summaryMessage).toContain('invalid values');
  });

  it('supports flexible 1-to-4 photo reconstruction without fabricating depth and detects view angles', () => {
    const makeCalibratedView = (
      viewId: CaptureViewId,
      widthPx: number,
      heightPx: number,
      pxPerCm: number,
      fingerprint: string,
      structureState: 'open' | 'closed' | 'unknown' = 'unknown'
    ): CapturedViewAnalysis => ({
      viewId,
      valid: true,
      rejectedReason: null,
      errorMessage: null,
      previewDataUrl: `data:image/png;base64,${fingerprint}`,
      imageFingerprint: fingerprint,
      foregroundPx: { width: widthPx, height: heightPx },
      edgeClipped: false,
      imageQualityOk: true,
      calibrationDetected: {
        label: 'CR80 Card',
        pixelsPerCm: pxPerCm,
        kind: 'credit-card',
      },
      checkerboardDetected: false,
      structureState,
      ocrRawText: '',
      parsedStamp: parsePrintedBoxText(''),
    });

    // 1. Single calibrated photo -> honest 2D partialDimensionsCm, NEVER guesses 3rd axis
    const singleViewResult = solveMultiViewReconstruction(
      { front: makeCalibratedView('front', 200, 120, 10, 'fp-single-1') },
      { targetKind: 'product' }
    );
    expect(singleViewResult.status).toBe('insufficient-data');
    expect(singleViewResult.dimensionsCm).toBeNull();
    expect(singleViewResult.partialDimensionsCm).not.toBeNull();
    expect(singleViewResult.partialDimensionsCm?.axis1Cm).toBe(20);
    expect(singleViewResult.partialDimensionsCm?.axis2Cm).toBe(12);
    expect(singleViewResult.partialDimensionsCm?.axis3Cm).toBeNull();

    // 2. Two identical fingerprints -> rejected rather than faking 3D from duplicate image
    const duplicatePair = solveMultiViewReconstruction(
      {
        front: makeCalibratedView('front', 200, 120, 10, 'fp-dup'),
        side: makeCalibratedView('side', 200, 120, 10, 'fp-dup'),
      },
      { targetKind: 'product' }
    );
    expect(duplicatePair.status).toBe('insufficient-data');
    expect(duplicatePair.dimensionsCm).toBeNull();
    expect(duplicatePair.summaryMessage.toLowerCase()).toContain('duplicate');

    // 3. Two distinct orthogonal views sharing height (~12 cm): 20x12 and 8x12 -> sorted 20 x 12 x 8 cm
    const twoViewProduct = solveMultiViewReconstruction(
      {
        front: makeCalibratedView('front', 200, 120, 10, 'fp-v1'),
        side: makeCalibratedView('side', 80, 120, 10, 'fp-v2'),
      },
      { targetKind: 'product' }
    );
    expect(twoViewProduct.status).toBe('estimated');
    expect(twoViewProduct.dimensionsCm).not.toBeNull();
    expect(twoViewProduct.dimensionsCm?.length).toBeCloseTo(20, 1);
    expect(twoViewProduct.dimensionsCm?.width).toBeCloseTo(12, 1);
    expect(twoViewProduct.dimensionsCm?.height).toBeCloseTo(8, 1);

    // 4. Three & four box photos including angled/random slots -> deducts established wall thickness
    const threeViewBox = solveMultiViewReconstruction(
      {
        front: makeCalibratedView('front', 300, 200, 10, 'fp-b1'),
        side: makeCalibratedView('side', 220, 200, 10, 'fp-b2'),
        angled: makeCalibratedView('angled', 300, 220, 10, 'fp-b3', 'open'),
      },
      { targetKind: 'box', materialType: 'single-wall', establishedWallThicknessMm: 4 }
    );
    expect(threeViewBox.status).toBe('estimated');
    expect(threeViewBox.dimensionsCm).not.toBeNull();
    expect(threeViewBox.dimensionsCm?.length).toBeCloseTo(29.2, 1);
    expect(threeViewBox.dimensionsCm?.width).toBeCloseTo(21.2, 1);
    expect(threeViewBox.dimensionsCm?.height).toBeCloseTo(19.2, 1);

    // 5. Angle inference from filename hints & structure cues
    expect(
      inferDetectedViewAngle(
        {
          structureState: 'open',
          darkCavityRatio: 0.45,
          shapeAspectRatio: 1.2,
        },
        'box',
        'IMG_1024.jpg',
        'angled'
      ).label
    ).toBe('Top / Open Interior');
    expect(
      inferDetectedViewAngle(
        {
          structureState: 'unknown',
          darkCavityRatio: 0.05,
          shapeAspectRatio: 0.55,
        },
        'product',
        'shoe-side-profile.png',
        'front'
      ).role
    ).toBe('side');
  });

  it('persists multi-photo capture sets and reconstruction results cleanly and reports invalid image writes', async () => {
    const validView = (viewId: CaptureViewId): CapturedViewAnalysis => ({
      viewId,
      valid: true,
      rejectedReason: null,
      errorMessage: null,
      previewDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
      imageFingerprint: `fp-${viewId}`,
      foregroundPx: { width: 200, height: 150 },
      edgeClipped: false,
      imageQualityOk: true,
      calibrationDetected: { label: 'CR80', pixelsPerCm: 10, kind: 'credit-card' },
      checkerboardDetected: false,
      structureState: 'closed',
      ocrRawText: '',
      parsedStamp: parsePrintedBoxText(''),
    });

    const boxId = 'box-capture-persist-1';
    const captureRes = await saveBoxCaptureSet(boxId, {
      boxId,
      refSpec: DEFAULT_CALIBRATION_REFERENCES['credit-card'],
      views: { front: validView('front'), side: validView('side') },
      reconstruction: solveMultiViewReconstruction(
        { front: validView('front'), side: validView('side') },
        { targetKind: 'box' }
      ),
      updatedAt: new Date().toISOString(),
    });
    expect(captureRes.ok).toBe(true);

    const loadedOne = await loadBoxCaptureSet(boxId);
    expect(loadedOne).not.toBeNull();
    expect(Object.keys(loadedOne!.views)).toEqual(['front', 'side']);
    expect(loadedOne!.reconstruction?.dimensionsCm).not.toBeNull();

    const loadedBatch = await loadAllBoxCaptureSets([boxId]);
    expect(loadedBatch[boxId]?.boxId).toBe(boxId);

    const invalidSave = await saveBoxPhotoDetailed(boxId, 'javascript:alert(1)');
    expect(invalidSave.ok).toBe(false);
    expect(invalidSave.error).toBeTruthy();

    await deleteBoxCaptureSet(boxId);
    const afterDelete = await loadBoxCaptureSet(boxId);
    expect(afterDelete).toBeNull();
  });

  it('distinguishes crisp anti-aliased gallery scenes from genuine defocus blur, low resolution, dark lighting, and small objects', () => {
    const mkRgba = (
      w: number,
      h: number,
      pixelFn: (x: number, y: number) => [number, number, number]
    ): Uint8ClampedArray => {
      const buf = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const [r, g, b] = pixelFn(x, y);
          const idx = (y * w + x) * 4;
          buf[idx] = r;
          buf[idx + 1] = g;
          buf[idx + 2] = b;
          buf[idx + 3] = 255;
        }
      }
      return buf;
    };

    // Gaussian blur helper to synthesize a genuine out-of-focus photograph
    const boxBlurRgba = (src: Uint8ClampedArray, w: number, h: number, radius: number, passes = 3) => {
      let cur = new Uint8ClampedArray(src);
      for (let p = 0; p < passes; p++) {
        const horiz = new Uint8ClampedArray(cur.length);
        const vert = new Uint8ClampedArray(cur.length);
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            let sr = 0, sg = 0, sb = 0, cnt = 0;
            for (let dx = -radius; dx <= radius; dx++) {
              const nx = Math.max(0, Math.min(w - 1, x + dx));
              const idx = (y * w + nx) * 4;
              sr += cur[idx];
              sg += cur[idx + 1];
              sb += cur[idx + 2];
              cnt++;
            }
            const o = (y * w + x) * 4;
            horiz[o] = sr / cnt;
            horiz[o + 1] = sg / cnt;
            horiz[o + 2] = sb / cnt;
            horiz[o + 3] = 255;
          }
        }
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            let sr = 0, sg = 0, sb = 0, cnt = 0;
            for (let dy = -radius; dy <= radius; dy++) {
              const ny = Math.max(0, Math.min(h - 1, y + dy));
              const idx = (ny * w + x) * 4;
              sr += horiz[idx];
              sg += horiz[idx + 1];
              sb += horiz[idx + 2];
              cnt++;
            }
            const o = (y * w + x) * 4;
            vert[o] = sr / cnt;
            vert[o + 1] = sg / cnt;
            vert[o + 2] = sb / cnt;
            vert[o + 3] = 255;
          }
        }
        cur = vert;
      }
      return cur;
    };

    // 1. Crisp 960x720 gallery landscape photo: warm cardboard box on subtle gradient wood tabletop + random soft white highlight patch (NO card)
    const crispGalleryBox = mkRgba(960, 720, (x, y) => {
      const tableVignette = Math.round(((x + y) / 1680) * 18);
      const base: [number, number, number] = [212 - tableVignette, 198 - tableVignette, 178 - tableVignette];
      // Anti-aliased 2px box boundary + cardboard highlight
      if (x >= 240 && x <= 700 && y >= 150 && y <= 560) {
        const edgeDist = Math.min(x - 240, 700 - x, y - 150, 560 - y);
        const blend = Math.min(1, edgeDist / 1.5);
        const kraft: [number, number, number] =
          y >= 170 && y <= 290 && x >= 270 && x <= 670 ? [62, 48, 36] : [182, 136, 88];
        return [
          Math.round(base[0] * (1 - blend) + kraft[0] * blend),
          Math.round(base[1] * (1 - blend) + kraft[1] * blend),
          Math.round(base[2] * (1 - blend) + kraft[2] * blend),
        ];
      }
      return base;
    });
    const boxGalleryCues = analyzeRgbaVisualCues(
      crispGalleryBox,
      960,
      720,
      DEFAULT_CALIBRATION_REFERENCES['credit-card'],
      { origW: 4000, origH: 3000 }
    );
    expect(boxGalleryCues.imageQualityOk).toBe(true);
    expect(boxGalleryCues.qualityIssue).toBeNull();
    expect(boxGalleryCues.sharpness?.isSevereBlur).toBe(false);
    expect(boxGalleryCues.edgeClipped).toBe(false);
    expect(boxGalleryCues.calibrationDiagnostic?.reasonCode).not.toBe('blurry-marker');
    expect(classifyBoxImageContent(boxGalleryCues, '').valid).toBe(true);

    // 2. Crisp 720x960 portrait matte low-contrast product photo (dark slate phone on neutral cool grey desk, no card)
    const crispPortraitProduct = mkRgba(720, 960, (x, y) => {
      if (x >= 250 && x <= 470 && y >= 180 && y <= 760) {
        const edgeDist = Math.min(x - 250, 470 - x, y - 180, 760 - y);
        if (edgeDist === 0) return [126, 130, 138];
        return [92, 98, 110];
      }
      return [148, 150, 154];
    });
    const portraitCues = analyzeRgbaVisualCues(
      crispPortraitProduct,
      720,
      960,
      DEFAULT_CALIBRATION_REFERENCES['credit-card'],
      { origW: 1080, origH: 1440 }
    );
    expect(portraitCues.imageQualityOk).toBe(true);
    expect(portraitCues.sharpness?.isSevereBlur).toBe(false);
    expect(classifyProductImageContent(portraitCues, '').valid).toBe(true);

    // 3. Soft-contrast anti-aliased A4 card on warm cream surface must NOT trigger false blurry-marker error
    const softDeskA4 = mkRgba(420, 320, (x, y) => {
      if (x >= 28 && x <= 128 && y >= 40 && y <= 230) return [32, 120, 195];
      if (x >= 220 && x <= 361 && y >= 150 && y <= 250) {
        const edgeDist = Math.min(x - 220, 361 - x, y - 150, 250 - y);
        if (edgeDist === 0) return [218, 214, 206];
        return [238, 236, 232];
      }
      return [182, 174, 162];
    });
    const softA4Res = analyzeRgbaVisualCues(softDeskA4, 420, 320, DEFAULT_CALIBRATION_REFERENCES['a4-sheet']);
    expect(softA4Res.imageQualityOk).toBe(true);
    expect(softA4Res.calibrationDetected?.kind).toBe('a4-sheet');

    // 4. Genuine out-of-focus / Gaussian-blurred photo (high contrast scene smeared across ~10px edges) -> REJECTED as blurry
    const sharpScene = mkRgba(320, 240, (x, y) =>
      x >= 90 && x <= 230 && y >= 50 && y <= 190 ? [28, 95, 195] : [225, 225, 222]
    );
    const blurredScene = boxBlurRgba(sharpScene, 320, 240, 4, 3);
    const blurSharpness = measureImageSharpness(blurredScene, 320, 240);
    expect(blurSharpness.isSevereBlur).toBe(true);
    const blurredCues = analyzeRgbaVisualCues(blurredScene, 320, 240);
    expect(blurredCues.imageQualityOk).toBe(false);
    expect(blurredCues.qualityIssue?.toLowerCase()).toContain('blurry');

    // 5. Distinct non-blur failure reasons (low res vs dark lighting vs small object)
    const lowResCues = analyzeRgbaVisualCues(sharpScene, 320, 240, undefined, { origW: 96, origH: 72 });
    expect(lowResCues.imageQualityOk).toBe(false);
    expect(lowResCues.qualityIssue?.toLowerCase()).toContain('resolution is too low');

    const darkScene = mkRgba(240, 240, () => [14, 14, 16]);
    const darkCues = analyzeRgbaVisualCues(darkScene, 240, 240);
    expect(darkCues.imageQualityOk).toBe(false);
    expect(darkCues.qualityIssue?.toLowerCase()).toContain('lighting');

    const tinySubjectScene = mkRgba(320, 240, (x, y) =>
      x >= 145 && x <= 170 && y >= 105 && y <= 130 ? [24, 100, 210] : [235, 235, 232]
    );
    const tinySubjectCues = analyzeRgbaVisualCues(tinySubjectScene, 320, 240);
    expect(tinySubjectCues.imageQualityOk).toBe(true);
    const tinyVal = classifyProductImageContent(tinySubjectCues, '');
    expect(tinyVal.valid).toBe(false);
    expect(tinyVal.message?.toLowerCase()).toContain('too small');
  });

  it('supports physical ruler graduation detection, honest single-view bottle height/width, and mixed multi-view missing references', () => {
    const mkRgba = (
      w: number,
      h: number,
      pixelFn: (x: number, y: number) => [number, number, number]
    ): Uint8ClampedArray => {
      const buf = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const [r, g, b] = pixelFn(x, y);
          const idx = (y * w + x) * 4;
          buf[idx] = r;
          buf[idx + 1] = g;
          buf[idx + 2] = b;
          buf[idx + 3] = 255;
        }
      }
      return buf;
    };

    // 1. Physical 15 cm graduated ruler (10 px/cm => 150 x 26 px) beside bottle (220 x 70 px => 22 x 7 cm)
    const bottleWithRuler = mkRgba(440, 320, (x, y) => {
      if (x >= 70 && x <= 140 && y >= 50 && y <= 270) return [28, 120, 200];
      if (x >= 210 && x <= 360 && y >= 220 && y <= 246) {
        // Periodic cm ticks along top ruler rim (every 10 px, 2px dark stroke)
        if (y <= 231 && ((x - 212) % 10 === 0 || (x - 212) % 10 === 1)) {
          return [25, 25, 25];
        }
        return [244, 240, 224];
      }
      return [74, 78, 84];
    });
    const rulerRes = analyzeRgbaVisualCues(bottleWithRuler, 440, 320, DEFAULT_CALIBRATION_REFERENCES.ruler);
    expect(rulerRes.calibrationDetected?.kind).toBe('ruler');
    expect(rulerRes.calibrationDetected?.pixelsPerCm).toBeGreaterThan(8.8);
    expect(rulerRes.calibrationDetected?.pixelsPerCm).toBeLessThan(11.2);

    // 2. Plain ungraduated stick/bar (150 x 26 px) with NO tick marks must be REJECTED (never treated as a ruler)
    const plainStick = mkRgba(440, 320, (x, y) => {
      if (x >= 70 && x <= 140 && y >= 50 && y <= 270) return [28, 120, 200];
      if (x >= 210 && x <= 360 && y >= 220 && y <= 246) return [244, 240, 224];
      return [74, 78, 84];
    });
    const stickRes = analyzeRgbaVisualCues(plainStick, 440, 320, DEFAULT_CALIBRATION_REFERENCES.ruler);
    expect(stickRes.calibrationDetected).toBeNull();

    // 3. Clipped ruler touching right edge must fail cleanly with clipped-edge diagnostic
    const clippedRuler = mkRgba(440, 320, (x, y) => {
      if (x >= 70 && x <= 140 && y >= 50 && y <= 270) return [28, 120, 200];
      if (x >= 295 && x <= 439 && y >= 220 && y <= 246) {
        if (y <= 231 && (x - 295) % 10 <= 1) return [25, 25, 25];
        return [244, 240, 224];
      }
      return [74, 78, 84];
    });
    const clippedRes = analyzeRgbaVisualCues(clippedRuler, 440, 320, DEFAULT_CALIBRATION_REFERENCES.ruler);
    expect(clippedRes.calibrationDetected).toBeNull();
    expect(clippedRes.calibrationDiagnostic?.reasonCode).toBe('clipped-edge');

    // 4. Clear bottle photo WITHOUT reference -> Calibration Required status (zero fabricated dimensions)
    const makeMissingRefView = (viewId: CaptureViewId): CapturedViewAnalysis => ({
      viewId,
      valid: false,
      rejectedReason: 'missing-reference',
      errorMessage: 'Photo is clear, but a CR80 ID / Credit / Debit Card measurement reference is missing.',
      previewDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
      foregroundPx: { width: 70, height: 220 },
      edgeClipped: false,
      imageQualityOk: true,
      calibrationDetected: null,
      checkerboardDetected: false,
      structureState: 'unknown',
      ocrRawText: '',
      parsedStamp: parsePrintedBoxText(''),
      categoryHint: 'drinkware',
      suggestedName: 'Water Bottle',
      viewIdentificationSummary: 'Side / Second Angle · Bottle / Drinkware · Tall vertical silhouette (0.32:1 on image plane)',
    });
    const uncalBottleRec = solveMultiViewReconstruction(
      { front: makeMissingRefView('front') },
      { targetKind: 'product', refSpec: DEFAULT_CALIBRATION_REFERENCES['credit-card'] }
    );
    expect(uncalBottleRec.status).toBe('insufficient-data');
    expect(uncalBottleRec.dimensionsCm).toBeNull();
    expect(uncalBottleRec.summaryMessage).toContain('Needs More Information');

    // 5. Mixed views: 1 calibrated bottle side view (22 x 7 cm) + 1 uncalibrated view -> preserves 2D partial dims, never transfers scale across photos
    const calFrontBottle: CapturedViewAnalysis = {
      viewId: 'front',
      valid: true,
      rejectedReason: null,
      errorMessage: null,
      previewDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
      imageFingerprint: 'fp-bottle-front',
      foregroundPx: { width: 70, height: 220 },
      edgeClipped: false,
      imageQualityOk: true,
      calibrationDetected: { label: 'CR80', pixelsPerCm: 10, kind: 'credit-card' },
      checkerboardDetected: false,
      structureState: 'unknown',
      ocrRawText: '',
      parsedStamp: parsePrintedBoxText(''),
      categoryHint: 'drinkware',
    };
    const mixedPartialRec = solveMultiViewReconstruction(
      { front: calFrontBottle, side: makeMissingRefView('side') },
      { targetKind: 'product', refSpec: DEFAULT_CALIBRATION_REFERENCES['credit-card'] }
    );
    expect(mixedPartialRec.status).toBe('insufficient-data');
    expect(mixedPartialRec.dimensionsCm).toBeNull();
    expect(mixedPartialRec.partialDimensionsCm).not.toBeNull();
    expect(mixedPartialRec.partialDimensionsCm?.axis1Cm).toBe(22);
    expect(mixedPartialRec.partialDimensionsCm?.axis2Cm).toBe(7);
    expect(mixedPartialRec.partialDimensionsCm?.axis3Cm).toBeNull();
    expect(mixedPartialRec.cautionMessage).toContain('cannot calibrate another');

    // 6. 2 calibrated consistent bottle views (22x7 & 22x7.2) + 1 extra view missing reference -> estimates from calibrated pair only, notes exclusion
    const calSideBottle: CapturedViewAnalysis = {
      ...calFrontBottle,
      viewId: 'side',
      imageFingerprint: 'fp-bottle-side',
      foregroundPx: { width: 72, height: 220 },
    };
    const mixedPairRec = solveMultiViewReconstruction(
      { front: calFrontBottle, side: calSideBottle, top: makeMissingRefView('top') },
      { targetKind: 'product', refSpec: DEFAULT_CALIBRATION_REFERENCES['credit-card'] }
    );
    expect(mixedPairRec.status).toBe('estimated');
    expect(mixedPairRec.dimensionsCm).toEqual({ length: 22, width: 7.2, height: 7 });
    expect(mixedPairRec.cautionMessage).toContain('excluded');

    // 7. Forgiving usable quality: dim indoor lighting with clear contrast & minor 1-edge shadow touch must PASS
    const dimUsableProduct = mkRgba(400, 300, (x, y) => {
      // Dark ambient backdrop (~17 lum) + clearly visible product (~62 lum) + slight bottom table shadow touching ~15% of bottom rim
      if (x >= 120 && x <= 260 && y >= 50 && y <= 230) return [52, 68, 92];
      if (y >= 295 && x >= 150 && x <= 210) return [180, 120, 75]; // minor ~15% warm distraction on bottom edge
      return [17, 18, 20];
    });
    const dimCues = analyzeRgbaVisualCues(dimUsableProduct, 400, 300);
    expect(dimCues.imageQualityOk).toBe(true);
    expect(dimCues.edgeClipped).toBe(false);
    expect(classifyProductImageContent(dimCues, '').valid).toBe(true);
  });

  it('materializes browser File bytes into RAM so subsequent source permission revocation (NotReadableError) does not break processing', async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const original = new File([pngBytes], 'gallery-photo.png', { type: 'image/png' });
    let sourceRevoked = false;
    Object.defineProperty(original, 'arrayBuffer', {
      configurable: true,
      value: async () => {
        if (sourceRevoked) {
          throw new DOMException(
            'The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired.',
            'NotReadableError'
          );
        }
        return pngBytes.buffer.slice(0);
      },
    });

    // Materialize immediately while transient file handle is still readable
    const buffered = await materializeUploadFile(original);
    // Simulate OS/gallery/OneDrive handle expiration right after selection
    sourceRevoked = true;
    await expect(original.arrayBuffer()).rejects.toThrow(/could not be read/i);

    // Buffered RAM copy stays readable across multiple passes and preserves header bytes
    const firstRead = new Uint8Array(await buffered.arrayBuffer());
    const secondRead = new Uint8Array(await buffered.slice(0, 8).arrayBuffer());
    expect(Array.from(firstRead)).toEqual(Array.from(pngBytes));
    expect(Array.from(secondRead)).toEqual(Array.from(pngBytes.slice(0, 8)));
    expect(buffered.name).toBe('gallery-photo.png');
    expect(buffered.type).toBe('image/png');
  });

  it('recovers from transient NotReadableError on retry and surfaces a clear retry message when permanently unreadable', async () => {
    const jpgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46]);
    const transientFile = new File([jpgBytes], 'onedrive-item.jpg', { type: 'image/jpeg' });
    let attempts = 0;
    Object.defineProperty(transientFile, 'arrayBuffer', {
      configurable: true,
      value: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new DOMException(
            'The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired.',
            'NotReadableError'
          );
        }
        return jpgBytes.buffer.slice(0);
      },
    });

    const recovered = await materializeUploadFile(transientFile);
    expect(attempts).toBeGreaterThanOrEqual(2);
    expect(new Uint8Array(await recovered.arrayBuffer())).toEqual(jpgBytes);

    const lockedFile = new File([jpgBytes], 'locked-photo.jpg', { type: 'image/jpeg' });
    Object.defineProperty(lockedFile, 'arrayBuffer', {
      configurable: true,
      value: async () => {
        throw new DOMException(
          'The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired.',
          'NotReadableError'
        );
      },
    });
    await expect(materializeUploadFile(lockedFile)).rejects.toThrow(
      /Could not read "locked-photo\.jpg".*temporary file access expired/i
    );
  });

  it('extracts printed box stamp dimensions cleanly even when no separate CR80 card reference is in frame', () => {
    const parsed = parsePrintedBoxText('Heavy Duty Carton 32 x 24 x 16 cm');
    expect(parsed).toMatchObject({
      length: 32,
      width: 24,
      height: 16,
      unit: 'cm',
      matchedText: '32 x 24 x 16 cm',
      materialHint: 'heavy-duty',
      confidence: 'high',
    });
  });

  it('forgives objects near borders, small margins, tabletop shadows, and complex backgrounds while catching severe cropping in Stage B and preserving Stage A acceptance', () => {
    const mkRgba = (
      w: number,
      h: number,
      pixelFn: (x: number, y: number) => [number, number, number]
    ): Uint8ClampedArray => {
      const buf = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const [r, g, b] = pixelFn(x, y);
          const idx = (y * w + x) * 4;
          buf[idx] = r;
          buf[idx + 1] = g;
          buf[idx + 2] = b;
          buf[idx + 3] = 255;
        }
      }
      return buf;
    };

    // 1. Object close to top/left edge (4px margin, zero heavy border cut-off) + CR80 card -> NOT cropped
    const nearEdgeScene = mkRgba(360, 260, (x, y) => {
      if (x >= 4 && x <= 144 && y >= 4 && y <= 144) return [28, 105, 195];
      if (x >= 210 && x <= 320 && y >= 150 && y <= 220) return [244, 242, 238];
      return [52, 56, 62];
    });
    const nearEdgeCues = analyzeRgbaVisualCues(nearEdgeScene, 360, 260);
    expect(nearEdgeCues.imageQualityOk).toBe(true);
    expect(nearEdgeCues.edgeClipped).toBe(false);

    // 2. Cardboard box resting near bottom table edge (25% minor rim contact + bottom table gradient) -> NOT cropped
    const bottomMinorScene = mkRgba(400, 300, (x, y) => {
      if (y >= 245) return [88, 72, 58]; // table surface strip at bottom
      if (x >= 80 && x <= 290 && y >= 40 && y <= 245) return [186, 138, 86];
      return [215, 218, 222];
    });
    const bottomMinorCues = analyzeRgbaVisualCues(bottomMinorScene, 400, 300);
    expect(bottomMinorCues.imageQualityOk).toBe(true);
    expect(bottomMinorCues.edgeClipped).toBe(false);
    expect(classifyBoxImageContent(bottomMinorCues, '').valid).toBe(true);

    // 3. Severely cropped product (>70% along left edge) -> edgeClipped is true, yet Stage A still accepts!
    const severeCropScene = mkRgba(320, 260, (x, y) =>
      x <= 115 && y >= 15 && y <= 235 ? [26, 122, 215] : [60, 62, 66]
    );
    const severeCropCues = analyzeRgbaVisualCues(severeCropScene, 320, 260);
    expect(severeCropCues.edgeClipped).toBe(true);
    expect(severeCropCues.imageQualityOk).toBe(true);
    expect(classifyProductImageContent(severeCropCues, '').valid).toBe(true);

    // 4. Stage A vs Stage B solver decoupling: accepted Stage A views (cropped / missing-ref) report photoAccepted=true
    const croppedAcceptedView: CapturedViewAnalysis = {
      viewId: 'front',
      valid: false,
      photoAccepted: true,
      measurementReliable: false,
      rejectedReason: 'cropped',
      errorMessage:
        'The object is partially outside the frame (cropped at the border). Photo accepted — please upload another angle if possible, or enter dimensions manually.',
      previewDataUrl: 'data:image/jpeg;base64,/9j/4AAQ',
      foregroundPx: { width: 120, height: 180 },
      edgeClipped: true,
      imageQualityOk: true,
      calibrationDetected: null,
      checkerboardDetected: false,
      structureState: 'unknown',
      ocrRawText: '',
      parsedStamp: {
        length: null,
        width: null,
        height: null,
        unit: null,
        dimensionBasisHint: null,
        materialHint: null,
        reusableHint: false,
        fragileHint: false,
        matchedText: null,
        missingFields: ['length', 'width', 'height', 'unit'],
        confidence: 'manual-needed',
        detectedFieldsCount: 0,
      },
      viewIdentificationSummary: 'Tall / Side Profile · Electronics',
      categoryHint: 'electronics',
    };
    expect(isStageAPhotoAccepted(croppedAcceptedView)).toBe(true);

    const rec = solveMultiViewReconstruction(
      { front: croppedAcceptedView },
      { targetKind: 'product' }
    );
    expect(rec.photoAccepted).toBe(true);
    expect(rec.status).toBe('insufficient-data');
    expect(rec.dimensionsCm).toBeNull();
    expect(rec.stageAMessage).toContain('Photo Accepted');

    // Stage A wrong-type rejection fails both photoAccepted and measurement
    const wrongTypeRejected: CapturedViewAnalysis = {
      ...croppedAcceptedView,
      photoAccepted: false,
      rejectedReason: 'wrong-type-box',
      errorMessage: 'This appears to be a cardboard shipping box, not a product.',
    };
    expect(isStageAPhotoAccepted(wrongTypeRejected)).toBe(false);
    const rejRec = solveMultiViewReconstruction(
      { front: wrongTypeRejected },
      { targetKind: 'product' }
    );
    expect(rejRec.photoAccepted).toBe(false);
    expect(rejRec.status).toBe('insufficient-data');
  });

  it('supports judge-proof gallery formats, ISO BMFF HEIC/AVIF magic bytes, white/shaded cartons, and products on warm wooden/complex tabletops', () => {
    // 1. Validate format acceptance for JPG/PNG/WebP/HEIC/HEIF/AVIF + binary OS picker fallback while blocking SVG/HTML/empty/oversized
    expect(validatePhotoFile({ name: 'IMG_1021.HEIC', type: 'image/heic', size: 1_200_000 }).valid).toBe(true);
    expect(validatePhotoFile({ name: 'iphone_photo.heif', type: 'image/heif', size: 800_000 }).valid).toBe(true);
    expect(validatePhotoFile({ name: 'android_dl.jpg', type: 'application/octet-stream', size: 420_000 }).valid).toBe(true);
    expect(validatePhotoFile({ name: 'photo.avif', type: 'image/avif', size: 300_000 }).valid).toBe(true);

    const heicHeader = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]);
    const avifHeader = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66]);
    const bmpHeader = new Uint8Array([0x42, 0x4d, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(hasValidImageMagicBytes(heicHeader)).toBe(true);
    expect(hasValidImageMagicBytes(avifHeader)).toBe(true);
    expect(hasValidImageMagicBytes(bmpHeader)).toBe(true);

    const mkRgba = (
      w: number,
      h: number,
      pixelFn: (x: number, y: number) => [number, number, number]
    ): Uint8ClampedArray => {
      const buf = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const [r, g, b] = pixelFn(x, y);
          const idx = (y * w + x) * 4;
          buf[idx] = r;
          buf[idx + 1] = g;
          buf[idx + 2] = b;
          buf[idx + 3] = 255;
        }
      }
      return buf;
    };

    // 2. Dark bottle / phone on a warm wooden desk (wood grain backdrop must NOT trigger wrong-type-box)
    const productOnWoodDesk = mkRgba(400, 320, (x, y) => {
      if (x >= 160 && x <= 230 && y >= 50 && y <= 260) return [32, 38, 46]; // dark slate water bottle
      const woodBand = Math.round(Math.sin(y * 0.12) * 8);
      return [176 + woodBand, 132 + woodBand, 86 + woodBand];
    });
    const woodDeskCues = analyzeRgbaVisualCues(productOnWoodDesk, 400, 320);
    expect(woodDeskCues.imageQualityOk).toBe(true);
    expect(classifyProductImageContent(woodDeskCues, '').valid).toBe(true);

    // 3. White/grey e-commerce corrugated mailer box (non-kraft carton) must be ACCEPTED cleanly as box
    const whiteMailerBox = mkRgba(420, 320, (x, y) => {
      if (x >= 70 && x <= 350 && y >= 55 && y <= 265) {
        if (x >= 95 && x <= 325 && y >= 75 && y <= 145) return [64, 66, 70]; // open recessed top flap/cavity
        return [236, 236, 234];
      }
      return [110, 114, 118];
    });
    const whiteBoxCues = analyzeRgbaVisualCues(whiteMailerBox, 420, 320);
    expect(whiteBoxCues.imageQualityOk).toBe(true);
    expect(classifyBoxImageContent(whiteBoxCues, '').valid).toBe(true);

    // 4. Shaded indoor kraft box (darker warm cardboard) must be ACCEPTED cleanly as box
    const shadedKraftBox = mkRgba(400, 300, (x, y) => {
      if (x >= 80 && x <= 320 && y >= 50 && y <= 250) return [92, 68, 46];
      return [212, 212, 210];
    });
    const shadedBoxCues = analyzeRgbaVisualCues(shadedKraftBox, 400, 300);
    expect(shadedBoxCues.imageQualityOk).toBe(true);
    expect(classifyBoxImageContent(shadedBoxCues, '').valid).toBe(true);

    // 5. Full-frame close-up product photo (object reaches perimeter with crisp interior edges) must be ACCEPTED
    const closeupFullFramePhone = mkRgba(400, 300, (x, y) => {
      // Dark screen bezel reaches borders; bright silver camera bar & icons inside
      if (x >= 90 && x <= 310 && y >= 65 && y <= 235) {
        if (y >= 80 && y <= 115 && x >= 110 && x <= 290) return [215, 222, 232];
        return [68, 86, 128];
      }
      return [28, 34, 42];
    });
    const closeupCues = analyzeRgbaVisualCues(closeupFullFramePhone, 400, 300);
    expect(closeupCues.imageQualityOk).toBe(true);
    expect(classifyProductImageContent(closeupCues, '').valid).toBe(true);

    // 6. Taped / printed shipping carton with blue & white label stripes passes Stage A cleanly
    const tapedLabeledCarton = mkRgba(400, 300, (x, y) => {
      if (x >= 70 && x <= 330 && y >= 50 && y <= 250) {
        if (x >= 130 && x <= 270 && y >= 95 && y <= 145) return [42, 108, 198]; // colored carrier label
        if (y >= 175 && y <= 198) return [242, 244, 246]; // white barcode label strip
        return [182, 136, 86];
      }
      return [238, 240, 242];
    });
    const tapedBoxCues = analyzeRgbaVisualCues(tapedLabeledCarton, 400, 300);
    expect(tapedBoxCues.imageQualityOk).toBe(true);
    expect(classifyBoxImageContent(tapedBoxCues, '').valid).toBe(true);

    // 7. Tan/brown leather sneaker with textured detail passes Product upload cleanly
    expect(
      classifyProductImageContent(
        {
          imageQualityOk: true,
          qualityIssue: null,
          cardboardFgRatio: 0.48,
          nonKraftColorRatio: 0.05,
          boxShapeDetected: false,
          hasForegroundBounds: true,
          edgeRatio: 0.16,
          foregroundOccupancy: 0.34,
        },
        ''
      ).valid
    ).toBe(true);
  });

  it('prevents false partially-occluded marker rejections on ordinary white products/boxes, deducts walls on single-view boxes, and extracts OCR carton specs', () => {
    const mkRgba = (
      w: number,
      h: number,
      pixelFn: (x: number, y: number) => [number, number, number]
    ): Uint8ClampedArray => {
      const buf = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const [r, g, b] = pixelFn(x, y);
          const idx = (y * w + x) * 4;
          buf[idx] = r;
          buf[idx + 1] = g;
          buf[idx + 2] = b;
          buf[idx + 3] = 255;
        }
      }
      return buf;
    };

    // 1. Open white mailer box without any CR80 card must NEVER trigger 'partially-occluded'
    const openWhiteMailer = mkRgba(420, 320, (x, y) => {
      if (x >= 70 && x <= 350 && y >= 55 && y <= 265) {
        if (x >= 95 && x <= 325 && y >= 75 && y <= 145) return [64, 66, 70];
        return [236, 236, 234];
      }
      return [110, 114, 118];
    });
    const whiteMailerCues = analyzeRgbaVisualCues(
      openWhiteMailer,
      420,
      320,
      DEFAULT_CALIBRATION_REFERENCES['credit-card']
    );
    expect(whiteMailerCues.calibrationDetected).toBeNull();
    expect(whiteMailerCues.calibrationDiagnostic?.reasonCode ?? null).not.toBe('partially-occluded');

    // 2. White ceramic mug / notched bright product alone must NEVER trigger 'partially-occluded'
    const notchedWhiteProduct = mkRgba(400, 300, (x, y) => {
      if (x >= 120 && x <= 290 && y >= 70 && y <= 240 && !(x > 220 && y < 170)) {
        return [240, 240, 238];
      }
      return [72, 76, 82];
    });
    const solitaryProductCues = analyzeRgbaVisualCues(
      notchedWhiteProduct,
      400,
      300,
      DEFAULT_CALIBRATION_REFERENCES['credit-card']
    );
    expect(solitaryProductCues.calibrationDetected).toBeNull();
    expect(solitaryProductCues.calibrationDiagnostic).toBeNull();

    // 3. Single calibrated box view deducts wall thickness into usable internal axes (never raw external cm)
    const emptyStamp = parsePrintedBoxText('');
    const singleBoxView: CapturedViewAnalysis = {
      viewId: 'front',
      valid: true,
      photoAccepted: true,
      measurementReliable: true,
      rejectedReason: null,
      errorMessage: null,
      previewDataUrl: 'data:image/jpeg;base64,box1',
      foregroundPx: { width: 300, height: 150 }, // 30 x 15 cm external at 10 px/cm
      edgeClipped: false,
      imageQualityOk: true,
      calibrationDetected: { label: 'CR80', pixelsPerCm: 10, kind: 'credit-card' },
      checkerboardDetected: false,
      structureState: 'closed',
      ocrRawText: '',
      parsedStamp: emptyStamp,
      imageFingerprint: 'fp-single-box',
    };
    const singleBoxRec = solveMultiViewReconstruction(
      { front: singleBoxView },
      { targetKind: 'box', materialType: 'single-wall', establishedWallThicknessMm: 3 }
    );
    expect(singleBoxRec.partialDimensionsCm?.axis1Cm).toBe(29.4);
    expect(singleBoxRec.partialDimensionsCm?.axis2Cm).toBe(14.4);
    expect(singleBoxRec.partialDimensionsCm?.axis3Cm).toBeNull();
    expect(singleBoxRec.wallDeductionMm).toBe(6);

    // 4. Printed box dimensions OCR in capture workflow converts external carton label to internal cm
    const printedBoxView: CapturedViewAnalysis = {
      ...singleBoxView,
      valid: false,
      measurementReliable: false,
      rejectedReason: 'missing-reference',
      calibrationDetected: null,
      ocrRawText: 'Outside 32 x 22 x 16 cm Double Wall',
      parsedStamp: parsePrintedBoxText('Outside 32 x 22 x 16 cm Double Wall'),
      matchedSpec: {
        name: 'Printed Carton Specification',
        lengthCm: 32,
        widthCm: 22,
        heightCm: 16,
        source: 'printed-spec',
        dimensionBasis: 'external',
      },
    };
    const printedBoxRec = solveMultiViewReconstruction(
      { front: printedBoxView },
      { targetKind: 'box', materialType: 'double-wall' }
    );
    expect(printedBoxRec.status).toBe('estimated');
    expect(printedBoxRec.isInternalBox).toBe(true);
    expect(printedBoxRec.wallDeductionMm).toBe(12);
    expect(printedBoxRec.dimensionsCm).toEqual({ length: 30.8, width: 20.8, height: 14.8 });

    // 5. Verified product model spec populates dimensions cleanly even without reference card
    const verifiedModelProductView: CapturedViewAnalysis = {
      ...singleBoxView,
      valid: false,
      measurementReliable: false,
      rejectedReason: 'missing-reference',
      calibrationDetected: null,
      matchedSpec: {
        name: 'Apple iPhone 15',
        lengthCm: 14.8,
        widthCm: 7.2,
        heightCm: 0.8,
        source: 'verified-model',
      },
    };
    const prodSpecRec = solveMultiViewReconstruction(
      { front: verifiedModelProductView },
      { targetKind: 'product' }
    );
    expect(prodSpecRec.status).toBe('verified');
    expect(prodSpecRec.dimensionsCm).toEqual({ length: 14.8, width: 7.2, height: 0.8 });

    // 6. Minor blur (~1px soft focus) is ACCEPTED, while full-frame close-up kraft box filling 90% of frame passes
    const sharpBottle = mkRgba(320, 240, (x, y) =>
      x >= 110 && x <= 210 && y >= 40 && y <= 210 ? [38, 92, 168] : [220, 222, 226]
    );
    const minorBlurBottle = new Uint8ClampedArray(sharpBottle.length);
    for (let y = 0; y < 240; y++) {
      for (let x = 0; x < 320; x++) {
        let rSum = 0, gSum = 0, bSum = 0, cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const sx = Math.max(0, Math.min(319, x + dx));
            const sy = Math.max(0, Math.min(239, y + dy));
            const sIdx = (sy * 320 + sx) * 4;
            rSum += sharpBottle[sIdx];
            gSum += sharpBottle[sIdx + 1];
            bSum += sharpBottle[sIdx + 2];
            cnt++;
          }
        }
        const dIdx = (y * 320 + x) * 4;
        minorBlurBottle[dIdx] = Math.round(rSum / cnt);
        minorBlurBottle[dIdx + 1] = Math.round(gSum / cnt);
        minorBlurBottle[dIdx + 2] = Math.round(bSum / cnt);
        minorBlurBottle[dIdx + 3] = 255;
      }
    }
    const minorBlurCues = analyzeRgbaVisualCues(minorBlurBottle, 320, 240);
    expect(minorBlurCues.imageQualityOk).toBe(true);
    expect(classifyProductImageContent(minorBlurCues, '').valid).toBe(true);

    const closeupBox = mkRgba(400, 300, (x, y) => {
      // Box fills 90%+ of frame including corners, with crease/tape edges in interior
      if (y >= 132 && y <= 140 && x >= 35 && x <= 365) return [110, 82, 52];
      return [176, 134, 86];
    });
    const closeupBoxCues = analyzeRgbaVisualCues(closeupBox, 400, 300);
    expect(closeupBoxCues.imageQualityOk).toBe(true);
    expect(classifyBoxImageContent(closeupBoxCues, '').valid).toBe(true);

    // 7. Printed CR80 ID/credit card containing dark EMV chip + magnetic/text markings inside intact perimeter calibrates cleanly
    const printedCardScene = mkRgba(440, 320, (x, y) => {
      if (x >= 40 && x <= 140 && y >= 50 && y <= 230) return [30, 118, 200]; // product item
      if (x >= 260 && x <= 346 && y >= 180 && y <= 234) {
        // Dark stripe/EMV chip graphics inside card (all 4 outer borders stay bright white!)
        if (y >= 190 && y <= 200 && x >= 266 && x <= 340) return [32, 34, 38];
        if (x >= 274 && x <= 302 && y >= 206 && y <= 224) return [42, 46, 52];
        return [242, 242, 240];
      }
      return [70, 74, 80];
    });
    const printedCardRes = analyzeRgbaVisualCues(
      printedCardScene,
      440,
      320,
      DEFAULT_CALIBRATION_REFERENCES['credit-card']
    );
    expect(printedCardRes.calibrationDetected?.kind).toBe('credit-card');
    expect(printedCardRes.calibrationDetected?.pixelsPerCm).toBeGreaterThan(9.2);
    expect(printedCardRes.calibrationDetected?.pixelsPerCm).toBeLessThan(11.0);
  });

  it('handles open box dark cavities, colored bank cards on wooden desks, small barcode labels, and single-view matched carton specs', () => {
    const mkRgba = (
      width: number,
      height: number,
      painter: (x: number, y: number) => [number, number, number]
    ): Uint8ClampedArray => {
      const data = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const [r, g, b] = painter(x, y);
          const idx = (y * width + x) * 4;
          data[idx] = r;
          data[idx + 1] = g;
          data[idx + 2] = b;
          data[idx + 3] = 255;
        }
      }
      return data;
    };

    // 1. Open brown cardboard box on wood desk + white card beside it -> must detect white card, NEVER dark cavity!
    const openWoodWithWhiteCard = mkRgba(600, 420, (x, y) => {
      if (x >= 80 && x <= 320 && y >= 100 && y <= 280) {
        if (x >= 100 && x <= 300 && y >= 118 && y <= 244) return [64, 44, 26]; // dark interior cavity
        if (x <= 83 || x >= 317 || y <= 103 || y >= 277) return [115, 82, 48]; // outer carton rim/edge
        return [184, 136, 84]; // brown kraft box wall
      }
      if (x >= 380 && x <= 466 && y >= 216 && y <= 270) return [248, 248, 246]; // white CR80 card (10 px/cm)
      return [189, 146, 96]; // warm wooden desk
    });
    const openRes = analyzeRgbaVisualCues(
      openWoodWithWhiteCard,
      600,
      420,
      DEFAULT_CALIBRATION_REFERENCES['credit-card']
    );
    expect(openRes.calibrationDetected?.kind).toBe('credit-card');
    expect(openRes.calibrationDetected?.pixelsPerCm).toBeGreaterThan(8.5);
    expect(openRes.calibrationDetected?.pixelsPerCm).toBeLessThan(11.5);
    expect(openRes.foregroundPx?.width ?? 0).toBeGreaterThan(220);
    expect(openRes.foregroundPx?.width ?? 0).toBeLessThan(260);

    // 2. Dark blue bank card on warm wood desk beside closed cardboard box with small shipping sticker
    const blueCardWood = mkRgba(600, 420, (x, y) => {
      if (x >= 80 && x <= 320 && y >= 100 && y <= 260) {
        if (x >= 95 && x <= 135 && y >= 115 && y <= 140) return [248, 248, 248]; // small white shipping sticker on carton
        return [184, 136, 84];
      }
      if (x >= 380 && x <= 466 && y >= 200 && y <= 254) return [20, 60, 120]; // dark blue CR80 card
      return [189, 146, 96];
    });
    const blueRes = analyzeRgbaVisualCues(
      blueCardWood,
      600,
      420,
      DEFAULT_CALIBRATION_REFERENCES['credit-card']
    );
    expect(blueRes.calibrationDetected?.kind).toBe('credit-card');
    expect(blueRes.calibrationDetected?.pixelsPerCm).toBeGreaterThan(8.5);
    expect(blueRes.calibrationDetected?.pixelsPerCm).toBeLessThan(11.5);

    // 3. Uncalibrated brown box on wood with small shipping sticker -> must NOT emit false 'too-small' card warning
    const noCardBoxSticker = mkRgba(600, 420, (x, y) => {
      if (x >= 120 && x <= 420 && y >= 110 && y <= 290) {
        if (x >= 140 && x <= 185 && y >= 125 && y <= 150) return [248, 248, 248];
        return [184, 136, 84];
      }
      return [189, 146, 96];
    });
    const noCardRes = analyzeRgbaVisualCues(
      noCardBoxSticker,
      600,
      420,
      DEFAULT_CALIBRATION_REFERENCES['credit-card']
    );
    expect(noCardRes.calibrationDetected).toBeNull();
    expect(noCardRes.calibrationDiagnostic?.reasonCode).not.toBe('too-small');

    // 4. Single calibrated box view + printed carton matchedSpec -> uses full L x W x H carton spec cleanly
    const printedPlusOneCal: Partial<Record<CaptureViewId, CapturedViewAnalysis>> = {
      front: {
        viewId: 'front',
        valid: true,
        photoAccepted: true,
        rejectedReason: null,
        errorMessage: null,
        previewDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
        foregroundPx: { width: 300, height: 150 },
        edgeClipped: false,
        imageQualityOk: true,
        calibrationDetected: { label: 'CR80', pixelsPerCm: 10, kind: 'credit-card' },
        checkerboardDetected: false,
        structureState: 'closed',
        ocrRawText: 'INSIDE 30 x 20 x 15 cm',
        parsedStamp: parsePrintedBoxText('INSIDE 30 x 20 x 15 cm'),
        matchedSpec: {
          name: 'Printed Carton Specification',
          lengthCm: 30,
          widthCm: 20,
          heightCm: 15,
          source: 'printed-spec',
          dimensionBasis: 'internal',
        },
      },
    };
    const printedBoxRec = solveMultiViewReconstruction(printedPlusOneCal, {
      targetKind: 'box',
      materialType: 'single-wall',
      establishedWallThicknessMm: 3,
    });
    expect(printedBoxRec.status).toBe('verified');
    expect(printedBoxRec.dimensionsCm).toEqual({ length: 30, width: 20, height: 15 });
  });
});
