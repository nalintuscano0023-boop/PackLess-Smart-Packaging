import { describe, expect, it } from 'vitest';
import {
  buildAnalysisMessages,
  hasValidImageMagicBytes,
  parsePrintedBoxText,
  validatePhotoFile,
} from './boxPhotoAnalyzer';
import { optimizePackaging } from './optimizer';
import { DEFAULT_SETTINGS, DEMO_BOX_PRESETS, SAMPLE_SCENARIOS } from '../data/presets';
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

  it('provides 5 distinct predefined Demo Boxes that work accurately with optimizePackaging', () => {
    expect(DEMO_BOX_PRESETS).toHaveLength(5);

    const uniqueDims = new Set(
      DEMO_BOX_PRESETS.map((p) => `${p.box.length}x${p.box.width}x${p.box.height}`)
    );
    const uniqueImgs = new Set(DEMO_BOX_PRESETS.map((p) => p.imagePath));
    expect(uniqueDims.size).toBe(5);
    expect(uniqueImgs.size).toBe(5);

    for (const preset of DEMO_BOX_PRESETS) {
      expect(preset.box.isDemo).toBe(true);
      expect(preset.box.hasPhoto).toBe(true);
      expect(preset.imagePath).toMatch(/^\/demo-boxes\/[a-z0-9-]+\.png$/);
    }

    const demoBoxes = DEMO_BOX_PRESETS.map((p) => p.box);
    const largeDemo = DEMO_BOX_PRESETS.find((p) => p.id === 'demo-box-large')!;
    const keyboard = SAMPLE_SCENARIOS.find((s) => s.id === 'keyboard')!.product;

    // Flat rotated keyboard (15x33x5 cm) should select Demo Wide & Flat Box (40x30x10 cm) over Medium/Large/Tall
    const resKeyboard = optimizePackaging(
      keyboard,
      demoBoxes,
      DEFAULT_SETTINGS,
      largeDemo.box.id
    );
    expect(resKeyboard.valid).toBe(true);
    expect(resKeyboard.recommended?.box.id).toBe('demo-box-wide-flat');
    expect(resKeyboard.comparison?.surfaceAreaSavedPct).toBeGreaterThan(0);

    // Tall fragile vase (14x14x30 cm upright) should fit ONLY Demo Tall Box (22x20x36 cm)
    const tallVase: ProductSpec = {
      name: 'Tall Glass Vase',
      length: 14,
      width: 14,
      height: 30,
      dimensionUnit: 'cm',
      weight: 1.2,
      weightUnit: 'kg',
      fragile: true,
      allowRotation: true,
      keepUpright: true,
    };
    const resTall = optimizePackaging(tallVase, demoBoxes, DEFAULT_SETTINGS, largeDemo.box.id);
    expect(resTall.recommended?.box.id).toBe('demo-box-tall');

    // Small accessory (12x10x7 cm) should select Demo Small Box (20x15x12 cm)
    const smallAccessory: ProductSpec = {
      name: 'USB Hub',
      length: 12,
      width: 10,
      height: 7,
      dimensionUnit: 'cm',
      weight: 220,
      weightUnit: 'g',
      fragile: false,
      allowRotation: true,
      keepUpright: false,
    };
    const resSmall = optimizePackaging(smallAccessory, demoBoxes, DEFAULT_SETTINGS, largeDemo.box.id);
    expect(resSmall.recommended?.box.id).toBe('demo-box-small');
  });
});
