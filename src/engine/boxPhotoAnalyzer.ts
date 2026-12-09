import {
  BoxPhotoAnalysisResult,
  DimensionSourceStatus,
  DimensionUnit,
  ImageContentValidation,
  MaterialType,
  ParsedBoxStamp,
  PhotoAnalysisStatus,
  ProductCategoryId,
  ProductPhotoSuggestion,
  SavedProduct,
} from '../types/packaging';
import { CATEGORY_DIMENSION_ESTIMATES } from '../data/presets';
import { SECURITY_LIMITS, sanitizePhotoDataUrl, sanitizeText } from '../security/sanitize';
import { toMm } from './units';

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
  aspectHint: string | null;
  imageQualityOk: boolean;
  qualityIssue: string | null;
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
      dimensionStatus: 'needs-confirmation',
      structureState: cues.structureState,
      shapeAspectRatio: cues.shapeAspectRatio,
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
  const { status, summaryMessage, cautionMessage } = buildAnalysisMessages(
    parsed,
    cues.cardboardToneDetected,
    cues.boxShapeDetected,
    ocrSupported
  );

  const dimensionStatus: DimensionSourceStatus =
    status === 'printed-complete'
      ? 'verified'
      : status === 'printed-partial'
        ? 'estimated'
        : 'needs-confirmation';

  return {
    status,
    dimensionStatus,
    structureState: cues.structureState,
    shapeAspectRatio: cues.shapeAspectRatio,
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
    summaryMessage: cues.qualityIssue ?? summaryMessage,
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

/**
 * Pure deterministic product-suggestion helper from local OCR text, filename tokens,
 * visible foreground aspect ratio, and existing saved products.
 * Never claims an ordinary uncalibrated 2D photo yields exact real-world measurements.
 */
export function inferProductSuggestions(
  rawText: string,
  fileName: string,
  savedProducts: SavedProduct[],
  aspectHint: string | null = null,
  options: {
    shapeAspectRatio?: number | null;
    imageQualityOk?: boolean;
    qualityIssue?: string | null;
  } = {}
): Omit<ProductPhotoSuggestion, 'previewDataUrl' | 'ocrRawText' | 'imageValidation'> {
  const imageQualityOk = options.imageQualityOk ?? true;
  const qualityIssue = options.qualityIssue ?? null;
  const shapeAspectRatio = options.shapeAspectRatio ?? null;

  const normalizedFileName = fileName.replace(/\.[a-z0-9]{1,6}$/i, '').replace(/[_-]+/g, ' ');
  const combinedText = sanitizeText(`${normalizedFileName} ${rawText}`, 600);
  const cleanedNameFromFile = cleanFilenameToName(fileName);

  // 1. Detect category from filename & optional OCR label text
  let matchedRule: CategoryRule | null = null;
  for (const rule of PRODUCT_CATEGORY_RULES) {
    if (rule.keywords.test(combinedText)) {
      matchedRule = rule;
      break;
    }
  }

  // 2. Match against existing saved products using token overlap or name containment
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

  // 3. Check if an actual printed packaging label has complete dimensions
  const parsed = parsePrintedBoxText(rawText);
  const hasPrintedDims =
    parsed.length !== null && parsed.width !== null && parsed.height !== null;

  const category: ProductCategoryId = matchedRule?.id ?? 'general';
  const categoryLabel = matchedRule?.label ?? 'Packaged Product';
  const suggestedName =
    matchedSavedProduct?.name ??
    (cleanedNameFromFile || (matchedRule ? matchedRule.label.split(' / ')[0] : ''));
  const suggestedFragile =
    matchedSavedProduct?.fragile ??
    (parsed.fragileHint || matchedRule?.fragile || false);
  const suggestedKeepUpright =
    matchedSavedProduct?.keepUpright ?? (matchedRule?.keepUpright ?? false);

  let dimensionStatus: DimensionSourceStatus = 'needs-confirmation';
  let estimatedDimensions: ProductPhotoSuggestion['estimatedDimensions'] = null;

  if (matchedSavedProduct) {
    dimensionStatus = 'verified';
    estimatedDimensions = {
      length: matchedSavedProduct.length,
      width: matchedSavedProduct.width,
      height: matchedSavedProduct.height,
      unit: matchedSavedProduct.dimensionUnit,
    };
  } else if (hasPrintedDims && parsed.length && parsed.width && parsed.height) {
    dimensionStatus = 'verified';
    estimatedDimensions = {
      length: parsed.length,
      width: parsed.width,
      height: parsed.height,
      unit: parsed.unit ?? 'cm',
    };
  } else if (imageQualityOk && matchedRule) {
    const catRef = CATEGORY_DIMENSION_ESTIMATES.find((c) => c.id === matchedRule.id);
    if (catRef) {
      dimensionStatus = 'estimated';
      // Gently align primary/secondary face with observed 2D silhouette aspect ratio when reliable
      let estL = catRef.sampleCm.length;
      let estW = catRef.sampleCm.width;
      const estH = catRef.sampleCm.height;
      if (shapeAspectRatio && shapeAspectRatio > 0.3 && shapeAspectRatio < 3) {
        if (shapeAspectRatio < 0.72) {
          // Tall portrait silhouette (e.g., standing bottle / phone)
          estL = catRef.sampleCm.length;
          estW = Number(Math.max(4, Math.min(estL * 0.85, estL * shapeAspectRatio)).toFixed(1));
        } else if (shapeAspectRatio > 1.35) {
          // Wide landscape silhouette
          estL = catRef.sampleCm.length;
          estW = Number(Math.max(4, Math.min(estL * 0.9, estL / shapeAspectRatio)).toFixed(1));
        }
      }
      estimatedDimensions = {
        length: estL,
        width: estW,
        height: estH,
        unit: 'cm',
      };
    }
  }

  const confidenceNote = matchedSavedProduct
    ? `Verified match: "${matchedSavedProduct.name}" (${matchedSavedProduct.length}×${matchedSavedProduct.width}×${matchedSavedProduct.height} ${matchedSavedProduct.dimensionUnit}) — reuse in 1 click without re-entering.`
    : hasPrintedDims
      ? `Verified printed specification read from packaging label.`
      : !imageQualityOk && qualityIssue
        ? qualityIssue
        : matchedRule
          ? `Estimated ${categoryLabel} range from photo/label cues (${suggestedFragile ? 'fragile handling suggested' : 'standard handling'}).`
          : 'Unrecognized item from a single photo. Enter dimensions below.';

  const dimensionsWarning = matchedSavedProduct
    ? 'Loaded verified dimensions from your saved library.'
    : hasPrintedDims
      ? `Printed dimensions (${parsed.length} × ${parsed.width} × ${parsed.height}${parsed.unit ? ` ${parsed.unit}` : ''}) read from label — please confirm before optimizing.`
      : !imageQualityOk && qualityIssue
        ? `${qualityIssue} Exact physical dimensions cannot be measured — enter dimensions manually.`
        : matchedRule
          ? 'Estimated category dimensions — exact physical dimensions cannot be measured from an ordinary single photo. Review and confirm before optimizing.'
          : 'Exact physical dimensions cannot be measured from an ordinary uncalibrated photo. Enter L × W × H below or provide a clearer label photo.';

  return {
    category,
    categoryLabel,
    suggestedName,
    suggestedFragile,
    suggestedKeepUpright,
    dimensionStatus,
    estimatedDimensions,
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
 * Validates, compresses, scans foreground silhouette / quality / printed labels locally, and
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

  const suggestions = inferProductSuggestions(ocrRawText, file.name || '', savedProducts, cues.aspectHint, {
    shapeAspectRatio: cues.shapeAspectRatio,
    imageQualityOk: cues.imageQualityOk,
    qualityIssue: cues.qualityIssue,
  });

  const imageValidation = classifyProductImageContent(cues, ocrRawText);
  if (!imageValidation.valid) {
    return {
      category: 'general',
      categoryLabel: 'Rejected Photo',
      suggestedName: '',
      suggestedFragile: false,
      suggestedKeepUpright: false,
      dimensionStatus: 'needs-confirmation',
      estimatedDimensions: null,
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

  return {
    ...suggestions,
    imageValidation,
    previewDataUrl,
    ocrRawText,
  };
}
