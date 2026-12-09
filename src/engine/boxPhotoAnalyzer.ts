import {
  BoxMeasurementMethod,
  BoxPhotoAnalysisResult,
  DimensionSourceStatus,
  DimensionUnit,
  ImageContentValidation,
  MaterialType,
  ParsedBoxStamp,
  PhotoAnalysisStatus,
  ProductCategoryId,
  ProductMeasurementMethod,
  ProductPhotoSuggestion,
  SavedProduct,
} from '../types/packaging';
import { MATERIAL_PRESETS_SAFE_DEFAULTS } from '../data/presets';
import { SECURITY_LIMITS, sanitizePhotoDataUrl, sanitizeText } from '../security/sanitize';
import { fromMm, toMm } from './units';

export const ACCEPTED_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

interface BrowserTextDetector {
  detect(image: ImageBitmapSource): Promise<Array<{ rawValue?: string }>>;
}

function getTextDetectorConstructor(): (new () => BrowserTextDetector) | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { TextDetector?: unknown }).TextDetector;
  return typeof candidate === 'function'
    ? (candidate as new () => BrowserTextDetector)
    : null;
}

export function validatePhotoFile(file: {
  name?: string;
  type: string;
  size: number;
}): { valid: boolean; error?: string } {
  const mime = (file.type || '').toLowerCase();
  if (!ACCEPTED_IMAGE_MIME_TYPES.has(mime)) {
    return {
      valid: false,
      error: 'Please choose a JPG, PNG, or WebP photo.',
    };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return {
      valid: false,
      error: 'The selected image file is empty.',
    };
  }
  if (file.size > SECURITY_LIMITS.MAX_PHOTO_UPLOAD_BYTES) {
    return {
      valid: false,
      error: 'Photo is too large (max 15 MB). Try a smaller or cropped image.',
    };
  }
  return { valid: true };
}

/**
 * Checks raw file magic bytes for JPEG, PNG, or WebP to reject spoofed file extensions.
 */
export function hasValidImageMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return true;
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return true;
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return true;
  }
  return false;
}

function normalizeParsedUnit(rawUnit: string | undefined): DimensionUnit | null {
  if (!rawUnit) return null;
  const u = rawUnit.toLowerCase().trim();
  if (u === 'cm' || u === 'cms' || u === 'centimeters') return 'cm';
  if (u === 'mm' || u === 'millimeters') return 'mm';
  if (u === 'in' || u === 'inch' || u === 'inches' || u === '"' || u === '”' || u === '″') {
    return 'in';
  }
  return null;
}

function isReasonableBoxDim(val: number, unit: DimensionUnit): boolean {
  if (!Number.isFinite(val) || val <= 0) return false;
  const mm = toMm(val, unit);
  return Number.isFinite(mm) && mm >= 10 && mm <= SECURITY_LIMITS.MAX_DIM_MM;
}

/**
 * Pure parser that extracts printed box dimensions (L x W x H), units, and packaging cues
 * from OCR text or a box stamp label. Never invents or guesses unprinted numbers.
 */
export function parsePrintedBoxText(rawText: string): ParsedBoxStamp {
  const clean = sanitizeText(rawText, 1200);
  const lower = clean.toLowerCase();

  let length: number | null = null;
  let width: number | null = null;
  let height: number | null = null;
  let unit: DimensionUnit | null = null;
  let matchedText: string | null = null;

  // 1. Detect labeled dimensions (e.g., "L 30 W 20 H 15 cm" or "Length: 12 in, Width: 8 in")
  const lMatch = clean.match(
    /\b(?:len(?:gth)?|l)\s*[:=\-]?\s*(\d{1,4}(?:[.,]\d{1,2})?)\s*(cm|mm|in(?:ch(?:es)?)?|["”″])?/i
  );
  const wMatch = clean.match(
    /\b(?:wid(?:th)?|w)\s*[:=\-]?\s*(\d{1,4}(?:[.,]\d{1,2})?)\s*(cm|mm|in(?:ch(?:es)?)?|["”″])?/i
  );
  const hMatch = clean.match(
    /\b(?:hei(?:ght)?|depth|h|d)\s*[:=\-]?\s*(\d{1,4}(?:[.,]\d{1,2})?)\s*(cm|mm|in(?:ch(?:es)?)?|["”″])?/i
  );

  // 2. Detect standard triplet notation (e.g., "30 x 20 x 15 cm", "12\" x 8\" x 6\"", "300×200×150mm")
  const tripletMatch = clean.match(
    /(\d{1,4}(?:[.,]\d{1,2})?)\s*(cm|mm|in(?:ch(?:es)?)?|["”″])?\s*[x×*]\s*(\d{1,4}(?:[.,]\d{1,2})?)\s*(cm|mm|in(?:ch(?:es)?)?|["”″])?\s*[x×*]\s*(\d{1,4}(?:[.,]\d{1,2})?)\s*(cm|mm|in(?:ch(?:es)?)?|["”″])?/i
  );

  // 3. Detect partial pair (e.g., "24 x 18 cm")
  const pairMatch = !tripletMatch
    ? clean.match(
        /(\d{1,4}(?:[.,]\d{1,2})?)\s*(cm|mm|in(?:ch(?:es)?)?|["”″])?\s*[x×*]\s*(\d{1,4}(?:[.,]\d{1,2})?)\s*(cm|mm|in(?:ch(?:es)?)?|["”″])?/i
      )
    : null;

  if (tripletMatch) {
    const rawL = parseFloat(tripletMatch[1].replace(',', '.'));
    const rawW = parseFloat(tripletMatch[3].replace(',', '.'));
    const rawH = parseFloat(tripletMatch[5].replace(',', '.'));
    const parsedUnit =
      normalizeParsedUnit(tripletMatch[6]) ??
      normalizeParsedUnit(tripletMatch[4]) ??
      normalizeParsedUnit(tripletMatch[2]);

    const checkUnit = parsedUnit ?? 'cm';
    if (
      isReasonableBoxDim(rawL, checkUnit) &&
      isReasonableBoxDim(rawW, checkUnit) &&
      isReasonableBoxDim(rawH, checkUnit)
    ) {
      length = rawL;
      width = rawW;
      height = rawH;
      unit = parsedUnit;
      matchedText = tripletMatch[0].trim();
    }
  } else if (lMatch || wMatch || hMatch) {
    const parsedUnit =
      normalizeParsedUnit(lMatch?.[2]) ??
      normalizeParsedUnit(wMatch?.[2]) ??
      normalizeParsedUnit(hMatch?.[2]);
    const checkUnit = parsedUnit ?? 'cm';

    if (lMatch) {
      const val = parseFloat(lMatch[1].replace(',', '.'));
      if (isReasonableBoxDim(val, checkUnit)) length = val;
    }
    if (wMatch) {
      const val = parseFloat(wMatch[1].replace(',', '.'));
      if (isReasonableBoxDim(val, checkUnit)) width = val;
    }
    if (hMatch) {
      const val = parseFloat(hMatch[1].replace(',', '.'));
      if (isReasonableBoxDim(val, checkUnit)) height = val;
    }
    unit = parsedUnit;
    matchedText = [lMatch?.[0], wMatch?.[0], hMatch?.[0]].filter(Boolean).join(' · ') || null;
  } else if (pairMatch) {
    const rawL = parseFloat(pairMatch[1].replace(',', '.'));
    const rawW = parseFloat(pairMatch[3].replace(',', '.'));
    const parsedUnit = normalizeParsedUnit(pairMatch[4]) ?? normalizeParsedUnit(pairMatch[2]);
    const checkUnit = parsedUnit ?? 'cm';
    if (isReasonableBoxDim(rawL, checkUnit) && isReasonableBoxDim(rawW, checkUnit)) {
      length = rawL;
      width = rawW;
      unit = parsedUnit;
      matchedText = pairMatch[0].trim();
    }
  }

  // Standalone unit detection if unit wasn't adjacent to numbers
  if (!unit) {
    if (/\bmillimeters?\b|\bmm\b/i.test(clean)) unit = 'mm';
    else if (/\bcentimeters?\b|\bcm\b/i.test(clean)) unit = 'cm';
    else if (/\binch(?:es)?\b|\bin\b/i.test(clean)) unit = 'in';
  }

  let materialHint: MaterialType | null = null;
  if (/heavy[\s-]?duty|triple[\s-]?wall|44\s*ect/i.test(lower)) {
    materialHint = 'heavy-duty';
  } else if (/double[\s-]?wall|dw\b|42\s*ect|48\s*ect/i.test(lower)) {
    materialHint = 'double-wall';
  } else if (/mailer|bubble|pouch/i.test(lower)) {
    materialHint = 'kraft-mailer';
  } else if (/single[\s-]?wall|32\s*ect|corrugated/i.test(lower)) {
    materialHint = 'single-wall';
  }

  let dimensionBasisHint: 'internal' | 'external' | null = null;
  if (/\b(?:inside|internal|inner|id\b)/i.test(lower)) {
    dimensionBasisHint = 'internal';
  } else if (/\b(?:outside|external|outer|od\b)/i.test(lower)) {
    dimensionBasisHint = 'external';
  }

  const reusableHint = /\b(?:reusable|returnable|reclaim(?:ed)?|reuse)\b/i.test(lower);
  const fragileHint = /\b(?:fragile|glass|handle with care|this side up)\b/i.test(lower);

  const missingFields: ParsedBoxStamp['missingFields'] = [];
  if (length === null) missingFields.push('length');
  if (width === null) missingFields.push('width');
  if (height === null) missingFields.push('height');
  if (unit === null) missingFields.push('unit');

  const detectedFieldsCount = 4 - missingFields.length;
  const confidence: ParsedBoxStamp['confidence'] =
    length !== null && width !== null && height !== null && unit !== null
      ? 'high'
      : length !== null || width !== null || height !== null
        ? 'partial'
        : 'manual-needed';

  return {
    length,
    width,
    height,
    unit,
    dimensionBasisHint,
    materialHint,
    reusableHint,
    fragileHint,
    matchedText,
    missingFields,
    confidence,
    detectedFieldsCount,
  };
}

export interface VisualCueSummary {
  cardboardToneDetected: boolean;
  cardboardFgRatio: number;
  nonKraftColorRatio: number;
  boxShapeDetected: boolean;
  hasForegroundBounds: boolean;
  edgeRatio: number;
  foregroundOccupancy: number;
  darkCavityRatio: number;
  structureState: 'open' | 'closed' | 'unknown';
  shapeAspectRatio: number | null;
  foregroundPx: { width: number; height: number } | null;
  calibrationDetected: { label: string; pixelsPerCm: number } | null;
  aspectHint: string | null;
  imageQualityOk: boolean;
  qualityIssue: string | null;
}

export const CALIBRATION_REFERENCE_PRESETS = [
  { id: 'id-card', label: 'ID / Credit Card (8.56 × 5.40 cm)', longCm: 8.56, shortCm: 5.4, aspect: 1.586 },
  { id: 'a4-sheet', label: 'A4 Paper (29.7 × 21.0 cm)', longCm: 29.7, shortCm: 21.0, aspect: 1.414 },
  { id: 'us-letter', label: 'US Letter (27.94 × 21.59 cm)', longCm: 27.94, shortCm: 21.59, aspect: 1.294 },
] as const;

function getWallThicknessMm(materialHint: MaterialType | null): number {
  return MATERIAL_PRESETS_SAFE_DEFAULTS[materialHint ?? 'single-wall'].wall;
}

function isWarmKraftPixel(r: number, g: number, b: number): boolean {
  return (
    r >= 100 &&
    r <= 240 &&
    g >= 68 &&
    g <= 215 &&
    b >= 35 &&
    b <= 185 &&
    r > g + 5 &&
    g >= b + 3 &&
    r - b >= 16
  );
}

function analyzeCanvasVisualCues(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number
): VisualCueSummary {
  const sampleW = Math.min(160, w);
  const sampleH = Math.min(160, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  const stepX = Math.max(1, Math.floor(w / sampleW));
  const stepY = Math.max(1, Math.floor(h / sampleH));

  // Estimate background tone from outer border pixels
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  let bgCount = 0;
  for (let y = 0; y < h; y += stepY) {
    for (let x = 0; x < w; x += stepX) {
      const isBorder = x < w * 0.08 || x > w * 0.92 || y < h * 0.08 || y > h * 0.92;
      if (!isBorder) continue;
      const idx = (y * w + x) * 4;
      bgR += data[idx];
      bgG += data[idx + 1];
      bgB += data[idx + 2];
      bgCount++;
    }
  }
  if (bgCount > 0) {
    bgR /= bgCount;
    bgG /= bgCount;
    bgB /= bgCount;
  }

  let totalSamples = 0;
  let lumSum = 0;
  let minLum = 255;
  let maxLum = 0;
  let cardboardPixels = 0;
  let fgPixels = 0;
  let fgCardboardPixels = 0;
  let fgNonKraftPixels = 0;
  let edgePixels = 0;
  let upperCenterPixels = 0;
  let upperCenterDarkPixels = 0;
  let fgMinX = w;
  let fgMaxX = 0;
  let fgMinY = h;
  let fgMaxY = 0;

  for (let y = 1; y < h - 1; y += stepY) {
    for (let x = 1; x < w - 1; x += stepX) {
      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = (r + g + b) / 3;
      totalSamples++;
      lumSum += lum;
      if (lum < minLum) minLum = lum;
      if (lum > maxLum) maxLum = lum;

      const kraft = isWarmKraftPixel(r, g, b);
      if (kraft) cardboardPixels++;

      // Recessed dark cavity cue in upper-center zone (common for open box interiors)
      if (x > w * 0.28 && x < w * 0.72 && y > h * 0.18 && y < h * 0.56) {
        upperCenterPixels++;
        if (lum < 78) upperCenterDarkPixels++;
      }

      const bgDiff = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
      const rightIdx = (y * w + (x + 1)) * 4;
      const downIdx = ((y + 1) * w + x) * 4;
      const lumR = (data[rightIdx] + data[rightIdx + 1] + data[rightIdx + 2]) / 3;
      const lumD = (data[downIdx] + data[downIdx + 1] + data[downIdx + 2]) / 3;
      const hasEdge = Math.abs(lum - lumR) + Math.abs(lum - lumD) > 32;

      if (hasEdge) edgePixels++;
      const inInterior = x > w * 0.1 && x < w * 0.9 && y > h * 0.1 && y < h * 0.9;
      if (hasEdge || bgDiff > 68) {
        if (x < fgMinX) fgMinX = x;
        if (x > fgMaxX) fgMaxX = x;
        if (y < fgMinY) fgMinY = y;
        if (y > fgMaxY) fgMaxY = y;
      }

      if (bgDiff > 64 || (inInterior && kraft)) {
        fgPixels++;
        if (kraft) {
          fgCardboardPixels++;
        } else {
          const maxC = Math.max(r, g, b);
          const minC = Math.min(r, g, b);
          const hasChromaticNonKraft = maxC - minC > 24 && !(r > g + 5 && g >= b);
          const isCoolDarkOrMetallic = b >= r - 2 && lum < 210;
          if (hasChromaticNonKraft || isCoolDarkOrMetallic) {
            fgNonKraftPixels++;
          }
        }
      }
    }
  }

  const meanLum = totalSamples > 0 ? lumSum / totalSamples : 128;
  const lumSpan = maxLum - minLum;
  const cardboardRatio = totalSamples > 0 ? cardboardPixels / totalSamples : 0;
  const edgeRatio = totalSamples > 0 ? edgePixels / totalSamples : 0;
  const darkCavityRatio =
    upperCenterPixels > 0 ? upperCenterDarkPixels / upperCenterPixels : 0;
  const cardboardFgRatio = fgPixels > 0 ? fgCardboardPixels / fgPixels : cardboardRatio;
  const nonKraftColorRatio = fgPixels > 0 ? fgNonKraftPixels / fgPixels : 0;

  let qualityIssue: string | null = null;
  if (w < 64 || h < 64) {
    qualityIssue = 'Photo resolution is too low to inspect object details clearly.';
  } else if (meanLum < 26) {
    qualityIssue = 'Photo is too dark—retake in brighter lighting for better inspection.';
  } else if (meanLum > 246 && edgeRatio < 0.015) {
    qualityIssue = 'Photo is overexposed or blank—upload a clearer image of the item.';
  } else if (lumSpan < 20 || edgeRatio < 0.008) {
    qualityIssue = 'Subject contrast is too blurry or uniform to detect clear edges.';
  }
  const imageQualityOk = qualityIssue === null;

  const cardboardToneDetected = cardboardRatio >= 0.14 || cardboardFgRatio >= 0.28;
  const hasForegroundBounds = imageQualityOk && fgMaxX > fgMinX && fgMaxY > fgMinY;
  const boxShapeDetected = edgeRatio >= 0.025 && hasForegroundBounds;
  const foregroundOccupancy = hasForegroundBounds
    ? ((fgMaxX - fgMinX) * (fgMaxY - fgMinY)) / Math.max(1, w * h)
    : 0;

  let shapeAspectRatio: number | null = null;
  let aspectHint: string | null = null;
  if (hasForegroundBounds) {
    const bw = fgMaxX - fgMinX;
    const bh = fgMaxY - fgMinY;
    const ratio = Number((bw / Math.max(1, bh)).toFixed(2));
    if (bw > w * 0.08 && bh > h * 0.08 && ratio >= 0.15 && ratio <= 6) {
      shapeAspectRatio = ratio;
      if (ratio > 1.4) {
        aspectHint = `Wide horizontal silhouette (${ratio}:1 on image plane)`;
      } else if (ratio < 0.72) {
        aspectHint = `Tall vertical silhouette (${ratio}:1 on image plane)`;
      } else {
        aspectHint = `Balanced silhouette (${ratio}:1 on image plane)`;
      }
    }
  }

  let structureState: 'open' | 'closed' | 'unknown' = 'unknown';
  if (cardboardToneDetected || boxShapeDetected) {
    structureState = darkCavityRatio >= 0.22 ? 'open' : 'closed';
  }

  const foregroundPx = hasForegroundBounds
    ? { width: fgMaxX - fgMinX, height: fgMaxY - fgMinY }
    : null;

  // Detect a white reference card/sheet only when the background itself is non-white
  let calibrationDetected: { label: string; pixelsPerCm: number } | null = null;
  const bgLum = (bgR + bgG + bgB) / 3;
  if (hasForegroundBounds && bgLum <= 195 && bgCount > 0) {
    let calMinX = w;
    let calMaxX = 0;
    let calMinY = h;
    let calMaxY = 0;
    let calPixels = 0;
    for (let y = 2; y < h - 2; y += stepY) {
      for (let x = 2; x < w - 2; x += stepX) {
        const idx = (y * w + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const lum = (r + g + b) / 3;
        const chroma = Math.max(r, g, b) - Math.min(r, g, b);
        if (lum >= 225 && chroma <= 18) {
          calPixels++;
          if (x < calMinX) calMinX = x;
          if (x > calMaxX) calMaxX = x;
          if (y < calMinY) calMinY = y;
          if (y > calMaxY) calMaxY = y;
        }
      }
    }
    const calW = calMaxX - calMinX;
    const calH = calMaxY - calMinY;
    const boxAreaSamples = ((calW / stepX) * (calH / stepY)) || 1;
    const solidity = calPixels / boxAreaSamples;
    const frameFrac = (calW * calH) / Math.max(1, w * h);
    if (calW >= 24 && calH >= 16 && solidity >= 0.72 && frameFrac >= 0.015 && frameFrac <= 0.35) {
      const ratio = Math.max(calW, calH) / Math.max(1, Math.min(calW, calH));
      const matchedRef = CALIBRATION_REFERENCE_PRESETS.find(
        (preset) => Math.abs(preset.aspect - ratio) <= 0.12
      );
      if (matchedRef) {
        const pxPerCm = Number((Math.max(calW, calH) / matchedRef.longCm).toFixed(2));
        calibrationDetected = { label: matchedRef.label, pixelsPerCm: pxPerCm };
      }
    }
  }

  return {
    cardboardToneDetected,
    cardboardFgRatio,
    nonKraftColorRatio,
    boxShapeDetected,
    hasForegroundBounds,
    edgeRatio,
    foregroundOccupancy,
    darkCavityRatio,
    structureState,
    shapeAspectRatio,
    foregroundPx,
    calibrationDetected,
    aspectHint,
    imageQualityOk,
    qualityIssue,
  };
}

const CARTON_ONLY_OCR_RE =
  /\b(?:inside|outside|single[\s-]?wall|double[\s-]?wall|heavy[\s-]?duty|32\s*ect|42\s*ect|44\s*ect|48\s*ect|corrugated|shipping\s+carton|cardboard\s+box|returnable\s+carton)\b/i;

/**
 * Validates whether an uploaded image represents a product (not a cardboard box or unclear/unrelated image).
 */
export function classifyProductImageContent(
  cues: Pick<
    VisualCueSummary,
    | 'imageQualityOk'
    | 'qualityIssue'
    | 'cardboardFgRatio'
    | 'nonKraftColorRatio'
    | 'boxShapeDetected'
    | 'hasForegroundBounds'
    | 'edgeRatio'
    | 'foregroundOccupancy'
  >,
  ocrRawText = ''
): ImageContentValidation {
  if (!cues.imageQualityOk) {
    return {
      valid: false,
      reason: 'unclear',
      message:
        cues.qualityIssue ??
        'This photo is too unclear or low contrast. Upload a sharp, well-lit product photo.',
    };
  }

  const hasProductKeyword = PRODUCT_CATEGORY_RULES.some((r) => r.keywords.test(ocrRawText));
  if (CARTON_ONLY_OCR_RE.test(ocrRawText) && !hasProductKeyword) {
    return {
      valid: false,
      reason: 'wrong-type-box',
      message:
        'This image shows cardboard box or shipping carton text. Upload box photos in "Upload Cardboard Box Photo".',
    };
  }

  if (cues.cardboardFgRatio >= 0.5 && cues.nonKraftColorRatio < 0.14 && cues.boxShapeDetected) {
    return {
      valid: false,
      reason: 'wrong-type-box',
      message:
        'This appears to be a cardboard shipping box, not a product. Upload a product photo (e.g., phone, shoe, or bottle) here.',
    };
  }

  if (!cues.hasForegroundBounds || cues.edgeRatio < 0.012 || cues.foregroundOccupancy < 0.04) {
    return {
      valid: false,
      reason: 'unrelated',
      message:
        'No distinct product could be identified in this photo. Upload a clearer photo of the item to be shipped.',
    };
  }

  if (cues.cardboardFgRatio >= 0.36 && cues.nonKraftColorRatio < 0.12 && !hasProductKeyword) {
    return {
      valid: false,
      reason: 'uncertain',
      message:
        'Uncertain image content—looks similar to cardboard packaging. Upload a clearer photo showing your product.',
    };
  }

  return { valid: true, reason: 'valid', message: null };
}

/**
 * Validates whether an uploaded image represents a cardboard shipping box (not a product or unclear/unrelated image).
 */
export function classifyBoxImageContent(
  cues: Pick<
    VisualCueSummary,
    | 'imageQualityOk'
    | 'qualityIssue'
    | 'cardboardToneDetected'
    | 'cardboardFgRatio'
    | 'nonKraftColorRatio'
    | 'boxShapeDetected'
    | 'hasForegroundBounds'
    | 'edgeRatio'
    | 'foregroundOccupancy'
  >,
  ocrRawText = ''
): ImageContentValidation {
  if (!cues.imageQualityOk) {
    return {
      valid: false,
      reason: 'unclear',
      message:
        cues.qualityIssue ??
        'This photo is too unclear or low contrast. Upload a sharp, well-lit cardboard box photo.',
    };
  }

  const parsed = parsePrintedBoxText(ocrRawText);
  const hasExplicitBoxOcr =
    CARTON_ONLY_OCR_RE.test(ocrRawText) ||
    (parsed.length !== null && parsed.width !== null) ||
    parsed.materialHint !== null;
  const hasProductKeyword = PRODUCT_CATEGORY_RULES.some((r) => r.keywords.test(ocrRawText));

  if (hasProductKeyword && !hasExplicitBoxOcr && cues.cardboardFgRatio < 0.3) {
    return {
      valid: false,
      reason: 'wrong-type-product',
      message:
        'This image shows product cues rather than a cardboard shipping box. Upload products in "Upload Product Photo".',
    };
  }

  if (!cues.cardboardToneDetected && cues.cardboardFgRatio < 0.14 && !hasExplicitBoxOcr) {
    if (cues.nonKraftColorRatio >= 0.16 || cues.hasForegroundBounds) {
      return {
        valid: false,
        reason: 'wrong-type-product',
        message:
          'No cardboard shipping box detected. Upload a cardboard box photo here (phones, shoes, or bottles belong in "Upload Product Photo").',
      };
    }
    return {
      valid: false,
      reason: 'unrelated',
      message:
        'No cardboard shipping box detected in this image. Upload a clear cardboard box photo.',
    };
  }

  if (
    !cues.boxShapeDetected ||
    (cues.cardboardFgRatio < 0.24 && cues.nonKraftColorRatio > 0.3 && !hasExplicitBoxOcr)
  ) {
    return {
      valid: false,
      reason: 'uncertain',
      message:
        'Uncertain cardboard box structure. Upload a clearer photo showing the box walls or open interior.',
    };
  }

  return { valid: true, reason: 'valid', message: null };
}

function encodeCompressedPhoto(canvas: HTMLCanvasElement): string {
  const attempts: Array<{ mime: string; quality: number }> = [
    { mime: 'image/webp', quality: 0.78 },
    { mime: 'image/jpeg', quality: 0.78 },
    { mime: 'image/jpeg', quality: 0.6 },
    { mime: 'image/jpeg', quality: 0.42 },
  ];

  for (const { mime, quality } of attempts) {
    try {
      const candidate = canvas.toDataURL(mime, quality);
      const safe = sanitizePhotoDataUrl(candidate);
      if (safe) return safe;
    } catch {
      // Try next encoder
    }
  }

  // Last resort downscale if image is extraordinarily detailed
  const smallCanvas = document.createElement('canvas');
  smallCanvas.width = Math.max(160, Math.floor(canvas.width * 0.6));
  smallCanvas.height = Math.max(120, Math.floor(canvas.height * 0.6));
  const smallCtx = smallCanvas.getContext('2d');
  if (smallCtx) {
    smallCtx.drawImage(canvas, 0, 0, smallCanvas.width, smallCanvas.height);
    const fallback = sanitizePhotoDataUrl(smallCanvas.toDataURL('image/jpeg', 0.55));
    if (fallback) return fallback;
  }

  throw new Error('Could not compress image to a safe browser storage size.');
}

async function decodeImageFile(file: File): Promise<HTMLImageElement> {
  const objectUrl = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('This image could not be decoded. Try another photo.'));
      img.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Builds an honest analysis summary and caution note from visual & printed cues.
 */
export function buildAnalysisMessages(
  parsed: ParsedBoxStamp,
  cardboardToneDetected: boolean,
  boxShapeDetected: boolean,
  ocrSupported: boolean
): { status: PhotoAnalysisStatus; summaryMessage: string; cautionMessage: string } {
  const allDimsFound =
    parsed.length !== null && parsed.width !== null && parsed.height !== null;

  if (allDimsFound && parsed.unit !== null) {
    return {
      status: 'printed-complete',
      summaryMessage: `Printed dimensions found (${parsed.length} × ${parsed.width} × ${parsed.height} ${parsed.unit}). Please confirm they match your box.`,
      cautionMessage:
        'Always double-check printed stamps against your actual inside or outside box measurements before saving.',
    };
  }

  if (parsed.length !== null || parsed.width !== null || parsed.height !== null) {
    return {
      status: 'printed-partial',
      summaryMessage:
        'Partial measurements were read from the box stamp. Please fill in the missing fields below.',
      cautionMessage:
        'Missing dimensions cannot be measured reliably from an uncalibrated photo—please enter them manually.',
    };
  }

  const visualPrefix = cardboardToneDetected
    ? 'Cardboard box photo ready.'
    : boxShapeDetected
      ? 'Box shape detected in photo.'
      : 'Photo uploaded and ready.';

  return {
    status: 'needs-confirmation',
    summaryMessage: ocrSupported
      ? `${visualPrefix} No printed dimensions were detected on the box.`
      : `${visualPrefix} Enter the box dimensions below to save it.`,
    cautionMessage:
      'Regular photos cannot measure physical box size accurately without a scale reference. Please confirm the dimensions manually (or enter printed label text).',
  };
}

export interface Calibrated2DResult {
  visibleLengthCm: number;
  visibleHeightCm: number;
  pixelsPerCm: number;
}

/**
 * Computes real-world 2D dimensions in cm from segmented foreground pixel bounds and a calibration scale.
 */
export function calibrate2DFromReference(
  knownValueCm: number,
  fgWidthPx: number,
  fgHeightPx: number,
  knownAxis: 'width' | 'height'
): Calibrated2DResult | null {
  if (
    !Number.isFinite(knownValueCm) ||
    knownValueCm <= 0 ||
    !Number.isFinite(fgWidthPx) ||
    !Number.isFinite(fgHeightPx) ||
    fgWidthPx <= 0 ||
    fgHeightPx <= 0
  ) {
    return null;
  }
  const refPx = knownAxis === 'width' ? fgWidthPx : fgHeightPx;
  const pxPerCm = refPx / knownValueCm;
  if (!Number.isFinite(pxPerCm) || pxPerCm <= 0) return null;
  return {
    visibleLengthCm: Number((fgWidthPx / pxPerCm).toFixed(1)),
    visibleHeightCm: Number((fgHeightPx / pxPerCm).toFixed(1)),
    pixelsPerCm: Number(pxPerCm.toFixed(2)),
  };
}

export function measureCalibratedDualView(
  frontFgPx: { width: number; height: number },
  frontPixelsPerCm: number,
  sideFgPx: { width: number; height: number },
  sidePixelsPerCm?: number | null
): {
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  pixelsPerCm: number;
} | null {
  if (
    frontFgPx.width <= 0 ||
    frontFgPx.height <= 0 ||
    sideFgPx.width <= 0 ||
    sideFgPx.height <= 0 ||
    !Number.isFinite(frontPixelsPerCm) ||
    frontPixelsPerCm <= 0
  ) {
    return null;
  }

  const visWidthCm = frontFgPx.width / frontPixelsPerCm;
  const visHeightCm = frontFgPx.height / frontPixelsPerCm;
  const effectiveSidePxPerCm =
    sidePixelsPerCm && Number.isFinite(sidePixelsPerCm) && sidePixelsPerCm > 0
      ? sidePixelsPerCm
      : sideFgPx.height / visHeightCm;
  if (!Number.isFinite(effectiveSidePxPerCm) || effectiveSidePxPerCm <= 0) {
    return null;
  }

  const depthCm = sideFgPx.width / effectiveSidePxPerCm;
  const sorted = [visWidthCm, visHeightCm, depthCm]
    .map((v) => Number(v.toFixed(1)))
    .sort((a, b) => b - a);
  if (sorted.some((v) => !Number.isFinite(v) || v <= 0)) return null;

  return {
    lengthCm: sorted[0],
    widthCm: sorted[1],
    heightCm: sorted[2],
    pixelsPerCm: Number(frontPixelsPerCm.toFixed(2)),
  };
}

/**
 * Analyses a secondary orthogonal (side/top) photo to recover calibrated 3rd-axis depth.
 */
export async function analyzeSideDepthPhoto(
  sideFile: File,
  frontFgPx: { width: number; height: number },
  frontPixelsPerCm: number
): Promise<{
  depthCm: number;
  dimensionsCm: { lengthCm: number; widthCm: number; heightCm: number };
  previewDataUrl: string;
  pixelsPerCm: number;
}> {
  const validation = validatePhotoFile(sideFile);
  if (!validation.valid) {
    throw new Error(validation.error ?? 'Invalid side view photo.');
  }
  const headerBuf = await sideFile.slice(0, 16).arrayBuffer();
  if (!hasValidImageMagicBytes(new Uint8Array(headerBuf))) {
    throw new Error('The side photo does not look like a valid JPG, PNG, or WebP image.');
  }
  const img = await decodeImageFile(sideFile);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (srcW < 10 || srcH < 10) {
    throw new Error('Side photo resolution is too small.');
  }
  const maxEdge = 640;
  const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas image processing unavailable.');
  ctx.drawImage(img, 0, 0, targetW, targetH);

  const cues = analyzeCanvasVisualCues(ctx, targetW, targetH);
  if (!cues.imageQualityOk || !cues.foregroundPx) {
    throw new Error(cues.qualityIssue ?? 'Could not isolate object boundaries in the side view.');
  }

  const dual = measureCalibratedDualView(
    frontFgPx,
    frontPixelsPerCm,
    cues.foregroundPx,
    cues.calibrationDetected?.pixelsPerCm ?? null
  );
  if (!dual) {
    throw new Error('Could not compute 3rd-axis depth from the side view.');
  }

  const sidePxCm = cues.calibrationDetected?.pixelsPerCm ?? (cues.foregroundPx.height / (frontFgPx.height / frontPixelsPerCm));
  const depthCm = Number((cues.foregroundPx.width / sidePxCm).toFixed(1));
  return {
    depthCm,
    dimensionsCm: { lengthCm: dual.lengthCm, widthCm: dual.widthCm, heightCm: dual.heightCm },
    previewDataUrl: encodeCompressedPhoto(canvas),
    pixelsPerCm: Number(sidePxCm.toFixed(2)),
  };
}

/**
 * Estimates internal box dimensions (never confusing external box measurements with usable internal space)
 * strictly from verified OCR stamps or calibrated physical measurements. Never fabricates dimensions from
 * uncalibrated pixel proportions.
 */
export function estimateBoxDimensionsFromAnalysis(
  cues: Pick<
    VisualCueSummary,
    | 'imageQualityOk'
    | 'cardboardToneDetected'
    | 'boxShapeDetected'
    | 'structureState'
    | 'shapeAspectRatio'
    | 'foregroundPx'
    | 'calibrationDetected'
    | 'darkCavityRatio'
  >,
  parsed: ParsedBoxStamp,
  options: { sideDepthCm?: number | null; knownPixelsPerCm?: number | null; sourceLabel?: string } = {}
): {
  measurementMethod: BoxMeasurementMethod;
  dimensionStatus: DimensionSourceStatus;
  estimatedInternalDims: BoxPhotoAnalysisResult['estimatedInternalDims'];
  calibratedPartialAxes: BoxPhotoAnalysisResult['calibratedPartialAxes'];
} {
  const wallMm = getWallThicknessMm(parsed.materialHint);
  const wallDeductionMm = wallMm * 2;
  const activePxCm =
    options.knownPixelsPerCm && options.knownPixelsPerCm > 0
      ? options.knownPixelsPerCm
      : cues.calibrationDetected?.pixelsPerCm ?? null;
  const activeSourceLabel =
    options.sourceLabel ?? cues.calibrationDetected?.label ?? 'Reference Calibration';

  // 1. Complete printed dimensions found via OCR
  if (parsed.length !== null && parsed.width !== null && parsed.height !== null) {
    const unit = parsed.unit ?? 'cm';
    if (parsed.dimensionBasisHint === 'external') {
      const intL = Math.max(1, Number(fromMm(toMm(parsed.length, unit) - wallDeductionMm, unit).toFixed(1)));
      const intW = Math.max(1, Number(fromMm(toMm(parsed.width, unit) - wallDeductionMm, unit).toFixed(1)));
      const intH = Math.max(1, Number(fromMm(toMm(parsed.height, unit) - wallDeductionMm, unit).toFixed(1)));
      return {
        measurementMethod: 'printed-external-converted',
        dimensionStatus: 'estimated',
        estimatedInternalDims: {
          length: intL,
          width: intW,
          height: intH,
          unit,
          wallDeductionMm,
        },
        calibratedPartialAxes: null,
      };
    }

    return {
      measurementMethod: 'printed-internal',
      dimensionStatus: 'verified',
      estimatedInternalDims: {
        length: parsed.length,
        width: parsed.width,
        height: parsed.height,
        unit,
        wallDeductionMm: 0,
      },
      calibratedPartialAxes: null,
    };
  }

  // 2. Calibrated reference (detected card/sheet or user calibration) -> real 2D + optional side depth -> internal
  if (cues.imageQualityOk && activePxCm && cues.foregroundPx) {
    const extSpanA = cues.foregroundPx.width / activePxCm;
    const extSpanB = cues.foregroundPx.height / activePxCm;
    const wallCm = wallDeductionMm / 10;
    const intA = Number(Math.max(1, extSpanA - wallCm).toFixed(1));
    const intB = Number(Math.max(1, extSpanB - wallCm).toFixed(1));

    if (options.sideDepthCm && Number.isFinite(options.sideDepthCm) && options.sideDepthCm > 0) {
      const intDepth = Number(Math.max(1, options.sideDepthCm - wallCm).toFixed(1));
      const sorted = [intA, intB, intDepth].sort((a, b) => b - a);
      return {
        measurementMethod: 'calibrated-dual-view',
        dimensionStatus: 'verified',
        estimatedInternalDims: {
          length: sorted[0],
          width: sorted[1],
          height: sorted[2],
          unit: 'cm',
          wallDeductionMm,
        },
        calibratedPartialAxes: {
          lengthCm: sorted[0],
          heightCm: sorted[2],
          depthCm: sorted[1],
          pixelsPerCm: Number(activePxCm.toFixed(2)),
          wallDeductionMm,
          sourceLabel: activeSourceLabel,
        },
      };
    }

    // Single calibrated view: ONLY report the 2 visible calibrated axes; never invent depth!
    return {
      measurementMethod: 'calibrated-single-view',
      dimensionStatus: 'estimated',
      estimatedInternalDims: null,
      calibratedPartialAxes: {
        lengthCm: Math.max(intA, intB),
        heightCm: Math.min(intA, intB),
        depthCm: null,
        pixelsPerCm: Number(activePxCm.toFixed(2)),
        wallDeductionMm,
        sourceLabel: activeSourceLabel,
      },
    };
  }

  // 3. Uncalibrated ordinary photo with no OCR stamp and no reference marker -> insufficient data
  return {
    measurementMethod: 'insufficient-data',
    dimensionStatus: 'insufficient-data',
    estimatedInternalDims: null,
    calibratedPartialAxes: null,
  };
}

/**
 * Validates, resizes, stores safely in memory/IndexedDB format, and runs client-side
 * visual + optional on-device TextDetector OCR analysis on an uploaded box photo.
 */
export async function analyzeBoxPhoto(file: File): Promise<BoxPhotoAnalysisResult> {
  const validation = validatePhotoFile(file);
  if (!validation.valid) {
    throw new Error(validation.error ?? 'Invalid photo file.');
  }

  // Read magic header bytes before decoding
  const headerSlice = file.slice(0, 16);
  const headerBuf = await headerSlice.arrayBuffer();
  if (!hasValidImageMagicBytes(new Uint8Array(headerBuf))) {
    throw new Error('The file does not look like a valid JPG, PNG, or WebP image.');
  }

  const img = await decodeImageFile(file);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (srcW < 10 || srcH < 10) {
    throw new Error('Photo resolution is too small to use.');
  }

  const maxEdge = 800;
  const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Canvas image processing is unavailable in this browser.');
  }

  ctx.drawImage(img, 0, 0, targetW, targetH);

  const previewDataUrl = encodeCompressedPhoto(canvas);
  const cues = analyzeCanvasVisualCues(ctx, targetW, targetH);

  // Attempt on-device OCR via Chrome/Edge TextDetector when available (100% local)
  let ocrRawText = '';
  const TextDetectorCtor = getTextDetectorConstructor();
  const ocrSupported = TextDetectorCtor !== null;

  if (TextDetectorCtor) {
    try {
      const detector = new TextDetectorCtor();
      const blocks = await detector.detect(canvas);
      ocrRawText = blocks
        .map((b) => sanitizeText(b.rawValue ?? '', 120))
        .filter(Boolean)
        .join(' ');
    } catch {
      ocrRawText = '';
    }
  }

  const imageValidation = classifyBoxImageContent(cues, ocrRawText);

  if (!imageValidation.valid) {
    return {
      status: 'needs-confirmation',
      dimensionStatus: 'insufficient-data',
      measurementMethod: 'insufficient-data',
      structureState: cues.structureState,
      shapeAspectRatio: cues.shapeAspectRatio,
      foregroundPx: null,
      calibrationDetected: null,
      estimatedInternalDims: null,
      calibratedPartialAxes: null,
      imageQualityOk: cues.imageQualityOk,
      qualityIssue: cues.qualityIssue ?? null,
      imageValidation,
      previewDataUrl,
      imageWidthPx: targetW,
      imageHeightPx: targetH,
      compressedBytes: previewDataUrl.length,
      boxShapeDetected: cues.boxShapeDetected,
      cardboardToneDetected: cues.cardboardToneDetected,
      aspectHint: cues.aspectHint,
      ocrSupported,
      ocrRawText,
      parsed: {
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
      summaryMessage: imageValidation.message ?? 'Invalid cardboard box photo.',
      cautionMessage:
        'Only valid cardboard box photos can populate box dimensions. Remove or replace this image.',
    };
  }

  const parsed = parsePrintedBoxText(ocrRawText);
  const boxEstimate = estimateBoxDimensionsFromAnalysis(cues, parsed);
  const baseMsgs = buildAnalysisMessages(
    parsed,
    cues.cardboardToneDetected,
    cues.boxShapeDetected,
    ocrSupported
  );

  let summaryMessage = cues.qualityIssue ?? baseMsgs.summaryMessage;
  let cautionMessage = baseMsgs.cautionMessage;
  if (boxEstimate.measurementMethod === 'printed-external-converted' && boxEstimate.estimatedInternalDims) {
    const idims = boxEstimate.estimatedInternalDims;
    summaryMessage = `Printed outside size converted to estimated internal space (${idims.length} × ${idims.width} × ${idims.height} ${idims.unit}, −${idims.wallDeductionMm} mm wall thickness).`;
    cautionMessage =
      'Estimated internal size using standard corrugated wall thickness—confirm actual wall thickness & inside clearance.';
  } else if (boxEstimate.measurementMethod === 'calibrated-single-view' && boxEstimate.calibratedPartialAxes) {
    const cp = boxEstimate.calibratedPartialAxes;
    summaryMessage = `Calibrated (${cp.sourceLabel}, ${cp.pixelsPerCm} px/cm): measured inside axes ${cp.lengthCm} × ${cp.heightCm} cm (−${cp.wallDeductionMm} mm walls); depth missing.`;
    cautionMessage =
      'One photo cannot reveal 3D depth. Upload a Side/Top View photo with the same reference card or enter inside depth manually.';
  } else if (boxEstimate.dimensionStatus === 'insufficient-data') {
    summaryMessage =
      'Insufficient data: box detected, but no scale reference or printed dimensions found.';
    cautionMessage =
      'Real centimetres cannot be measured from an uncalibrated single photo. Include an ID card/A4 sheet beside the box + side view, extract printed label text, or measure inside dimensions manually.';
  }

  return {
    status: baseMsgs.status,
    dimensionStatus: boxEstimate.dimensionStatus,
    measurementMethod: boxEstimate.measurementMethod,
    structureState: cues.structureState,
    shapeAspectRatio: cues.shapeAspectRatio,
    foregroundPx: cues.foregroundPx,
    calibrationDetected: cues.calibrationDetected,
    estimatedInternalDims: boxEstimate.estimatedInternalDims,
    calibratedPartialAxes: boxEstimate.calibratedPartialAxes,
    imageQualityOk: cues.imageQualityOk,
    qualityIssue: cues.qualityIssue ?? null,
    imageValidation,
    previewDataUrl,
    imageWidthPx: targetW,
    imageHeightPx: targetH,
    compressedBytes: previewDataUrl.length,
    boxShapeDetected: cues.boxShapeDetected,
    cardboardToneDetected: cues.cardboardToneDetected,
    aspectHint: cues.aspectHint,
    ocrSupported,
    ocrRawText,
    parsed,
    summaryMessage,
    cautionMessage,
  };
}

interface CategoryRule {
  id: ProductCategoryId;
  label: string;
  keywords: RegExp;
  fragile: boolean;
  keepUpright: boolean;
}

const PRODUCT_CATEGORY_RULES: CategoryRule[] = [
  {
    id: 'glassware-ceramics',
    label: 'Glassware & Ceramics',
    keywords: /\b(?:mug|ceramic|glass|jar|vase|decanter|plate|bowl|porcelain|fragile|candle)\b/i,
    fragile: true,
    keepUpright: true,
  },
  {
    id: 'drinkware',
    label: 'Bottle / Drinkware',
    keywords: /\b(?:bottle|flask|thermos|tumbler|hydro|insulated|water[\s_-]*bottle|beverage|wine)\b/i,
    fragile: true,
    keepUpright: false,
  },
  {
    id: 'electronics',
    label: 'Electronics / Device',
    keywords: /\b(?:phone|smartphone|iphone|android|laptop|tablet|keyboard|mouse|camera|monitor|headphone|speaker|charger|gadget|device|router)\b/i,
    fragile: true,
    keepUpright: false,
  },
  {
    id: 'footwear',
    label: 'Footwear',
    keywords: /\b(?:shoe|shoes|sneaker|sneakers|boot|boots|trainer|trainers|sandal|heel|loafers)\b/i,
    fragile: false,
    keepUpright: false,
  },
  {
    id: 'cosmetics',
    label: 'Cosmetics & Skincare',
    keywords: /\b(?:serum|lotion|perfume|cosmetic|skincare|cream|shampoo|dropper|oil)\b/i,
    fragile: true,
    keepUpright: true,
  },
  {
    id: 'apparel',
    label: 'Apparel & Textiles',
    keywords: /\b(?:shirt|tshirt|t-shirt|hoodie|jacket|sweater|jeans|dress|apparel|clothing|towel|fabric)\b/i,
    fragile: false,
    keepUpright: false,
  },
  {
    id: 'books-media',
    label: 'Books & Print Media',
    keywords: /\b(?:book|books|notebook|journal|planner|magazine|vinyl|album|manual)\b/i,
    fragile: false,
    keepUpright: false,
  },
];

function cleanFilenameToName(fileName: string): string {
  const base = fileName.replace(/\.[a-z0-9]{1,6}$/i, '');
  const spaced = sanitizeText(base.replace(/[_-]+/g, ' '), 80)
    .replace(/\b(?:img|dsc|pxl|photo|image|screenshot|wa)\b/gi, '')
    .replace(/\b\d{4,}\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!spaced || spaced.length < 2) return '';
  return spaced.replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}

/**
 * Computes the orthogonal 2D visible dimension from a user-provided single physical reference
 * and the detected foreground silhouette aspect ratio (widthPx / heightPx).
 * Never fabricates the hidden 3rd depth axis.
 */
export function estimateOrthogonalFromReference(
  knownValue: number,
  shapeAspectRatio: number,
  knownAxis: 'width' | 'height'
): number | null {
  if (
    !Number.isFinite(knownValue) ||
    knownValue <= 0 ||
    !Number.isFinite(shapeAspectRatio) ||
    shapeAspectRatio <= 0.1 ||
    shapeAspectRatio > 10
  ) {
    return null;
  }
  const computed =
    knownAxis === 'width' ? knownValue / shapeAspectRatio : knownValue * shapeAspectRatio;
  return Number(computed.toFixed(1));
}

interface VerifiedProductModel {
  pattern: RegExp;
  name: string;
  category: ProductCategoryId;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  fragile: boolean;
  keepUpright: boolean;
}

const VERIFIED_PRODUCT_MODELS: VerifiedProductModel[] = [
  {
    pattern: /\biphone\s*16\s*pro\b/i,
    name: 'Apple iPhone 16 Pro',
    category: 'electronics',
    lengthCm: 15.0,
    widthCm: 7.2,
    heightCm: 0.8,
    fragile: true,
    keepUpright: false,
  },
  {
    pattern: /\biphone\s*1[456]\b/i,
    name: 'Apple iPhone (Standard 6.1")',
    category: 'electronics',
    lengthCm: 14.8,
    widthCm: 7.2,
    heightCm: 0.8,
    fragile: true,
    keepUpright: false,
  },
  {
    pattern: /\bhydro\s*flask\s*32\b/i,
    name: 'Hydro Flask 32 oz Bottle',
    category: 'drinkware',
    lengthCm: 24.0,
    widthCm: 9.1,
    heightCm: 9.1,
    fragile: true,
    keepUpright: true,
  },
  {
    pattern: /\bnalgene\s*32\b/i,
    name: 'Nalgene 32 oz Wide Mouth Bottle',
    category: 'drinkware',
    lengthCm: 21.0,
    widthCm: 8.9,
    heightCm: 8.9,
    fragile: true,
    keepUpright: true,
  },
  {
    pattern: /\bnintendo\s*switch\b/i,
    name: 'Nintendo Switch Console',
    category: 'electronics',
    lengthCm: 23.9,
    widthCm: 10.2,
    heightCm: 1.4,
    fragile: true,
    keepUpright: false,
  },
  {
    pattern: /\bmacbook\s*air\s*13\b/i,
    name: 'MacBook Air 13-inch',
    category: 'electronics',
    lengthCm: 30.4,
    widthCm: 21.5,
    heightCm: 1.1,
    fragile: true,
    keepUpright: false,
  },
];

/**
 * Pure deterministic product-suggestion helper from local OCR text, filename tokens,
 * verified model lookup, detected calibration references, visible foreground silhouette, and saved products.
 * Never claims an ordinary uncalibrated 2D photo yields exact real-world measurements.
 */
export function inferProductSuggestions(
  rawText: string,
  fileName: string,
  savedProducts: SavedProduct[],
  aspectHint: string | null = null,
  options: {
    shapeAspectRatio?: number | null;
    foregroundPx?: { width: number; height: number } | null;
    calibrationDetected?: { label: string; pixelsPerCm: number } | null;
    knownPixelsPerCm?: number | null;
    sideDepthCm?: number | null;
    sourceLabel?: string;
    imageQualityOk?: boolean;
    qualityIssue?: string | null;
  } = {}
): Omit<ProductPhotoSuggestion, 'previewDataUrl' | 'ocrRawText' | 'imageValidation'> {
  const imageQualityOk = options.imageQualityOk ?? true;
  const qualityIssue = options.qualityIssue ?? null;
  const shapeAspectRatio = options.shapeAspectRatio ?? null;
  const foregroundPx = options.foregroundPx ?? null;
  const calibrationDetected = options.calibrationDetected ?? null;
  const activePxCm =
    options.knownPixelsPerCm && options.knownPixelsPerCm > 0
      ? options.knownPixelsPerCm
      : calibrationDetected?.pixelsPerCm ?? null;
  const activeSourceLabel =
    options.sourceLabel ?? calibrationDetected?.label ?? 'Reference Calibration';

  const normalizedFileName = fileName.replace(/\.[a-z0-9]{1,6}$/i, '').replace(/[_-]+/g, ' ');
  const combinedText = sanitizeText(`${normalizedFileName} ${rawText}`, 600);
  const cleanedNameFromFile = cleanFilenameToName(fileName);

  // 1. Check exact verified hardware/bottle models when explicitly named in OCR or filename
  const matchedModel =
    VERIFIED_PRODUCT_MODELS.find((m) => m.pattern.test(combinedText)) ?? null;

  // 2. Detect category from filename & optional OCR label text
  let matchedRule: CategoryRule | null = null;
  if (matchedModel) {
    matchedRule = PRODUCT_CATEGORY_RULES.find((r) => r.id === matchedModel.category) ?? null;
  } else {
    for (const rule of PRODUCT_CATEGORY_RULES) {
      if (rule.keywords.test(combinedText)) {
        matchedRule = rule;
        break;
      }
    }
  }

  // 3. Infer visual silhouette category when Canvas CV found valid foreground bounds without keyword match
  let inferredVisualRule: CategoryRule | null = null;
  if (!matchedRule && imageQualityOk && foregroundPx && shapeAspectRatio) {
    if (shapeAspectRatio <= 0.62) {
      inferredVisualRule =
        PRODUCT_CATEGORY_RULES.find((r) => r.id === 'drinkware') ?? null;
    } else if (shapeAspectRatio >= 1.42) {
      inferredVisualRule =
        PRODUCT_CATEGORY_RULES.find((r) => r.id === 'footwear') ?? null;
    }
  }

  // 4. Match against existing saved products using token overlap or name containment
  const queryTokens = combinedText
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !['jpg', 'jpeg', 'png', 'webp', 'demo', 'photo', 'image'].includes(t));

  let bestSavedMatch: SavedProduct | null = null;
  let bestScore = 0;
  for (const saved of savedProducts) {
    const savedLower = saved.name.toLowerCase();
    let score = 0;
    for (const token of queryTokens) {
      if (savedLower.includes(token)) score += 2;
    }
    if (matchedRule && matchedRule.keywords.test(savedLower)) {
      score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestSavedMatch = saved;
    }
  }
  const matchedSavedProduct = bestScore >= 2 ? bestSavedMatch : null;

  // 5. Check if an actual printed packaging label has complete dimensions
  const parsed = parsePrintedBoxText(rawText);
  const hasPrintedDims =
    parsed.length !== null && parsed.width !== null && parsed.height !== null;

  const activeRule = matchedRule ?? inferredVisualRule;
  const category: ProductCategoryId = activeRule?.id ?? 'general';
  const categoryLabel =
    matchedModel?.name ?? activeRule?.label ?? 'Packaged Product';
  const suggestedName =
    matchedSavedProduct?.name ??
    matchedModel?.name ??
    (cleanedNameFromFile || (activeRule ? activeRule.label.split(' / ')[0] : ''));
  const suggestedFragile =
    matchedSavedProduct?.fragile ??
    matchedModel?.fragile ??
    (parsed.fragileHint || activeRule?.fragile || false);
  const suggestedKeepUpright =
    matchedSavedProduct?.keepUpright ??
    matchedModel?.keepUpright ??
    (activeRule?.keepUpright ?? false);

  let dimensionStatus: DimensionSourceStatus = 'insufficient-data';
  let measurementMethod: ProductMeasurementMethod = 'insufficient-data';
  let estimatedDimensions: ProductPhotoSuggestion['estimatedDimensions'] = null;
  let calibratedPartialAxes: ProductPhotoSuggestion['calibratedPartialAxes'] = null;

  if (matchedSavedProduct) {
    dimensionStatus = 'verified';
    measurementMethod = 'saved-library';
    estimatedDimensions = {
      length: matchedSavedProduct.length,
      width: matchedSavedProduct.width,
      height: matchedSavedProduct.height,
      unit: matchedSavedProduct.dimensionUnit,
    };
  } else if (hasPrintedDims && parsed.length && parsed.width && parsed.height) {
    dimensionStatus = 'verified';
    measurementMethod = 'printed-spec';
    estimatedDimensions = {
      length: parsed.length,
      width: parsed.width,
      height: parsed.height,
      unit: parsed.unit ?? 'cm',
    };
  } else if (matchedModel && imageQualityOk) {
    dimensionStatus = 'verified';
    measurementMethod = 'verified-model';
    estimatedDimensions = {
      length: matchedModel.lengthCm,
      width: matchedModel.widthCm,
      height: matchedModel.heightCm,
      unit: 'cm',
    };
  } else if (imageQualityOk && activePxCm && foregroundPx) {
    const visA = Number((foregroundPx.width / activePxCm).toFixed(1));
    const visB = Number((foregroundPx.height / activePxCm).toFixed(1));
    if (options.sideDepthCm && Number.isFinite(options.sideDepthCm) && options.sideDepthCm > 0) {
      const sorted = [visA, visB, Number(options.sideDepthCm.toFixed(1))].sort((a, b) => b - a);
      dimensionStatus = 'verified';
      measurementMethod = 'calibrated-dual-view';
      estimatedDimensions = {
        length: sorted[0],
        width: sorted[1],
        height: sorted[2],
        unit: 'cm',
      };
      calibratedPartialAxes = {
        lengthCm: sorted[0],
        heightCm: sorted[2],
        depthCm: sorted[1],
        pixelsPerCm: Number(activePxCm.toFixed(2)),
        sourceLabel: activeSourceLabel,
      };
    } else {
      // Only 2 visible calibrated axes are known from a single view — never invent hidden depth!
      dimensionStatus = 'estimated';
      measurementMethod = 'calibrated-single-view';
      calibratedPartialAxes = {
        lengthCm: Math.max(visA, visB),
        heightCm: Math.min(visA, visB),
        depthCm: null,
        pixelsPerCm: Number(activePxCm.toFixed(2)),
        sourceLabel: activeSourceLabel,
      };
    }
  }

  const confidenceNote = matchedSavedProduct
    ? `Verified match: "${matchedSavedProduct.name}" (${matchedSavedProduct.length}×${matchedSavedProduct.width}×${matchedSavedProduct.height} ${matchedSavedProduct.dimensionUnit}) — reuse in 1 click without re-entering.`
    : hasPrintedDims
      ? 'Verified printed specification read from packaging label.'
      : matchedModel
        ? `Verified manufacturer specification matched: ${matchedModel.name} (${matchedModel.lengthCm}×${matchedModel.widthCm}×${matchedModel.heightCm} cm).`
        : !imageQualityOk && qualityIssue
          ? qualityIssue
          : measurementMethod === 'calibrated-dual-view' && estimatedDimensions
            ? `Verified 2-view calibrated measurement (${activeSourceLabel}): ${estimatedDimensions.length} × ${estimatedDimensions.width} × ${estimatedDimensions.height} cm.`
            : measurementMethod === 'calibrated-single-view' && calibratedPartialAxes
              ? `Estimated (${activeSourceLabel}, ${calibratedPartialAxes.pixelsPerCm} px/cm): measured 2D axes ${calibratedPartialAxes.lengthCm} × ${calibratedPartialAxes.heightCm} cm; 3rd depth axis missing.`
              : `Insufficient data: ${activeRule ? `detected ${categoryLabel}, but ` : ''}ordinary single photos without a scale reference cannot reveal physical centimetres.`;

  const dimensionsWarning = matchedSavedProduct
    ? 'Loaded verified dimensions from your saved library.'
    : hasPrintedDims
      ? `Printed dimensions (${parsed.length} × ${parsed.width} × ${parsed.height}${parsed.unit ? ` ${parsed.unit}` : ''}) read from label — please confirm before optimizing.`
      : matchedModel
        ? `Manufacturer product specification loaded (${matchedModel.name}) — confirm if shipping inside an outer retail box.`
        : !imageQualityOk && qualityIssue
          ? `${qualityIssue} Exact physical dimensions cannot be measured — enter dimensions manually.`
          : measurementMethod === 'calibrated-dual-view'
            ? 'Calibrated from reference scale across front and side views. Confirm alignment before optimizing.'
            : measurementMethod === 'calibrated-single-view'
              ? 'Only 2 visible axes can be measured from one calibrated photo. Upload a Side/Top View photo (or enter Product Width/Depth manually) — missing dimensions are never guessed.'
              : 'Insufficient data: exact physical dimensions cannot be measured automatically from an uncalibrated single photo — include an ID card / A4 sheet next to the item + upload a Side/Top view, or enter measured centimetres below.';

  return {
    category,
    categoryLabel,
    suggestedName,
    suggestedFragile,
    suggestedKeepUpright,
    dimensionStatus,
    measurementMethod,
    estimatedDimensions,
    calibratedPartialAxes,
    foregroundPx,
    calibrationDetected,
    shapeAspectRatio,
    imageQualityOk,
    qualityIssue,
    confidenceNote,
    dimensionsWarning,
    printedDims: hasPrintedDims || parsed.matchedText ? parsed : null,
    matchedSavedProduct,
    aspectHint,
  };
}

/**
 * Validates, compresses, scans foreground silhouette / calibration sheet / quality / printed labels locally, and
 * populates verified or clearly-labeled estimated product dimensions without inventing fake scale.
 */
export async function analyzeProductPhoto(
  file: File,
  savedProducts: SavedProduct[] = []
): Promise<ProductPhotoSuggestion> {
  const validation = validatePhotoFile(file);
  if (!validation.valid) {
    throw new Error(validation.error ?? 'Invalid photo file.');
  }

  const headerBuf = await file.slice(0, 16).arrayBuffer();
  if (!hasValidImageMagicBytes(new Uint8Array(headerBuf))) {
    throw new Error('The file does not look like a valid JPG, PNG, or WebP image.');
  }

  const img = await decodeImageFile(file);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (srcW < 10 || srcH < 10) {
    throw new Error('Photo resolution is too small to use.');
  }

  const maxEdge = 640;
  const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Canvas image processing is unavailable in this browser.');
  }

  ctx.drawImage(img, 0, 0, targetW, targetH);
  const previewDataUrl = encodeCompressedPhoto(canvas);
  const cues = analyzeCanvasVisualCues(ctx, targetW, targetH);

  let ocrRawText = '';
  const TextDetectorCtor = getTextDetectorConstructor();
  if (TextDetectorCtor) {
    try {
      const detector = new TextDetectorCtor();
      const blocks = await detector.detect(canvas);
      ocrRawText = blocks
        .map((b) => sanitizeText(b.rawValue ?? '', 120))
        .filter(Boolean)
        .join(' ');
    } catch {
      ocrRawText = '';
    }
  }

  const imageValidation = classifyProductImageContent(cues, ocrRawText);
  if (!imageValidation.valid) {
    return {
      category: 'general',
      categoryLabel: 'Rejected Photo',
      suggestedName: '',
      suggestedFragile: false,
      suggestedKeepUpright: false,
      dimensionStatus: 'insufficient-data',
      measurementMethod: 'insufficient-data',
      estimatedDimensions: null,
      calibratedPartialAxes: null,
      foregroundPx: null,
      calibrationDetected: null,
      shapeAspectRatio: null,
      imageQualityOk: cues.imageQualityOk,
      qualityIssue: cues.qualityIssue,
      confidenceNote: imageValidation.message ?? 'Invalid product photo.',
      dimensionsWarning: 'Remove or replace this rejected image before entering dimensions.',
      printedDims: null,
      matchedSavedProduct: null,
      aspectHint: null,
      imageValidation,
      previewDataUrl,
      ocrRawText,
    };
  }

  const suggestions = inferProductSuggestions(ocrRawText, file.name || '', savedProducts, cues.aspectHint, {
    shapeAspectRatio: cues.shapeAspectRatio,
    foregroundPx: cues.foregroundPx,
    calibrationDetected: cues.calibrationDetected,
    imageQualityOk: cues.imageQualityOk,
    qualityIssue: cues.qualityIssue,
  });

  return {
    ...suggestions,
    imageValidation,
    previewDataUrl,
    ocrRawText,
  };
}
