import {
  BoxMeasurementMethod,
  BoxPhotoAnalysisResult,
  CalibrationReferenceSpec,
  CalibrationReferenceType,
  CaptureViewId,
  CapturedViewAnalysis,
  DimensionSourceStatus,
  DimensionUnit,
  ImageContentValidation,
  MaterialType,
  MeasurementLineage,
  MultiViewReconstructionResult,
  ParsedBoxStamp,
  PhotoAnalysisStatus,
  PipelineProcessingStatus,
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
  'image/pjpeg',
  'image/png',
  'image/x-png',
  'image/webp',
  'image/heic',
  'image/heif',
  'image/heic-sequence',
  'image/heif-sequence',
  'image/avif',
  'image/bmp',
  'image/x-ms-bmp',
  'image/gif',
]);

const ACCEPTED_IMAGE_EXTENSIONS_RE = /\.(jpe?g|png|webp|heic|heif|avif|bmp|gif)$/i;
const HEIC_MIME_OR_EXT_RE = /(?:heic|heif)/i;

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
  const mime = (file.type || '').toLowerCase().trim();
  const hasAcceptedMime = ACCEPTED_IMAGE_MIME_TYPES.has(mime);
  const hasAcceptedExt = Boolean(file.name && ACCEPTED_IMAGE_EXTENSIONS_RE.test(file.name.trim()));
  const isGenericBinaryMime =
    mime === '' || mime === 'application/octet-stream' || mime === 'binary/octet-stream';
  // Allow empty or generic OS binary MIME only when filename extension is an accepted image format;
  // reject unnamed empty-MIME blobs and explicit non-image MIME types (e.g. text/html, image/svg+xml).
  if (!hasAcceptedMime && !(isGenericBinaryMime && hasAcceptedExt)) {
    return {
      valid: false,
      error:
        'This image format is not supported. Please upload a JPG, PNG, WebP, or browser-supported HEIC photo.',
    };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return {
      valid: false,
      error: 'The selected image file is empty. Please choose a valid photo and try again.',
    };
  }
  if (file.size > SECURITY_LIMITS.MAX_PHOTO_UPLOAD_BYTES) {
    return {
      valid: false,
      error:
        'This photo exceeds the 15 MB limit. Save a compressed JPG/PNG copy under 15 MB and upload again.',
    };
  }
  return { valid: true };
}

/**
 * Checks raw file magic bytes for JPEG, PNG, WebP, HEIC/HEIF, AVIF, BMP, or GIF
 * to safely handle extension-less gallery files while rejecting spoofed SVG/HTML/text files.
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
  // BMP: BM
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return true;
  }
  // GIF: GIF87a / GIF89a
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return true;
  }
  // ISO BMFF container (HEIC / HEIF / AVIF): ....ftyp<brand>
  if (
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).toLowerCase();
    if (
      brand === 'heic' ||
      brand === 'heix' ||
      brand === 'hevc' ||
      brand === 'hevx' ||
      brand === 'mif1' ||
      brand === 'msf1' ||
      brand === 'avif' ||
      brand === 'avis'
    ) {
      return true;
    }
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

export interface CalibrationDiagnostic {
  reasonCode:
    | 'not-found'
    | 'blurry-marker'
    | 'too-small'
    | 'partially-occluded'
    | 'perspective-tilt'
    | 'wrong-reference-type'
    | 'clipped-edge'
    | 'low-contrast'
    | 'unsupported-reference';
  message: string;
  candidateRect?: { minX: number; minY: number; maxX: number; maxY: number };
}

export interface ImageSharpnessMetrics {
  maxGrad: number;
  maxAbsLap: number;
  lumSpan: number;
  edgeCount: number;
  strongEdgeCount: number;
  edgeAcuity: number;
  strongEdgeAcuity: number;
  edgeLapVariance: number;
  sharpEdgeRatio: number;
  edgePixelRatio: number;
  peaks: Array<{ x: number; y: number; grad: number }>;
  isSevereBlur: boolean;
  blurReason: string | null;
}

export interface VisualCueSummary {
  cardboardToneDetected: boolean;
  cardboardFgRatio: number;
  nonKraftColorRatio: number;
  boxShapeDetected: boolean;
  hasForegroundBounds: boolean;
  edgeClipped: boolean;
  edgeRatio: number;
  foregroundOccupancy: number;
  darkCavityRatio: number;
  structureState: 'open' | 'closed' | 'unknown';
  shapeAspectRatio: number | null;
  foregroundPx: { width: number; height: number } | null;
  sourceWidth?: number;
  sourceHeight?: number;
  sharpness?: ImageSharpnessMetrics;
  calibrationDetected: {
    label: string;
    pixelsPerCm: number;
    kind?: CalibrationReferenceType;
    skewPct?: number;
    solidity?: number;
    markerClipped?: boolean;
    aspectRatio?: number;
    longSpanPx?: number;
    rect?: { minX: number; minY: number; maxX: number; maxY: number };
  } | null;
  calibrationDiagnostic?: CalibrationDiagnostic | null;
  checkerboardDetected: boolean;
  aspectHint: string | null;
  imageQualityOk: boolean;
  qualityIssue: string | null;
}

export const CALIBRATION_REFERENCE_PRESETS = [
  { id: 'credit-card' as const, label: 'ID / Credit / Debit Card (8.56 × 5.40 cm)', longCm: 8.56, shortCm: 5.4, aspect: 1.586 },
  { id: 'a4-sheet' as const, label: 'A4 Paper (29.7 × 21.0 cm)', longCm: 29.7, shortCm: 21.0, aspect: 1.414 },
] as const;

export const DEFAULT_CALIBRATION_REFERENCES: Record<CalibrationReferenceType, CalibrationReferenceSpec> = {
  'credit-card': { type: 'credit-card', widthCm: 8.56, heightCm: 5.4, label: 'ID / Credit / Debit Card (8.56 × 5.40 cm)' },
  'a4-sheet': { type: 'a4-sheet', widthCm: 29.7, heightCm: 21.0, label: 'A4 Sheet (29.7 × 21.0 cm)' },
  checkerboard: { type: 'checkerboard', widthCm: 2.0, heightCm: 2.0, label: 'Calibration Checkerboard (square cm)' },
  ruler: { type: 'ruler', widthCm: 15.0, heightCm: 3.0, label: 'Physical Ruler / Scale Bar (cm)' },
  custom: { type: 'custom', widthCm: 10.0, heightCm: 5.0, label: 'Custom Reference Marker' },
};

function getWallThicknessMm(materialHint: MaterialType | null): number {
  return MATERIAL_PRESETS_SAFE_DEFAULTS[materialHint ?? 'single-wall'].wall;
}

function isWarmKraftPixel(r: number, g: number, b: number): boolean {
  return (
    r >= 72 &&
    r <= 240 &&
    g >= 50 &&
    g <= 215 &&
    b >= 24 &&
    b <= 185 &&
    r > g + 5 &&
    g >= b + 3 &&
    r - b >= 14
  );
}

interface CheckerboardDetectResult {
  info: {
    squarePx: number;
    squarePy: number;
    skewPct: number;
    markerClipped: boolean;
    rect: { minX: number; minY: number; maxX: number; maxY: number };
  } | null;
  diagnostic: CalibrationDiagnostic | null;
}

/**
 * Adaptive 2D checkerboard pattern detector supporting varied indoor lighting (no rigid fixed lum cutoffs),
 * spatial clustering across adjacent alternating rows, 2D perpendicular square pitch check, and 45-degree diagonal fallback.
 */
function detectCheckerboardMarker(
  data: Uint8ClampedArray,
  w: number,
  h: number
): CheckerboardDetectResult {
  const lumAt = (x: number, y: number): number => {
    const idx = (y * w + x) * 4;
    return (data[idx] + data[idx + 1] + data[idx + 2]) / 3;
  };
  const chromaAt = (x: number, y: number): number => {
    const idx = (y * w + x) * 4;
    return (
      Math.max(data[idx], data[idx + 1], data[idx + 2]) -
      Math.min(data[idx], data[idx + 1], data[idx + 2])
    );
  };

  interface RowRun {
    row: number;
    startX: number;
    endX: number;
    avgPitch: number;
    contrast: number;
  }

  const bestRuns: RowRun[] = [];
  let subthresholdRowCount = 0;
  let tooSmallRowCount = 0;
  const rowStep = Math.max(2, Math.round(h / 240));

  for (let y = 4; y < h - 4; y += rowStep) {
    // Sliding adaptive plateaus along row y
    const segs: Array<{ start: number; len: number; meanL: number; rangeL: number }> = [];
    let segStart = 2;
    let minL = 255;
    let maxL = 0;
    let sumL = 0;
    let cnt = 0;

    for (let x = 2; x < w - 2; x++) {
      const l = lumAt(x, y);
      const c = chromaAt(x, y);
      if (cnt === 0) {
        segStart = x;
        minL = l;
        maxL = l;
        sumL = l;
        cnt = 1;
        continue;
      }
      const curMean = sumL / cnt;
      // Split segment on sharp neutral intensity edge
      if (c > 30 || Math.abs(l - curMean) > 28) {
        if (cnt >= 2) {
          segs.push({
            start: segStart,
            len: cnt,
            meanL: curMean,
            rangeL: maxL - minL,
          });
        }
        if (c > 30) {
          cnt = 0;
        } else {
          segStart = x;
          minL = l;
          maxL = l;
          sumL = l;
          cnt = 1;
        }
      } else {
        if (l < minL) minL = l;
        if (l > maxL) maxL = l;
        sumL += l;
        cnt++;
      }
    }
    if (cnt >= 2) {
      segs.push({ start: segStart, len: cnt, meanL: sumL / cnt, rangeL: maxL - minL });
    }

    // Extract alternating bright <-> dark plateaus in the same checkerboard patch
    let chain: typeof segs = [];
    let rowSubthreshold = false;
    let rowTooSmall = false;
    const flushChain = () => {
      if (chain.length >= 4) {
        const lens = chain.map((s) => s.len);
        const avg = lens.reduce((a, b) => a + b, 0) / lens.length;
        const uniform = lens.every((l) => Math.abs(l - avg) <= Math.max(2, avg * 0.4));
        const contrasts: number[] = [];
        for (let k = 1; k < chain.length; k++) {
          contrasts.push(Math.abs(chain[k].meanL - chain[k - 1].meanL));
        }
        const minContrast = Math.min(...contrasts);
        if (uniform && minContrast >= 20 && minContrast < 36) {
          rowSubthreshold = true;
        }
        if (chain.length >= 4 && uniform && avg < 4 && minContrast >= 36) {
          rowTooSmall = true;
        }
        if (uniform && avg >= 4 && avg <= 96 && minContrast >= 36) {
          bestRuns.push({
            row: y,
            startX: chain[0].start,
            endX: chain[chain.length - 1].start + chain[chain.length - 1].len - 1,
            avgPitch: avg,
            contrast: minContrast,
          });
        }
      }
      chain = [];
    };

    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (s.len < 2 || s.len > 100) {
        flushChain();
        continue;
      }
      if (chain.length === 0) {
        chain.push(s);
        continue;
      }
      const prev = chain[chain.length - 1];
      const gap = s.start - (prev.start + prev.len);
      const stepDiff = Math.abs(s.meanL - prev.meanL);
      const prevDir = chain.length >= 2 ? prev.meanL - chain[chain.length - 2].meanL : 0;
      const curDir = s.meanL - prev.meanL;
      const alternates = prevDir === 0 || prevDir * curDir < 0;
      const refPitch = chain.length >= 2 ? chain[1].len : prev.len;
      const widthMatch =
        Math.max(s.len, refPitch) <= Math.min(s.len, refPitch) * 1.55 + 2;
      if (gap <= 3 && stepDiff >= 20 && alternates && widthMatch) {
        chain.push(s);
      } else {
        flushChain();
        chain.push(s);
      }
    }
    flushChain();
    if (rowSubthreshold) subthresholdRowCount++;
    if (rowTooSmall) tooSmallRowCount++;
  }

  // Group bestRuns into spatially coherent 2D clusters (do not merge disconnected parts of the photo)
  const clusters: RowRun[][] = [];
  for (const run of bestRuns) {
    let placed = false;
    for (const cl of clusters) {
      const last = cl[cl.length - 1];
      const overlap = Math.min(last.endX, run.endX) - Math.max(last.startX, run.startX);
      const minW = Math.min(last.endX - last.startX, run.endX - run.startX);
      if (
        run.row - last.row <= Math.max(10, rowStep * 4) &&
        overlap >= minW * 0.45 &&
        Math.abs(last.avgPitch - run.avgPitch) <= Math.max(3, last.avgPitch * 0.45)
      ) {
        cl.push(run);
        placed = true;
        break;
      }
    }
    if (!placed) clusters.push([run]);
  }

  clusters.sort((a, b) => b.length - a.length);
  const topCluster = clusters[0];

  if (topCluster && topCluster.length >= 4) {
    const pitchX =
      topCluster.map((r) => r.avgPitch).sort((a, b) => a - b)[Math.floor(topCluster.length / 2)];
    const rect = {
      minX: Math.min(...topCluster.map((r) => r.startX)),
      maxX: Math.max(...topCluster.map((r) => r.endX)),
      minY: topCluster[0].row,
      maxY: topCluster[topCluster.length - 1].row,
    };
    const colRuns: number[] = [];
    let altColCount = 0;
    const colStep = Math.max(2, Math.floor((rect.maxX - rect.minX) / 28));
    for (let x = rect.minX + 2; x <= rect.maxX - 2; x += colStep) {
      const yMin = Math.max(1, rect.minY - Math.round(pitchX));
      const yMax = Math.min(h - 2, rect.maxY + Math.round(pitchX));
      const vSegs: Array<{ len: number; meanL: number }> = [];
      let vCnt = 0;
      let vSum = 0;
      for (let y = yMin; y <= yMax; y++) {
        const l = lumAt(x, y);
        const c = chromaAt(x, y);
        if (vCnt === 0) {
          if (c <= 30) {
            vSum = l;
            vCnt = 1;
          }
          continue;
        }
        const m = vSum / vCnt;
        if (c > 30 || Math.abs(l - m) > 28) {
          if (vCnt >= 3) vSegs.push({ len: vCnt, meanL: m });
          vCnt = c <= 30 ? 1 : 0;
          vSum = l;
        } else {
          vSum += l;
          vCnt++;
        }
      }
      if (vCnt >= 3) vSegs.push({ len: vCnt, meanL: vSum / vCnt });
      let colAltCount = 0;
      for (let k = 1; k < vSegs.length - 1; k++) {
        const d1 = vSegs[k].meanL - vSegs[k - 1].meanL;
        const d2 = vSegs[k + 1].meanL - vSegs[k].meanL;
        if (
          d1 * d2 < 0 &&
          Math.abs(d1) >= 34 &&
          Math.abs(d2) >= 34 &&
          vSegs[k].len >= Math.max(4, pitchX * 0.45) &&
          vSegs[k].len <= Math.min(96, pitchX * 2.2)
        ) {
          colRuns.push(vSegs[k].len);
          colAltCount++;
        }
      }
      if (colAltCount >= 2) altColCount++;
    }

    if (altColCount >= 3 && colRuns.length >= 4) {
      const pitchY = colRuns.sort((a, b) => a - b)[Math.floor(colRuns.length / 2)];
      const skewPct = Math.round(
        (Math.abs(pitchX - pitchY) / Math.max(1, pitchX, pitchY)) * 100
      );
      if (Math.abs(pitchX - pitchY) > Math.max(4, Math.max(pitchX, pitchY) * 0.42)) {
        return { info: null, diagnostic: null };
      }
      const markerClipped =
        rect.minX <= 3 || rect.maxX >= w - 4 || rect.minY <= 3 || rect.maxY >= h - 4;
      return {
        info: {
          squarePx: Number(pitchX.toFixed(2)),
          squarePy: Number(pitchY.toFixed(2)),
          skewPct,
          markerClipped,
          rect,
        },
        diagnostic: null,
      };
    }
  }

  // Fallback for diagonally rotated flat checkerboards (~25-60 degrees): scan 45-deg diagonals
  const diagRuns: Array<{ dX: number; dY: number; pitch: number }> = [];
  const stepD = Math.max(6, Math.round(Math.min(w, h) / 48));
  for (let start = 20; start < w + h - 20; start += stepD) {
    let segStart = -1;
    let cnt = 0;
    let sumL = 0;
    const dSegs: Array<{ pos: number; len: number; meanL: number }> = [];
    for (let t = 4; t < Math.min(w, h) - 4; t++) {
      const x = start - t;
      const y = t;
      if (x < 4 || x >= w - 4 || y < 4 || y >= h - 4) continue;
      const l = lumAt(x, y);
      const c = chromaAt(x, y);
      if (cnt === 0) {
        if (c <= 48) {
          segStart = t;
          sumL = l;
          cnt = 1;
        }
        continue;
      }
      const m = sumL / cnt;
      if (c > 48 || Math.abs(l - m) > 28) {
        if (cnt >= 5) dSegs.push({ pos: segStart, len: cnt, meanL: m });
        segStart = t;
        sumL = l;
        cnt = c <= 48 ? 1 : 0;
      } else {
        sumL += l;
        cnt++;
      }
    }
    if (dSegs.length >= 4) {
      for (let k = 0; k <= dSegs.length - 4; k++) {
        const a = dSegs[k];
        const b = dSegs[k + 1];
        const c = dSegs[k + 2];
        const d = dSegs[k + 3];
        const lens = [a.len, b.len, c.len, d.len];
        const avgD = lens.reduce((s, v) => s + v, 0) / 4;
        if (
          Math.abs(a.meanL - b.meanL) >= 38 &&
          Math.abs(b.meanL - c.meanL) >= 38 &&
          Math.abs(c.meanL - d.meanL) >= 38 &&
          (a.meanL - b.meanL) * (b.meanL - c.meanL) < 0 &&
          (b.meanL - c.meanL) * (c.meanL - d.meanL) < 0 &&
          lens.every((l) => Math.abs(l - avgD) <= Math.max(4, avgD * 0.38))
        ) {
          // Along 45-degree diagonal, run length is ~sqrt(2) * square side
          const sideEst = avgD / Math.SQRT2;
          if (sideEst >= 5 && sideEst <= 80) {
            diagRuns.push({ dX: start - b.pos, dY: b.pos, pitch: sideEst });
          }
        }
      }
    }
  }
  if (diagRuns.length >= 3) {
    const medPitch = diagRuns.map((d) => d.pitch).sort((a, b) => a - b)[Math.floor(diagRuns.length / 2)];
    const rect = {
      minX: Math.max(0, Math.min(...diagRuns.map((d) => d.dX)) - Math.round(medPitch * 1.5)),
      maxX: Math.min(w - 1, Math.max(...diagRuns.map((d) => d.dX)) + Math.round(medPitch * 1.5)),
      minY: Math.max(0, Math.min(...diagRuns.map((d) => d.dY)) - Math.round(medPitch * 1.5)),
      maxY: Math.min(h - 1, Math.max(...diagRuns.map((d) => d.dY)) + Math.round(medPitch * 1.5)),
    };
    // Verify 2D grid alternation along BOTH horizontal and vertical axes inside rect
    // (rejects 1D parallel stripes such as shoe laces, louvers, or ribbed textures)
    let horizAltRows = 0;
    let vertAltCols = 0;
    const countAxisAlternations = (getLum: (p: number) => number, from: number, to: number) => {
      let prevMean = getLum(from);
      let curSum = prevMean;
      let curCnt = 1;
      let prevSign = 0;
      let alts = 0;
      let lastSegMean: number | null = null;
      for (let p = from + 1; p <= to; p++) {
        const l = getLum(p);
        const m = curSum / curCnt;
        if (Math.abs(l - m) > 28) {
          if (curCnt >= 3) {
            if (lastSegMean !== null && Math.abs(m - lastSegMean) >= 34) {
              const sgn = m > lastSegMean ? 1 : -1;
              if (prevSign !== 0 && sgn !== prevSign) alts++;
              prevSign = sgn;
            }
            lastSegMean = m;
          }
          curSum = l;
          curCnt = 1;
        } else {
          curSum += l;
          curCnt++;
        }
      }
      if (curCnt >= 3 && lastSegMean !== null) {
        const m = curSum / curCnt;
        if (Math.abs(m - lastSegMean) >= 34) {
          const sgn = m > lastSegMean ? 1 : -1;
          if (prevSign !== 0 && sgn !== prevSign) alts++;
        }
      }
      return alts;
    };
    const yStep = Math.max(2, Math.floor((rect.maxY - rect.minY) / 10));
    for (let y = rect.minY + 2; y <= rect.maxY - 2; y += yStep) {
      if (countAxisAlternations((x) => lumAt(x, y), rect.minX, rect.maxX) >= 2) horizAltRows++;
    }
    const xStep = Math.max(2, Math.floor((rect.maxX - rect.minX) / 10));
    for (let x = rect.minX + 2; x <= rect.maxX - 2; x += xStep) {
      if (countAxisAlternations((y) => lumAt(x, y), rect.minY, rect.maxY) >= 2) vertAltCols++;
    }

    if (horizAltRows >= 2 && vertAltCols >= 2) {
      const markerClipped =
        rect.minX <= 3 || rect.maxX >= w - 4 || rect.minY <= 3 || rect.maxY >= h - 4;
      return {
        info: {
          squarePx: Number(medPitch.toFixed(2)),
          squarePy: Number(medPitch.toFixed(2)),
          skewPct: 0,
          markerClipped,
          rect,
        },
        diagnostic: null,
      };
    }
  }

  if (tooSmallRowCount >= 3) {
    return {
      info: null,
      diagnostic: {
        reasonCode: 'too-small',
        message: 'Checkerboard squares are too small to resolve reliably (< 4 px). Move closer or use a larger checkerboard.',
      },
    };
  }
  if (subthresholdRowCount >= 3) {
    return {
      info: null,
      diagnostic: {
        reasonCode: 'blurry-marker',
        message: 'Checkerboard contrast is too blurry or muted to lock grid corners. Capture a sharper photo in even lighting.',
      },
    };
  }
  return { info: null, diagnostic: null };
}

/**
 * Detects an elongated graduated physical ruler / scale bar (`ratio` 2.8–15:1) beside the item
 * AND verifies periodic graduation tick marks along its longitudinal axis so random sticks/strips are rejected.
 */
function detectRulerCandidate(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  bgR: number,
  bgG: number,
  bgB: number,
  expectedRulerCm = 15.0,
  isExplicitRuler = true
): {
  detected: VisualCueSummary['calibrationDetected'];
  diagnostic: CalibrationDiagnostic | null;
} {
  const gw = Math.min(240, w);
  const gh = Math.min(240, h);
  const stepX = Math.max(1, Math.floor(w / gw));
  const stepY = Math.max(1, Math.floor(h / gh));
  const cols = Math.floor(w / stepX);
  const rows = Math.floor(h / stepY);
  const bgLum = (bgR + bgG + bgB) / 3;

  const baseMask = new Uint8Array(cols * rows);
  for (let gy = 0; gy < rows; gy++) {
    const y = gy * stepY;
    for (let gx = 0; gx < cols; gx++) {
      const x = gx * stepX;
      if (x <= 1 || x >= w - 2 || y <= 1 || y >= h - 2) continue;
      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = (r + g + b) / 3;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const bgDiff = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
      const isWhiteOrYellowScale =
        (bgLum <= 198 && lum >= Math.max(150, bgLum + 22) && chroma <= 85) ||
        (bgLum <= 210 && r >= 185 && g >= 150 && b <= 115 && bgDiff >= 42);
      const isContrastingScale =
        bgLum > 198 &&
        bgDiff >= 42 &&
        (isExplicitRuler || lum >= 120) &&
        !isWarmKraftPixel(r, g, b);
      if (isWhiteOrYellowScale || isContrastingScale) {
        baseMask[gy * cols + gx] = 1;
      }
    }
  }

  // Bridge 1-cell tick gaps so dark graduation strokes do not fragment a solid ruler component
  const mask = new Uint8Array(baseMask);
  for (let gy = 1; gy < rows - 1; gy++) {
    for (let gx = 1; gx < cols - 1; gx++) {
      const o = gy * cols + gx;
      if (baseMask[o]) continue;
      const horizBridge = baseMask[o - 1] && baseMask[o + 1];
      const vertBridge = baseMask[o - cols] && baseMask[o + cols];
      if (horizBridge || vertBridge) {
        mask[o] = 1;
      }
    }
  }

  const visited = new Uint8Array(cols * rows);
  const qx = new Int32Array(cols * rows);
  const qy = new Int32Array(cols * rows);
  let bestResult: VisualCueSummary['calibrationDetected'] = null;
  let bestDiagnostic: CalibrationDiagnostic | null = null;
  let bestScore = -1;

  const sampleLum = (px: number, py: number): number => {
    const cx = Math.max(0, Math.min(w - 1, Math.round(px)));
    const cy = Math.max(0, Math.min(h - 1, Math.round(py)));
    const idx = (cy * w + cx) * 4;
    return (data[idx] + data[idx + 1] + data[idx + 2]) / 3;
  };

  for (let sy = 1; sy < rows - 1; sy++) {
    for (let sx = 1; sx < cols - 1; sx++) {
      const start = sy * cols + sx;
      if (!mask[start] || visited[start]) continue;
      let head = 0;
      let tail = 0;
      qx[tail] = sx;
      qy[tail] = sy;
      tail++;
      visited[start] = 1;

      const pts: Array<[number, number]> = [];
      let minX = w;
      let maxX = 0;
      let minY = h;
      let maxY = 0;

      while (head < tail) {
        const cx = qx[head];
        const cy = qy[head];
        head++;
        const px = cx * stepX;
        const py = cy * stepY;
        pts.push([px, py]);
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;

        const neighbors = [
          [cx + 1, cy],
          [cx - 1, cy],
          [cx, cy + 1],
          [cx, cy - 1],
        ];
        for (const [nx, ny] of neighbors) {
          if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue;
          const nIdx = ny * cols + nx;
          if (mask[nIdx] && !visited[nIdx]) {
            visited[nIdx] = 1;
            qx[tail] = nx;
            qy[tail] = ny;
            tail++;
          }
        }
      }

      if (pts.length < 24) continue;
      const n = pts.length;
      let mx = 0;
      let my = 0;
      for (const [px, py] of pts) {
        mx += px;
        my += py;
      }
      mx /= n;
      my /= n;

      let cxx = 0;
      let cyy = 0;
      let cxy = 0;
      for (const [px, py] of pts) {
        const dx = px - mx;
        const dy = py - my;
        cxx += dx * dx;
        cyy += dy * dy;
        cxy += dx * dy;
      }
      const theta = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      let minU = Infinity;
      let maxU = -Infinity;
      let minV = Infinity;
      let maxV = -Infinity;
      for (const [px, py] of pts) {
        const dx = px - mx;
        const dy = py - my;
        const u = dx * cosT + dy * sinT;
        const v = -dx * sinT + dy * cosT;
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }

      const spanU = maxU - minU + Math.max(1, stepX * 0.5);
      const spanV = maxV - minV + Math.max(1, stepY * 0.5);
      const longAlongU = spanU >= spanV;
      const longPx = Math.max(spanU, spanV);
      const shortPx = Math.min(spanU, spanV);
      const ratio = longPx / Math.max(1, shortPx);
      const areaPx = n * stepX * stepY;
      const solidity = Number(Math.min(1, areaPx / Math.max(1, longPx * shortPx)).toFixed(2));
      const frameFrac = areaPx / Math.max(1, w * h);
      const markerClipped =
        minX <= stepX * 2 || maxX >= w - 1 - stepX * 2 || minY <= stepY * 2 || maxY >= h - 1 - stepY * 2;
      const spansFullEdge =
        (minX <= stepX * 2 && maxX >= w - 1 - stepX * 2) ||
        (minY <= stepY * 2 && maxY >= h - 1 - stepY * 2);

      if (ratio < 2.8 || ratio > 16 || longPx < 75 || shortPx < 10 || frameFrac > 0.42 || spansFullEdge) continue;

      if (markerClipped) {
        if (!bestDiagnostic && solidity >= 0.65) {
          bestDiagnostic = {
            reasonCode: 'clipped-edge',
            message:
              'Ruler touches the frame border and is partially cut off. Keep the entire ruler visible beside the object.',
            candidateRect: { minX, minY, maxX, maxY },
          };
        }
        continue;
      }

      if (solidity < 0.72) {
        if (!bestDiagnostic && solidity >= 0.45) {
          bestDiagnostic = {
            reasonCode: 'partially-occluded',
            message:
              'Ruler appears partially covered or overlapping another object. Keep the full ruler edges unobstructed.',
            candidateRect: { minX, minY, maxX, maxY },
          };
        }
        continue;
      }

      // Scan longitudinal profile along major axis to verify periodic graduation tick marks
      const majorMin = (longAlongU ? minU : minV) + 3;
      const majorMax = (longAlongU ? maxU : maxV) - 3;
      const scanSpan = Math.floor(majorMax - majorMin);
      if (scanSpan < 40) continue;

      const tickSignal: number[] = [];
      const minorHalf = shortPx * 0.5;
      for (let i = 0; i <= scanSpan; i++) {
        const majorVal = majorMin + i;
        let topSum = 0;
        let midSum = 0;
        let botSum = 0;
        let topCnt = 0;
        let midCnt = 0;
        let botCnt = 0;
        for (const frac of [-0.62, -0.45, -0.28, -0.08, 0.08, 0.28, 0.45, 0.62]) {
          const minorVal = frac * minorHalf;
          const u = longAlongU ? majorVal : minorVal;
          const v = longAlongU ? minorVal : majorVal;
          const px = mx + u * cosT - v * sinT;
          const py = my + u * sinT + v * cosT;
          const l = sampleLum(px, py);
          if (frac <= -0.25) {
            topSum += l;
            topCnt++;
          } else if (frac >= 0.25) {
            botSum += l;
            botCnt++;
          } else {
            midSum += l;
            midCnt++;
          }
        }
        const topL = topCnt > 0 ? topSum / topCnt : 128;
        const midL = midCnt > 0 ? midSum / midCnt : 128;
        const botL = botCnt > 0 ? botSum / botCnt : 128;
        // Max tick contrast vs face along either edge
        const dev = Math.max(Math.abs(midL - topL), Math.abs(midL - botL), midL - Math.min(topL, botL));
        tickSignal.push(dev);
      }

      // Extract local graduation peak positions relative to local baseline
      const minPeakDist = Math.max(3, Math.floor(scanSpan / 40));
      const peakIdx: number[] = [];
      for (let i = 2; i < tickSignal.length - 2; i++) {
        const cur = tickSignal[i];
        if (cur < 14) continue;
        if (cur >= tickSignal[i - 1] && cur >= tickSignal[i + 1] && cur > tickSignal[i - 2] * 0.9 && cur > tickSignal[i + 2] * 0.9) {
          if (peakIdx.length === 0 || i - peakIdx[peakIdx.length - 1] >= minPeakDist) {
            peakIdx.push(i);
          } else if (cur > tickSignal[peakIdx[peakIdx.length - 1]]) {
            peakIdx[peakIdx.length - 1] = i;
          }
        }
      }

      if (peakIdx.length < 8) {
        if (!bestDiagnostic) {
          bestDiagnostic = {
            reasonCode: 'unsupported-reference',
            message:
              'Elongated strip detected, but periodic ruler graduation tick marks could not be verified clearly. Ensure cm/mm markings face the camera clearly, or switch to ID / Credit Card, A4 Sheet, or Checkerboard.',
          };
        }
        continue;
      }

      const gaps: number[] = [];
      for (let k = 1; k < peakIdx.length; k++) {
        gaps.push(peakIdx[k] - peakIdx[k - 1]);
      }
      const meanGap = gaps.reduce((a, b) => a + b, 0) / gaps.length;
      const variance = gaps.reduce((a, b) => a + (b - meanGap) * (b - meanGap), 0) / gaps.length;
      const cv = Math.sqrt(variance) / Math.max(1, meanGap);

      // Ignore noisy non-ruler textures (e.g. floor shadows/barcodes) unless ruler mode is explicitly selected
      if (!isExplicitRuler && (peakIdx.length < 12 || cv > 0.16)) {
        continue;
      }

      if (cv > 0.36) {
        if (!bestDiagnostic) {
          bestDiagnostic = {
            reasonCode: 'unsupported-reference',
            message:
              'Markings on the candidate bar are too irregular to verify ruler scale reliably. Keep the ruler crisp, straight, and evenly lit beside the item.',
          };
        }
        continue;
      }

      const half = Math.max(1, Math.floor(gaps.length / 2));
      const leftMean = gaps.slice(0, half).reduce((a, b) => a + b, 0) / half;
      const rightMean = gaps.slice(half).reduce((a, b) => a + b, 0) / Math.max(1, gaps.length - half);
      const sortedGaps = [...gaps].sort((a, b) => a - b);
      const medGap = sortedGaps[Math.floor(sortedGaps.length / 2)];
      const perspectiveDrift = Math.abs(leftMean - rightMean) / Math.max(1, medGap);

      if (perspectiveDrift > 0.28) {
        bestDiagnostic = {
          reasonCode: 'perspective-tilt',
          message:
            'Ruler graduation spacing varies strongly along its length due to perspective tilt. Hold camera flat overhead.',
        };
        continue;
      }

      const score = peakIdx.length * 0.2 + solidity * 2 + (1 - cv);
      if (score > bestScore) {
        bestScore = score;
        const safeCm = expectedRulerCm >= 5 && expectedRulerCm <= 100 ? expectedRulerCm : 15;
        bestResult = {
          label: `Physical Ruler (${safeCm} cm · ${peakIdx.length} ticks verified)`,
          pixelsPerCm: Number((longPx / safeCm).toFixed(2)),
          kind: 'ruler',
          skewPct: Math.round(perspectiveDrift * 100),
          solidity,
          markerClipped: false,
          aspectRatio: Number(ratio.toFixed(2)),
          longSpanPx: Number(longPx.toFixed(1)),
          rect: { minX, minY, maxX, maxY },
        };
      }
    }
  }

  return {
    detected: bestResult,
    diagnostic: bestResult ? null : bestDiagnostic,
  };
}

/**
 * Connected-component rectangular marker detector for CR80 cards, A4 sheets, and Custom markers.
 * Uses oriented PCA bounding boxes (supporting rotation), border-edge sharpness checks, and subject-isolation checks.
 */
function detectRectangularMarkerCandidate(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  bgR: number,
  bgG: number,
  bgB: number,
  expectedRefSpec?: CalibrationReferenceSpec
): {
  detected: VisualCueSummary['calibrationDetected'];
  diagnostic: CalibrationDiagnostic | null;
} {
  const gw = Math.min(220, w);
  const gh = Math.min(220, h);
  const stepX = Math.max(1, Math.floor(w / gw));
  const stepY = Math.max(1, Math.floor(h / gh));
  const cols = Math.floor(w / stepX);
  const rows = Math.floor(h / stepY);
  const bgLum = (bgR + bgG + bgB) / 3;
  const darkOrMidBg = bgLum <= 198;

  const mask = new Uint8Array(cols * rows);
  const lumGrid = new Float32Array(cols * rows);
  for (let gy = 0; gy < rows; gy++) {
    const y = gy * stepY;
    for (let gx = 0; gx < cols; gx++) {
      const x = gx * stepX;
      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = (r + g + b) / 3;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      lumGrid[gy * cols + gx] = lum;
      const kraft = isWarmKraftPixel(r, g, b);
      const isDarkBrownShadow = r >= 25 && r > g + 6 && g >= b + 4 && r - b >= 12 && b <= r * 0.72;
      if (x <= 1 || x >= w - 2 || y <= 1 || y >= h - 2) continue;

      if (darkOrMidBg) {
        // White/cream/light-tinted cards/A4 sheets AND dark/colored non-kraft bank/ID cards on wood/mid surfaces
        const bgDiff = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
        const isLightCard = !kraft && !isDarkBrownShadow && lum >= Math.max(140, bgLum + 14) && chroma <= 58;
        const isDarkOrColoredCard =
          !kraft &&
          !isDarkBrownShadow &&
          bgDiff >= 48 &&
          (chroma >= 32 || (lum <= Math.max(75, bgLum - 45) && chroma <= 44));
        if (isLightCard || isDarkOrColoredCard) {
          mask[gy * cols + gx] = 1;
        }
      } else {
        // White table / light countertop: detect non-kraft bounded card contrasting with table
        const bgDiff = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
        if (!kraft && !isDarkBrownShadow && bgDiff >= 32) {
          mask[gy * cols + gx] = 1;
        }
      }
    }
  }

  const visited = new Uint8Array(cols * rows);
  const candidates: Array<{
    pts: Array<[number, number]>;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    edgeHits: number;
    edgeTotal: number;
    gradSum: number;
    lumSum: number;
  }> = [];

  const qx = new Int32Array(cols * rows);
  const qy = new Int32Array(cols * rows);

  for (let sy = 1; sy < rows - 1; sy++) {
    for (let sx = 1; sx < cols - 1; sx++) {
      const startIdx = sy * cols + sx;
      if (!mask[startIdx] || visited[startIdx]) continue;
      let head = 0;
      let tail = 0;
      qx[tail] = sx;
      qy[tail] = sy;
      tail++;
      visited[startIdx] = 1;

      const pts: Array<[number, number]> = [];
      let minX = w;
      let maxX = 0;
      let minY = h;
      let maxY = 0;
      let edgeHits = 0;
      let edgeTotal = 0;
      let gradSum = 0;
      let lumSum = 0;

      while (head < tail) {
        const cx = qx[head];
        const cy = qy[head];
        head++;
        lumSum += lumGrid[cy * cols + cx];
        const px = cx * stepX;
        const py = cy * stepY;
        pts.push([px, py]);
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;

        let isBoundary = false;
        const neighbors = [
          [cx + 1, cy],
          [cx - 1, cy],
          [cx, cy + 1],
          [cx, cy - 1],
        ];
        for (const [nx, ny] of neighbors) {
          if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue;
          const nIdx = ny * cols + nx;
          if (mask[nIdx]) {
            if (!visited[nIdx]) {
              visited[nIdx] = 1;
              qx[tail] = nx;
              qy[tail] = ny;
              tail++;
            }
          } else {
            isBoundary = true;
          }
        }
        if (isBoundary) {
          const lCur = lumGrid[cy * cols + cx];
          const lOut = Math.max(
            Math.abs(lCur - lumGrid[cy * cols + Math.min(cols - 1, cx + 1)]),
            Math.abs(lCur - lumGrid[cy * cols + Math.max(0, cx - 1)]),
            Math.abs(lCur - lumGrid[Math.min(rows - 1, cy + 1) * cols + cx]),
            Math.abs(lCur - lumGrid[Math.max(0, cy - 1) * cols + cx])
          );
          edgeTotal++;
          gradSum += lOut;
          if (lOut >= 10) edgeHits++;
        }
      }

      if (pts.length >= 18) {
        candidates.push({ pts, minX, maxX, minY, maxY, edgeHits, edgeTotal, gradSum, lumSum });
      }
    }
  }

  if (candidates.length === 0) {
    return {
      detected: null,
      diagnostic: null,
    };
  }

  const targetPresets =
    expectedRefSpec?.type === 'custom' && expectedRefSpec.widthCm > 0 && expectedRefSpec.heightCm > 0
      ? [
          {
            id: 'custom' as const,
            label: `Custom Reference (${expectedRefSpec.widthCm} × ${expectedRefSpec.heightCm} cm)`,
            longCm: Math.max(expectedRefSpec.widthCm, expectedRefSpec.heightCm),
            shortCm: Math.min(expectedRefSpec.widthCm, expectedRefSpec.heightCm),
            aspect:
              Math.max(expectedRefSpec.widthCm, expectedRefSpec.heightCm) /
              Math.max(0.1, Math.min(expectedRefSpec.widthCm, expectedRefSpec.heightCm)),
          },
          ...CALIBRATION_REFERENCE_PRESETS,
        ]
      : CALIBRATION_REFERENCE_PRESETS;

  let bestDiagnostic: CalibrationDiagnostic | null = null;
  let bestScore = -1;
  let bestResult: VisualCueSummary['calibrationDetected'] = null;

  for (const c of candidates) {
    // 2D PCA for rotation-invariant oriented bounding box
    const n = c.pts.length;
    let mx = 0;
    let my = 0;
    for (const [px, py] of c.pts) {
      mx += px;
      my += py;
    }
    mx /= n;
    my /= n;
    let cxx = 0;
    let cyy = 0;
    let cxy = 0;
    for (const [px, py] of c.pts) {
      const dx = px - mx;
      const dy = py - my;
      cxx += dx * dx;
      cyy += dy * dy;
      cxy += dx * dy;
    }
    const theta = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const [px, py] of c.pts) {
      const dx = px - mx;
      const dy = py - my;
      const u = dx * cosT + dy * sinT;
      const v = -dx * sinT + dy * cosT;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const spanU = maxU - minU + Math.max(1, stepX * 0.5);
    const spanV = maxV - minV + Math.max(1, stepY * 0.5);
    const longPx = Math.max(spanU, spanV);
    const shortPx = Math.min(spanU, spanV);
    const areaPx = n * stepX * stepY;
    const rawSolidity = Number(Math.min(1, areaPx / Math.max(1, longPx * shortPx)).toFixed(2));
    // Measure 4-edge perimeter coverage so real printed cards/A4 sheets with interior logos, text, or EMV chips
    // are distinguished cleanly from genuinely notched/occluded reference edges.
    const bandTol = Math.max(2, Math.max(stepX, stepY) * 2.5);
    const binCount = 10;
    const leftBins = new Uint8Array(binCount);
    const rightBins = new Uint8Array(binCount);
    const topBins = new Uint8Array(binCount);
    const bottomBins = new Uint8Array(binCount);
    for (const [px, py] of c.pts) {
      const dx = px - mx;
      const dy = py - my;
      const u = dx * cosT + dy * sinT;
      const v = -dx * sinT + dy * cosT;
      const vBin = Math.min(binCount - 1, Math.max(0, Math.floor(((v - minV) / Math.max(1, spanV)) * binCount)));
      const uBin = Math.min(binCount - 1, Math.max(0, Math.floor(((u - minU) / Math.max(1, spanU)) * binCount)));
      if (u - minU <= bandTol) leftBins[vBin] = 1;
      if (maxU - u <= bandTol) rightBins[vBin] = 1;
      if (v - minV <= bandTol) topBins[uBin] = 1;
      if (maxV - v <= bandTol) bottomBins[uBin] = 1;
    }
    const cov = (arr: Uint8Array) => arr.reduce((a, b) => a + b, 0) / binCount;
    const minEdgeCoverage = Math.min(cov(leftBins), cov(rightBins), cov(topBins), cov(bottomBins));
    const solidity =
      rawSolidity < 0.78 && rawSolidity >= 0.5 && minEdgeCoverage >= 0.75
        ? Math.max(rawSolidity, Number(Math.min(0.92, minEdgeCoverage).toFixed(2)))
        : rawSolidity;
    const frameFrac = areaPx / Math.max(1, w * h);
    const ratio = Number((longPx / Math.max(1, shortPx)).toFixed(3));
    const edgeRatio = c.edgeTotal > 0 ? c.edgeHits / c.edgeTotal : 0;
    const meanBorderGrad = c.edgeTotal > 0 ? c.gradSum / c.edgeTotal : 0;
    const markerClipped =
      c.minX <= stepX * 2 ||
      c.maxX >= w - 1 - stepX * 2 ||
      c.minY <= stepY * 2 ||
      c.maxY >= h - 1 - stepY * 2;

    const meanCandLum = n > 0 ? c.lumSum / n : 0;
    let chromaSum = 0;
    for (const [px, py] of c.pts) {
      const pIdx = (py * w + px) * 4;
      const pr = data[pIdx];
      const pg = data[pIdx + 1];
      const pb = data[pIdx + 2];
      chromaSum += Math.max(pr, pg, pb) - Math.min(pr, pg, pb);
    }
    const meanCandChroma = n > 0 ? chromaSum / n : 0;
    const isLightNeutralCand = meanCandLum >= 140 && meanCandChroma <= 58;

    // On mid/dark backdrops, allow dark/colored cards ONLY as small bounded reference cards (never large colored products)
    if (darkOrMidBg && !isLightNeutralCand && frameFrac > 0.11) {
      continue;
    }

    // Sample immediate outer halo ring around candidate to distinguish desktop cards from labels/open-box cavities
    const sampleOuterRing = () => {
      const padX = Math.max(4, stepX * 2);
      const padY = Math.max(4, stepY * 2);
      const ox0 = Math.max(0, c.minX - padX);
      const ox1 = Math.min(w - 1, c.maxX + padX);
      const oy0 = Math.max(0, c.minY - padY);
      const oy1 = Math.min(h - 1, c.maxY + padY);
      let ringTotal = 0;
      let ringKraft = 0;
      let ringBgMatches = 0;
      const sampleRingPx = (px: number, py: number) => {
        const pIdx = (py * w + px) * 4;
        const rr = data[pIdx];
        const rg = data[pIdx + 1];
        const rb = data[pIdx + 2];
        ringTotal++;
        if (isWarmKraftPixel(rr, rg, rb)) {
          ringKraft++;
        }
        if (Math.abs(rr - bgR) + Math.abs(rg - bgG) + Math.abs(rb - bgB) < 40) {
          ringBgMatches++;
        }
      };
      for (let px = ox0; px <= ox1; px += Math.max(2, stepX * 2)) {
        sampleRingPx(px, oy0);
        sampleRingPx(px, oy1);
      }
      for (let py = oy0; py <= oy1; py += Math.max(2, stepY * 2)) {
        sampleRingPx(ox0, py);
        sampleRingPx(ox1, py);
      }
      return {
        ringKraftRatio: ringTotal > 0 ? ringKraft / ringTotal : 0,
        ringBgRatio: ringTotal > 0 ? ringBgMatches / ringTotal : 0,
      };
    };

    if (frameFrac < 0.005 || longPx < 22 || shortPx < 14) {
      if (
        !bestDiagnostic &&
        !markerClipped &&
        frameFrac >= 0.002 &&
        meanCandLum >= 120 &&
        solidity >= 0.78 &&
        ratio <= 2.4
      ) {
        const ring = sampleOuterRing();
        if (ring.ringKraftRatio < 0.45) {
          bestDiagnostic = {
            reasonCode: 'too-small',
            message: 'Candidate reference marker is too small in the photo. Move the camera closer to the item and card.',
            candidateRect: { minX: c.minX, minY: c.minY, maxX: c.maxX, maxY: c.maxY },
          };
        }
      }
      continue;
    }
    if (frameFrac > 0.42 || ratio > 3.5) continue;

    // Exclude full-frame wall/floor bands spanning edge-to-edge
    const spansFullWidth = c.minX <= stepX * 2 && c.maxX >= w - 1 - stepX * 2;
    const spansFullHeight = c.minY <= stepY * 2 && c.maxY >= h - 1 - stepY * 2;
    if (spansFullWidth || spansFullHeight) continue;

    // Exclude dark rectangular interiors inside open brown cardboard boxes (never treat box cavity as dark card),
    // while keeping genuine dark/blue bank cards placed directly on a wooden desk or table backdrop.
    if (meanCandLum < 110) {
      const ring = sampleOuterRing();
      if (ring.ringKraftRatio >= 0.35 && ring.ringBgRatio < 0.4) {
        continue;
      }
    }

    if (solidity < 0.78) {
      if (
        (!bestDiagnostic || bestDiagnostic.reasonCode === 'perspective-tilt') &&
        !markerClipped &&
        frameFrac <= 0.16 &&
        ratio <= 2.35 &&
        meanCandLum >= 155 &&
        solidity >= 0.45 &&
        edgeRatio >= 0.3 &&
        meanBorderGrad >= 14
      ) {
        bestDiagnostic = {
          reasonCode: 'partially-occluded',
          message: 'Reference marker appears partially covered or overlapping another object. Keep all 4 edges clear and unblocked.',
          candidateRect: { minX: c.minX, minY: c.minY, maxX: c.maxX, maxY: c.maxY },
        };
      }
      continue;
    }

    // Compare against known presets (both expected and cross-reference detection for exact mismatch reporting)
    const matchedPreset = [...targetPresets]
      .map((p) => ({ preset: p, diff: Math.abs(p.aspect - ratio) }))
      .sort((a, b) => a.diff - b.diff)[0];

    if (!matchedPreset || matchedPreset.diff > 0.2) {
      // Only flag an interior, card-bright low-chroma rectangle as a perspective-tilted marker
      // (never dark interior box cavities, colored products, or outer wall/table backdrop regions)
      if (
        !markerClipped &&
        frameFrac <= 0.18 &&
        meanCandLum >= 135 &&
        (!darkOrMidBg || meanCandChroma <= 65) &&
        candidates.length >= 2 &&
        ratio >= 1.78 &&
        ratio <= 3.1 &&
        !bestDiagnostic
      ) {
        bestDiagnostic = {
          reasonCode: 'perspective-tilt',
          message: 'Reference rectangle appears heavily elongated by perspective tilt. Hold camera flat above the measurement plane.',
          candidateRect: { minX: c.minX, minY: c.minY, maxX: c.maxX, maxY: c.maxY },
        };
      }
      continue;
    }

    if (edgeRatio < 0.14 || meanBorderGrad < 7) {
      if (!bestDiagnostic && solidity >= 0.78) {
        bestDiagnostic = {
          reasonCode: 'blurry-marker',
          message: 'Reference card border is too blurry or washed out against the surface. Refocus or place the card on a contrasting backdrop.',
          candidateRect: { minX: c.minX, minY: c.minY, maxX: c.maxX, maxY: c.maxY },
        };
      }
      continue;
    }

    const pxPerCmX = longPx / matchedPreset.preset.longCm;
    const pxPerCmY = shortPx / matchedPreset.preset.shortCm;
    const skewPct = Math.round(
      (Math.abs(pxPerCmX - pxPerCmY) / Math.max(0.01, pxPerCmX, pxPerCmY)) * 100
    );

    const score =
      (1 - matchedPreset.diff) * 2 +
      solidity +
      edgeRatio -
      (markerClipped ? 0.5 : 0);

    if (score > bestScore) {
      bestScore = score;
      bestResult = {
        label: matchedPreset.preset.label,
        pixelsPerCm: Number(((pxPerCmX + pxPerCmY) / 2).toFixed(2)),
        kind: matchedPreset.preset.id,
        skewPct,
        solidity,
        markerClipped,
        aspectRatio: ratio,
        longSpanPx: Number(longPx.toFixed(1)),
        rect: { minX: c.minX, minY: c.minY, maxX: c.maxX, maxY: c.maxY },
      };
    }
  }

  return {
    detected: bestResult,
    diagnostic: bestResult ? null : bestDiagnostic,
  };
}

/**
 * Pure 1-pixel discrete Laplacian & gradient sharpness estimator.
 * Evaluates true 1 px neighbor stencils (never strided edge differences) so crisp high-res photos,
 * natural anti-aliased transitions, and smooth matte surfaces are not falsely rejected as blurry.
 */
export function measureImageSharpness(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  lumSpanHint?: number
): ImageSharpnessMetrics {
  if (w < 6 || h < 6 || data.length < w * h * 4) {
    return {
      maxGrad: 0,
      maxAbsLap: 0,
      lumSpan: 0,
      edgeCount: 0,
      strongEdgeCount: 0,
      edgeAcuity: 0,
      strongEdgeAcuity: 0,
      edgeLapVariance: 0,
      sharpEdgeRatio: 0,
      edgePixelRatio: 0,
      peaks: [],
      isSevereBlur: false,
      blurReason: null,
    };
  }

  const step = Math.max(1, Math.floor(Math.max(w, h) / 360));
  const minPeakDistSq = Math.pow(Math.max(24, Math.min(w, h) * 0.18), 2);
  let totalSamples = 0;
  let minLum = 255;
  let maxLum = 0;
  let maxGrad = 0;
  let maxAbsLap = 0;
  let edgeCount = 0;
  let sharpEdgeCount = 0;
  let edgeGradSum = 0;
  let edgeLapSum = 0;
  let edgeLapSqSum = 0;
  let strongEdgeCount = 0;
  let strongGradSum = 0;
  let strongLapSum = 0;
  let peak1: { x: number; y: number; grad: number } | null = null;
  let peak2: { x: number; y: number; grad: number } | null = null;

  const lumAt = (px: number, py: number): number => {
    const idx = (py * w + px) * 4;
    return (data[idx] + data[idx + 1] + data[idx + 2]) / 3;
  };

  for (let y = 1; y < h - 1; y += step) {
    for (let x = 1; x < w - 1; x += step) {
      const lC = lumAt(x, y);
      totalSamples++;
      if (lC < minLum) minLum = lC;
      if (lC > maxLum) maxLum = lC;

      const lL = lumAt(x - 1, y);
      const lR = lumAt(x + 1, y);
      const lU = lumAt(x, y - 1);
      const lD = lumAt(x, y + 1);

      const gx = (lR - lL) * 0.5;
      const gy = (lD - lU) * 0.5;
      const grad = Math.hypot(gx, gy);
      const absLap = Math.abs(4 * lC - lL - lR - lU - lD);

      if (grad > maxGrad) maxGrad = grad;
      if (absLap > maxAbsLap) maxAbsLap = absLap;

      if (!peak1 || grad > peak1.grad) {
        if (peak1) {
          const dSq = (x - peak1.x) * (x - peak1.x) + (y - peak1.y) * (y - peak1.y);
          if (dSq >= minPeakDistSq && (!peak2 || peak1.grad > peak2.grad)) {
            peak2 = peak1;
          }
        }
        peak1 = { x, y, grad };
      } else if (!peak2 || grad > peak2.grad) {
        const dSq = (x - peak1.x) * (x - peak1.x) + (y - peak1.y) * (y - peak1.y);
        if (dSq >= minPeakDistSq) {
          peak2 = { x, y, grad };
        }
      }

      if (grad >= 5) {
        edgeCount++;
        edgeGradSum += grad;
        edgeLapSum += absLap;
        edgeLapSqSum += absLap * absLap;
        if (absLap >= 10) sharpEdgeCount++;
      }
      if (grad >= 10) {
        strongEdgeCount++;
        strongGradSum += grad;
        strongLapSum += absLap;
      }
    }
  }

  const lumSpan = lumSpanHint ?? Math.max(0, maxLum - minLum);
  const edgeAcuity = edgeGradSum > 0 ? edgeLapSum / edgeGradSum : 0;
  const strongEdgeAcuity = strongGradSum > 0 ? strongLapSum / strongGradSum : edgeAcuity;
  const edgeLapVariance = edgeCount > 0 ? edgeLapSqSum / edgeCount : 0;
  const sharpEdgeRatio = edgeCount > 0 ? sharpEdgeCount / edgeCount : 0;
  const edgePixelRatio = totalSamples > 0 ? edgeCount / totalSamples : 0;
  const normMaxLap = maxAbsLap / Math.max(20, lumSpan);
  const peaks = [peak1, peak2].filter(
    (p): p is { x: number; y: number; grad: number } => p !== null && p.grad >= 4
  );

  let isSevereBlur = false;
  let blurReason: string | null = null;
  if (lumSpan >= 28 && (maxGrad < 5 || edgeCount === 0)) {
    isSevereBlur = true;
    blurReason =
      "Image is too blurry to identify the object's edges cleanly. Please try a clearer photo.";
  } else if (
    lumSpan >= 24 &&
    edgeCount >= 10 &&
    strongEdgeAcuity < 0.16 &&
    edgeAcuity < 0.19 &&
    (maxAbsLap < 6.5 || (normMaxLap < 0.065 && sharpEdgeRatio < 0.08 && edgeLapVariance < 28))
  ) {
    isSevereBlur = true;
    blurReason =
      "Image is too blurry to identify the object's edges cleanly. Please try a clearer photo.";
  }

  return {
    maxGrad: Number(maxGrad.toFixed(2)),
    maxAbsLap: Number(maxAbsLap.toFixed(2)),
    lumSpan: Number(lumSpan.toFixed(1)),
    edgeCount,
    strongEdgeCount,
    edgeAcuity: Number(edgeAcuity.toFixed(3)),
    strongEdgeAcuity: Number(strongEdgeAcuity.toFixed(3)),
    edgeLapVariance: Number(edgeLapVariance.toFixed(1)),
    sharpEdgeRatio: Number(sharpEdgeRatio.toFixed(3)),
    edgePixelRatio: Number(edgePixelRatio.toFixed(4)),
    peaks,
    isSevereBlur,
    blurReason,
  };
}

function extractNativeSharpnessAtPeaks(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  targetW: number,
  targetH: number,
  peaks: Array<{ x: number; y: number }>
): ImageSharpnessMetrics | null {
  if (typeof document === 'undefined' || peaks.length === 0) return null;
  const scaleX = targetW / Math.max(1, srcW);
  const scaleY = targetH / Math.max(1, srcH);
  if (Math.min(scaleX, scaleY) >= 0.75) return null;

  const cropSize = Math.min(160, srcW, srcH);
  if (cropSize < 32) return null;

  const scratch = document.createElement('canvas');
  scratch.width = cropSize;
  scratch.height = cropSize;
  const sctx = scratch.getContext('2d', { willReadFrequently: true });
  if (!sctx) return null;

  let best: ImageSharpnessMetrics | null = null;
  for (const pt of peaks.slice(0, 2)) {
    const cx = Math.round(pt.x / scaleX);
    const cy = Math.round(pt.y / scaleY);
    const sx = Math.max(0, Math.min(srcW - cropSize, cx - Math.floor(cropSize / 2)));
    const sy = Math.max(0, Math.min(srcH - cropSize, cy - Math.floor(cropSize / 2)));
    sctx.clearRect(0, 0, cropSize, cropSize);
    sctx.drawImage(source, sx, sy, cropSize, cropSize, 0, 0, cropSize, cropSize);
    const patch = sctx.getImageData(0, 0, cropSize, cropSize).data;
    const m = measureImageSharpness(patch, cropSize, cropSize);
    if (!best || m.maxAbsLap > best.maxAbsLap || m.strongEdgeAcuity > best.strongEdgeAcuity) {
      best = m;
    }
  }
  return best;
}

function analyzeCanvasVisualCues(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  expectedRefSpec?: CalibrationReferenceSpec,
  options?: {
    origW?: number;
    origH?: number;
    sourceForNativeCheck?: CanvasImageSource;
  }
): VisualCueSummary {
  const imgData = ctx.getImageData(0, 0, w, h);
  const origW = options?.origW ?? w;
  const origH = options?.origH ?? h;
  const canvasSharpness = measureImageSharpness(imgData.data, w, h);
  const nativeSharpness = options?.sourceForNativeCheck
    ? extractNativeSharpnessAtPeaks(
        options.sourceForNativeCheck,
        origW,
        origH,
        w,
        h,
        canvasSharpness.peaks
      )
    : null;
  return analyzeRgbaVisualCues(imgData.data, w, h, expectedRefSpec, {
    origW,
    origH,
    canvasSharpness,
    nativeSharpness,
  });
}

/**
 * Pure RGBA pixel analyzer for subject segmentation, sharpness/resolution/lighting checks,
 * and adaptive calibration reference detection.
 */
export function analyzeRgbaVisualCues(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  expectedRefSpec?: CalibrationReferenceSpec,
  options?: {
    origW?: number;
    origH?: number;
    canvasSharpness?: ImageSharpnessMetrics;
    nativeSharpness?: ImageSharpnessMetrics | null;
  }
): VisualCueSummary {
  const origW = options?.origW ?? w;
  const origH = options?.origH ?? h;
  const canvasSharpness = options?.canvasSharpness ?? measureImageSharpness(data, w, h);
  const nativeSharpness = options?.nativeSharpness ?? null;
  const scaleFactor = Math.min(w / Math.max(1, origW), h / Math.max(1, origH));
  const nativeBlurConfirmed = Boolean(
    scaleFactor < 0.75 &&
      nativeSharpness &&
      canvasSharpness.strongEdgeAcuity < 0.3 &&
      nativeSharpness.lumSpan >= 24 &&
      nativeSharpness.edgeCount >= 12 &&
      nativeSharpness.strongEdgeAcuity < 0.18 &&
      nativeSharpness.maxAbsLap < 9.5 &&
      nativeSharpness.sharpEdgeRatio < 0.1
  );
  const effectiveSharpness: ImageSharpnessMetrics = nativeBlurConfirmed
    ? {
        ...canvasSharpness,
        isSevereBlur: true,
        blurReason:
          "Image is too blurry to identify the object's edges cleanly. Please try a clearer photo.",
      }
    : canvasSharpness;

  const sampleW = Math.min(180, w);
  const sampleH = Math.min(180, h);
  const stepX = Math.max(1, Math.floor(w / sampleW));
  const stepY = Math.max(1, Math.floor(h / sampleH));

  // Estimate dominant background color via quantized perimeter histogram,
  // plus upper/lower neutral backdrop modes to tolerate studio wall-to-table lighting gradients
  const bgBuckets = new Map<string, { count: number; r: number; g: number; b: number }>();
  const topBuckets = new Map<string, { count: number; r: number; g: number; b: number }>();
  const bottomBuckets = new Map<string, { count: number; r: number; g: number; b: number }>();
  for (let y = 0; y < h; y += stepY) {
    for (let x = 0; x < w; x += stepX) {
      const isBorder = x < w * 0.06 || x > w * 0.94 || y < h * 0.06 || y > h * 0.94;
      if (!isBorder) continue;
      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const key = `${r >> 4},${g >> 4},${b >> 4}`;
      const entry = bgBuckets.get(key) ?? { count: 0, r: 0, g: 0, b: 0 };
      entry.count++;
      entry.r += r;
      entry.g += g;
      entry.b += b;
      bgBuckets.set(key, entry);

      if (y < h * 0.08) {
        const te = topBuckets.get(key) ?? { count: 0, r: 0, g: 0, b: 0 };
        te.count++;
        te.r += r;
        te.g += g;
        te.b += b;
        topBuckets.set(key, te);
      } else if (y > h * 0.92) {
        const be = bottomBuckets.get(key) ?? { count: 0, r: 0, g: 0, b: 0 };
        be.count++;
        be.r += r;
        be.g += g;
        be.b += b;
        bottomBuckets.set(key, be);
      }
    }
  }
  const pickMode = (
    buckets: Map<string, { count: number; r: number; g: number; b: number }>,
    fallback: { r: number; g: number; b: number }
  ) => {
    let bestCount = 0;
    let best = fallback;
    for (const bucket of buckets.values()) {
      if (bucket.count > bestCount) {
        bestCount = bucket.count;
        best = {
          r: bucket.r / bucket.count,
          g: bucket.g / bucket.count,
          b: bucket.b / bucket.count,
        };
      }
    }
    return best;
  };
  const globalMode = pickMode(bgBuckets, { r: 240, g: 240, b: 240 });
  const bgR = globalMode.r;
  const bgG = globalMode.g;
  const bgB = globalMode.b;
  const topMode = pickMode(topBuckets, globalMode);
  const bottomMode = pickMode(bottomBuckets, globalMode);
  const isNeutralBackdrop = (c: { r: number; g: number; b: number }) => {
    const maxC = Math.max(c.r, c.g, c.b);
    const minC = Math.min(c.r, c.g, c.b);
    const lum = (c.r + c.g + c.b) / 3;
    return maxC - minC <= 24 && !isWarmKraftPixel(c.r, c.g, c.b) && lum >= 75;
  };
  const cornersMatchMode = (rowY: number, mode: { r: number; g: number; b: number }) => {
    const lx = Math.min(w - 1, 2);
    const rx = Math.max(0, w - 3);
    const ry = Math.min(h - 1, Math.max(0, rowY));
    const lIdx = (ry * w + lx) * 4;
    const rIdx = (ry * w + rx) * 4;
    const ld =
      Math.abs(data[lIdx] - mode.r) +
      Math.abs(data[lIdx + 1] - mode.g) +
      Math.abs(data[lIdx + 2] - mode.b);
    const rd =
      Math.abs(data[rIdx] - mode.r) +
      Math.abs(data[rIdx + 1] - mode.g) +
      Math.abs(data[rIdx + 2] - mode.b);
    return ld <= 48 && rd <= 48;
  };
  // Recognize either neutral backdrops OR full-width horizontal surfaces/tables spanning both corners
  const hasNeutralTop = isNeutralBackdrop(topMode) || cornersMatchMode(1, topMode);
  const hasNeutralBottom = isNeutralBackdrop(bottomMode) || cornersMatchMode(h - 2, bottomMode);

  // Step 1: Detect calibration markers BEFORE subject segmentation
  const checkerRes = detectCheckerboardMarker(data, w, h);
  const rectRes = detectRectangularMarkerCandidate(data, w, h, bgR, bgG, bgB, expectedRefSpec);
  const rulerRes =
    expectedRefSpec?.type === 'ruler' || (!checkerRes.info && !rectRes.detected)
      ? detectRulerCandidate(
          data,
          w,
          h,
          bgR,
          bgG,
          bgB,
          expectedRefSpec?.type === 'ruler' ? expectedRefSpec.widthCm : 15.0,
          expectedRefSpec?.type === 'ruler'
        )
      : { detected: null, diagnostic: null };

  let calibrationDetected: VisualCueSummary['calibrationDetected'] = null;
  let calibrationDiagnostic: CalibrationDiagnostic | null = null;

  const prefersExpectedRectMarker = Boolean(
    expectedRefSpec &&
      expectedRefSpec.type !== 'checkerboard' &&
      expectedRefSpec.type !== 'ruler' &&
      rectRes.detected &&
      !rectRes.detected.markerClipped &&
      rectRes.detected.kind === expectedRefSpec.type
  );

  if (expectedRefSpec?.type === 'ruler') {
    calibrationDetected = rulerRes.detected ?? rectRes.detected ?? (checkerRes.info
      ? {
          label: `Calibration Checkerboard (${checkerRes.info.squarePx}×${checkerRes.info.squarePy} px/sq)`,
          pixelsPerCm: Number((((checkerRes.info.squarePx + checkerRes.info.squarePy) / 2) / 2.0).toFixed(2)),
          kind: 'checkerboard',
          skewPct: checkerRes.info.skewPct,
          solidity: 1,
          markerClipped: checkerRes.info.markerClipped,
          aspectRatio: 1,
          rect: checkerRes.info.rect,
        }
      : null);
    calibrationDiagnostic = rulerRes.diagnostic ?? rectRes.diagnostic;
  } else if (checkerRes.info && !prefersExpectedRectMarker) {
    calibrationDetected = {
      label: `Calibration Checkerboard (${checkerRes.info.squarePx}×${checkerRes.info.squarePy} px/sq)`,
      pixelsPerCm: Number(
        (((checkerRes.info.squarePx + checkerRes.info.squarePy) / 2) / 2.0).toFixed(2)
      ),
      kind: 'checkerboard',
      skewPct: checkerRes.info.skewPct,
      solidity: 1,
      markerClipped: checkerRes.info.markerClipped,
      aspectRatio: 1,
      rect: checkerRes.info.rect,
    };
  } else {
    calibrationDetected = rectRes.detected ?? rulerRes.detected;
    calibrationDiagnostic =
      rectRes.diagnostic ??
      (expectedRefSpec?.type === 'checkerboard' ? checkerRes.diagnostic : null);
  }

  // Step 2: Segment subject pixels excluding detected calibration marker bounds
  const segmentPass = (excludedRect: { minX: number; minY: number; maxX: number; maxY: number } | undefined) => {
    let totalSamples = 0;
    let lumSum = 0;
    let minLum = 255;
    let maxLum = 0;
    let cardboardPixels = 0;
    let fgPixels = 0;
    let fgCardboardPixels = 0;
    let fgNonKraftPixels = 0;
    let edgePixels = 0;
    let subjMinX = w;
    let subjMaxX = 0;
    let subjMinY = h;
    let subjMaxY = 0;
    let edgeMinX = w;
    let edgeMaxX = 0;
    let edgeMinY = h;
    let edgeMaxY = 0;
    let rimLeftTotal = 0;
    let rimLeftFg = 0;
    let rimRightTotal = 0;
    let rimRightFg = 0;
    let rimTopTotal = 0;
    let rimTopFg = 0;
    let rimBottomTotal = 0;
    let rimBottomFg = 0;

    for (let y = 0; y < h; y += stepY) {
      for (let x = 0; x < w; x += stepX) {
        const idx = (y * w + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const lum = (r + g + b) / 3;
        totalSamples++;
        lumSum += lum;
        if (lum < minLum) minLum = lum;
        if (lum > maxLum) maxLum = lum;

        const markerExcludePad = Math.max(8, Math.round(Math.min(w, h) * 0.015));
        if (
          excludedRect &&
          x >= excludedRect.minX - markerExcludePad &&
          x <= excludedRect.maxX + markerExcludePad &&
          y >= excludedRect.minY - markerExcludePad &&
          y <= excludedRect.maxY + markerExcludePad
        ) {
          continue;
        }

        const kraft = isWarmKraftPixel(r, g, b);
        if (kraft) cardboardPixels++;

        const bgDiff = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
        const topDiff = hasNeutralTop
          ? Math.abs(r - topMode.r) + Math.abs(g - topMode.g) + Math.abs(b - topMode.b)
          : bgDiff;
        const bottomDiff = hasNeutralBottom
          ? Math.abs(r - bottomMode.r) + Math.abs(g - bottomMode.g) + Math.abs(b - bottomMode.b)
          : bgDiff;
        const effectiveBackdropDiff =
          y < h * 0.45
            ? Math.min(bgDiff, topDiff)
            : y > h * 0.55
              ? Math.min(bgDiff, bottomDiff)
              : Math.min(bgDiff, topDiff, bottomDiff);
        const backdropIsKraft = isWarmKraftPixel(bgR, bgG, bgB);

        const rx = Math.min(w - 1, x + stepX);
        const dy = Math.min(h - 1, y + stepY);
        const rx1 = Math.min(w - 1, x + 1);
        const dy1 = Math.min(h - 1, y + 1);
        const rightIdx = (y * w + rx) * 4;
        const downIdx = (dy * w + x) * 4;
        const right1Idx = (y * w + rx1) * 4;
        const down1Idx = (dy1 * w + x) * 4;
        const lumR = (data[rightIdx] + data[rightIdx + 1] + data[rightIdx + 2]) / 3;
        const lumD = (data[downIdx] + data[downIdx + 1] + data[downIdx + 2]) / 3;
        const lumR1 = (data[right1Idx] + data[right1Idx + 1] + data[right1Idx + 2]) / 3;
        const lumD1 = (data[down1Idx] + data[down1Idx + 1] + data[down1Idx + 2]) / 3;
        const maxPixelDiff = Math.max(
          Math.abs(lum - lumR),
          Math.abs(lum - lumD),
          Math.abs(lum - lumR1),
          Math.abs(lum - lumD1)
        );
        const hasEdge = maxPixelDiff > 16;
        const hasStrongEdge = maxPixelDiff > 26;

        const inInterior = x > w * 0.1 && x < w * 0.9 && y > h * 0.1 && y < h * 0.9;
        if (hasEdge) {
          edgePixels++;
          if (inInterior) {
            if (x < edgeMinX) edgeMinX = x;
            if (x > edgeMaxX) edgeMaxX = x;
            if (y < edgeMinY) edgeMinY = y;
            if (y > edgeMaxY) edgeMaxY = y;
          }
        }
        // Expand foreground bounds cleanly using either backdrop difference OR strong interior edges
        // (ignores gentle tabletop wood-grain texture and faint cast shadows while keeping true object edges).
        if (bgDiff > 44 || (inInterior && hasStrongEdge && effectiveBackdropDiff > 32)) {
          if (x < subjMinX) subjMinX = x;
          if (x > subjMaxX) subjMaxX = x;
          if (y < subjMinY) subjMinY = y;
          if (y > subjMaxY) subjMaxY = y;
        }

        // Check strictly along outermost frame rim (<= 1px) and confirm the subject itself
        // extends inward so objects merely near an edge, table surfaces, shadows, or complex
        // backgrounds never trigger false crop rejections.
        const rimChroma = Math.max(r, g, b) - Math.min(r, g, b);
        const isRimContrast =
          rimChroma > 28
            ? effectiveBackdropDiff > 108
            : effectiveBackdropDiff > 122;
        const inset = 6;
        const checkInward = (ix: number, iy: number): boolean => {
          const cx = Math.min(w - 1, Math.max(0, ix));
          const cy = Math.min(h - 1, Math.max(0, iy));
          const cIdx = (cy * w + cx) * 4;
          const d =
            Math.abs(data[cIdx] - bgR) +
            Math.abs(data[cIdx + 1] - bgG) +
            Math.abs(data[cIdx + 2] - bgB);
          return d > 54;
        };
        if (x <= 1) {
          rimLeftTotal++;
          if (isRimContrast && checkInward(x + inset, y)) rimLeftFg++;
        }
        if (x >= w - 2) {
          rimRightTotal++;
          if (isRimContrast && checkInward(x - inset, y)) rimRightFg++;
        }
        if (y <= 1) {
          rimTopTotal++;
          if (isRimContrast && checkInward(x, y + inset)) rimTopFg++;
        }
        if (y >= h - 2) {
          rimBottomTotal++;
          if (isRimContrast && checkInward(x, y - inset)) rimBottomFg++;
        }

        // Only treat warm kraft pixels inside the center as foreground cardboard when they differ from
        // the backdrop (or the backdrop itself is kraft/cardboard filling the frame), so products on
        // warm wooden desks or complex indoor tables never get misclassified as cardboard boxes.
        const isKraftForeground = inInterior && kraft && (effectiveBackdropDiff > 34 || backdropIsKraft);
        if (bgDiff > 42 || isKraftForeground) {
          fgPixels++;
          if (kraft) {
            fgCardboardPixels++;
          } else {
            const maxC = Math.max(r, g, b);
            const minC = Math.min(r, g, b);
            const hasChromaticNonKraft = maxC - minC > 24 && !(r > g + 5 && g >= b);
            const isCoolDarkOrMetallic = b >= r + 4 && lum < 210 && (lum < 55 || maxC - minC >= 10);
            if (hasChromaticNonKraft || isCoolDarkOrMetallic) {
              fgNonKraftPixels++;
            }
          }
        }
      }
    }
    const leftClip = rimLeftTotal > 0 && rimLeftFg >= Math.max(12, Math.ceil(rimLeftTotal * 0.58));
    const rightClip = rimRightTotal > 0 && rimRightFg >= Math.max(12, Math.ceil(rimRightTotal * 0.58));
    const topClip = rimTopTotal > 0 && rimTopFg >= Math.max(12, Math.ceil(rimTopTotal * 0.58));
    const bottomClip = rimBottomTotal > 0 && rimBottomFg >= Math.max(12, Math.ceil(rimBottomTotal * 0.58));
    const multiRimSides =
      (rimLeftTotal > 0 && rimLeftFg >= Math.max(10, Math.ceil(rimLeftTotal * 0.48)) ? 1 : 0) +
      (rimRightTotal > 0 && rimRightFg >= Math.max(10, Math.ceil(rimRightTotal * 0.48)) ? 1 : 0) +
      (rimTopTotal > 0 && rimTopFg >= Math.max(10, Math.ceil(rimTopTotal * 0.48)) ? 1 : 0) +
      (rimBottomTotal > 0 && rimBottomFg >= Math.max(10, Math.ceil(rimBottomTotal * 0.48)) ? 1 : 0);
    const edgeClippedOnRim = leftClip || rightClip || topClip || bottomClip || multiRimSides >= 2;

    if (subjMaxX <= subjMinX + 4 && edgeMaxX > edgeMinX + 16 && edgeMaxY > edgeMinY + 16 && edgePixels >= Math.max(20, totalSamples * 0.005)) {
      subjMinX = edgeMinX;
      subjMaxX = edgeMaxX;
      subjMinY = edgeMinY;
      subjMaxY = edgeMaxY;
    }

    return {
      totalSamples,
      lumSum,
      minLum,
      maxLum,
      cardboardPixels,
      fgPixels,
      fgCardboardPixels,
      fgNonKraftPixels,
      edgePixels,
      subjMinX,
      subjMaxX,
      subjMinY,
      subjMaxY,
      edgeClippedOnRim,
    };
  };

  let seg = segmentPass(calibrationDetected?.rect);

  // Safeguard: never mistake a solitary white rectangular product/box for a calibration marker
  // (allow thin/slim product profiles >= 0.4% foreground area when clearly separate from the card)
  if (
    calibrationDetected &&
    calibrationDetected.kind !== 'checkerboard' &&
    seg.fgPixels < Math.max(24, seg.totalSamples * 0.004)
  ) {
    calibrationDetected = null;
    calibrationDiagnostic = {
      reasonCode: 'not-found',
      message:
        'Photo is clear, but only one rectangular shape was visible without a separate calibration marker beside it. Place the card next to the item, or enter dimensions manually.',
    };
    seg = segmentPass(undefined);
  }

  // Never mistake an ordinary white/bright product or white box itself for a separate reference marker
  if (calibrationDiagnostic?.candidateRect) {
    const diagSeg = segmentPass(calibrationDiagnostic.candidateRect);
    if (diagSeg.fgPixels < Math.max(32, diagSeg.totalSamples * 0.01)) {
      calibrationDiagnostic = null;
    }
  }

  let upperCenterPixels = 0;
  let upperCenterDarkPixels = 0;
  const {
    totalSamples,
    lumSum,
    minLum,
    maxLum,
    cardboardPixels,
    fgPixels,
    fgCardboardPixels,
    fgNonKraftPixels,
    edgePixels,
    subjMinX,
    subjMaxX,
    subjMinY,
    subjMaxY,
    edgeClippedOnRim,
  } = seg;

  // Open interior dark cavity check inside the subject's segmented bounding box
  if (subjMaxX > subjMinX + 20 && subjMaxY > subjMinY + 20) {
    const sw = subjMaxX - subjMinX;
    const sh = subjMaxY - subjMinY;
    for (let y = subjMinY + Math.round(sh * 0.18); y <= subjMinY + Math.round(sh * 0.72); y += stepY) {
      for (let x = subjMinX + Math.round(sw * 0.22); x <= subjMinX + Math.round(sw * 0.78); x += stepX) {
        const idx = (y * w + x) * 4;
        const lum = (data[idx] + data[idx + 1] + data[idx + 2]) / 3;
        upperCenterPixels++;
        if (lum < 78) upperCenterDarkPixels++;
      }
    }
  }

  const meanLum = totalSamples > 0 ? lumSum / totalSamples : 128;
  const lumSpan = maxLum - minLum;
  const cardboardRatio = totalSamples > 0 ? cardboardPixels / totalSamples : 0;
  const edgeRatio = Math.max(
    totalSamples > 0 ? edgePixels / totalSamples : 0,
    effectiveSharpness.edgePixelRatio
  );
  const darkCavityRatio =
    upperCenterPixels > 0 ? upperCenterDarkPixels / upperCenterPixels : 0;
  const cardboardFgRatio = fgPixels > 0 ? fgCardboardPixels / fgPixels : cardboardRatio;
  const nonKraftColorRatio = fgPixels > 0 ? fgNonKraftPixels / fgPixels : 0;

  let qualityIssue: string | null = null;
  if (origW < 100 || origH < 100 || w < 64 || h < 64) {
    qualityIssue = `Image resolution is too low (${origW}×${origH} px). Upload a clearer photo (at least 100×100 px) or enter dimensions manually below.`;
  } else if (
    meanLum < 10 ||
    (meanLum < 20 && lumSpan < 14 && effectiveSharpness.maxGrad < 6)
  ) {
    qualityIssue = 'Lighting is insufficient—photo is too dark to resolve item edges cleanly. Try brighter lighting or enter dimensions manually.';
  } else if (meanLum > 251 && edgeRatio < 0.0015 && effectiveSharpness.maxGrad < 7) {
    qualityIssue = 'Photo is overexposed or blank—upload a clearer image of the item or enter dimensions manually.';
  } else if (lumSpan < 10 && effectiveSharpness.maxGrad < 5) {
    qualityIssue =
      'The image is too unclear to identify the object (minimal contrast variation). Please try another photo or enter dimensions manually.';
  } else if (effectiveSharpness.isSevereBlur) {
    qualityIssue =
      effectiveSharpness.blurReason ??
      "Image is too blurry to identify the object's edges cleanly. Please try a clearer photo.";
  } else if (
    edgeRatio < 0.0005 &&
    fgPixels < totalSamples * 0.005 &&
    effectiveSharpness.edgeCount < 4
  ) {
    qualityIssue =
      'No distinct object edges could be detected—upload a clearer photo showing the item, or enter dimensions manually.';
  }
  const imageQualityOk = qualityIssue === null;

  const cardboardToneDetected = cardboardRatio >= 0.12 || cardboardFgRatio >= 0.24;
  const hasForegroundBounds = imageQualityOk && subjMaxX > subjMinX + 4 && subjMaxY > subjMinY + 4;
  const boxShapeDetected =
    (edgeRatio >= 0.005 ||
      fgPixels > totalSamples * 0.07 ||
      (cardboardToneDetected && cardboardRatio >= 0.45 && edgeRatio >= 0.0012)) &&
    hasForegroundBounds;
  const foregroundOccupancy = hasForegroundBounds
    ? ((subjMaxX - subjMinX) * (subjMaxY - subjMinY)) / Math.max(1, w * h)
    : 0;

  let shapeAspectRatio: number | null = null;
  let aspectHint: string | null = null;
  if (hasForegroundBounds) {
    const bw = subjMaxX - subjMinX;
    const bh = subjMaxY - subjMinY;
    const ratio = Number((bw / Math.max(1, bh)).toFixed(2));
    if (bw > w * 0.07 && bh > h * 0.07 && ratio >= 0.12 && ratio <= 8) {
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
    ? { width: subjMaxX - subjMinX, height: subjMaxY - subjMinY }
    : null;

  const edgeClipped = Boolean(foregroundPx && edgeClippedOnRim);

  return {
    cardboardToneDetected,
    cardboardFgRatio,
    nonKraftColorRatio,
    boxShapeDetected,
    hasForegroundBounds,
    edgeClipped,
    edgeRatio,
    foregroundOccupancy,
    darkCavityRatio,
    structureState,
    shapeAspectRatio,
    foregroundPx,
    sourceWidth: origW,
    sourceHeight: origH,
    sharpness: effectiveSharpness,
    calibrationDetected,
    calibrationDiagnostic,
    checkerboardDetected: checkerRes.info !== null,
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
  > & { foregroundPx?: VisualCueSummary['foregroundPx'] },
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

  if (cues.cardboardFgRatio >= 0.56 && cues.nonKraftColorRatio < 0.09 && cues.boxShapeDetected) {
    return {
      valid: false,
      reason: 'wrong-type-box',
      message:
        'This appears to be a cardboard shipping box, not a product. Upload a product photo (e.g., phone, shoe, or bottle) here.',
    };
  }

  const isSlimProfileValid = Boolean(
    cues.foregroundPx &&
      Math.max(cues.foregroundPx.width, cues.foregroundPx.height) >= 40 &&
      Math.min(cues.foregroundPx.width, cues.foregroundPx.height) >= 6 &&
      cues.edgeRatio >= 0.001
  );
  if (
    !cues.hasForegroundBounds ||
    cues.edgeRatio < 0.0008 ||
    (cues.foregroundOccupancy < 0.015 && !isSlimProfileValid)
  ) {
    if (cues.hasForegroundBounds && cues.foregroundOccupancy < 0.015 && !isSlimProfileValid) {
      return {
        valid: false,
        reason: 'unrelated',
        message:
          'Object is too small in the photo. Move closer or zoom in so the item fills more of the frame, or enter dimensions manually.',
      };
    }
    return {
      valid: false,
      reason: 'unrelated',
      message:
        'The image is too unclear to identify the object. Please try another photo or enter dimensions manually.',
    };
  }

  if (
    cues.cardboardFgRatio >= 0.4 &&
    cues.nonKraftColorRatio < 0.07 &&
    !cues.boxShapeDetected &&
    !hasProductKeyword &&
    cues.edgeRatio < 0.12
  ) {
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

  // Allow white/grey/cool-lit or printed shipping cartons when clear box geometry is visible
  // without colorful product cues (while still rejecting standalone colorful products uploaded to the box slot).
  const isNeutralCartonGeometry =
    cues.boxShapeDetected &&
    cues.hasForegroundBounds &&
    cues.foregroundOccupancy >= 0.08 &&
    cues.nonKraftColorRatio < 0.30 &&
    !hasProductKeyword;

  if (!cues.cardboardToneDetected && cues.cardboardFgRatio < 0.14 && !hasExplicitBoxOcr && !isNeutralCartonGeometry) {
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

  if (cues.hasForegroundBounds && cues.foregroundOccupancy < 0.015 && !isNeutralCartonGeometry) {
    return {
      valid: false,
      reason: 'uncertain',
      message:
        'Object is too small in the photo. Move closer so the cardboard box fills more of the frame.',
    };
  }

  if (
    !cues.boxShapeDetected ||
    (cues.cardboardFgRatio < 0.10 && cues.nonKraftColorRatio > 0.52 && !hasExplicitBoxOcr)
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
  // Store lightweight UI thumbnail (<= 640px max edge) even when visual analysis ran at high resolution
  let sourceCanvas = canvas;
  const maxThumbEdge = 640;
  if (Math.max(canvas.width, canvas.height) > maxThumbEdge) {
    const scale = maxThumbEdge / Math.max(canvas.width, canvas.height);
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = Math.max(1, Math.round(canvas.width * scale));
    thumbCanvas.height = Math.max(1, Math.round(canvas.height * scale));
    const tCtx = thumbCanvas.getContext('2d');
    if (tCtx) {
      tCtx.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
      sourceCanvas = thumbCanvas;
    }
  }

  const attempts: Array<{ mime: string; quality: number }> = [
    { mime: 'image/webp', quality: 0.78 },
    { mime: 'image/jpeg', quality: 0.78 },
    { mime: 'image/jpeg', quality: 0.6 },
    { mime: 'image/jpeg', quality: 0.42 },
  ];

  for (const { mime, quality } of attempts) {
    try {
      const candidate = sourceCanvas.toDataURL(mime, quality);
      const safe = sanitizePhotoDataUrl(candidate);
      if (safe) return safe;
    } catch {
      // Try next encoder
    }
  }

  // Last resort downscale if image is extraordinarily detailed
  const smallCanvas = document.createElement('canvas');
  smallCanvas.width = Math.max(160, Math.floor(sourceCanvas.width * 0.6));
  smallCanvas.height = Math.max(120, Math.floor(sourceCanvas.height * 0.6));
  const smallCtx = smallCanvas.getContext('2d');
  if (smallCtx) {
    smallCtx.drawImage(sourceCanvas, 0, 0, smallCanvas.width, smallCanvas.height);
    const fallback = sanitizePhotoDataUrl(smallCanvas.toDataURL('image/jpeg', 0.55));
    if (fallback) return fallback;
  }

  throw new Error('Could not compress image to a safe browser storage size.');
}

function readBlobViaFileReader(blob: Blob): Promise<ArrayBuffer> {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    if (typeof FileReader === 'undefined') {
      reject(new Error('FileReader is unavailable in this environment.'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read image bytes from the selected file.'));
      }
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error('The selected image file could not be read.'));
    };
    reader.readAsArrayBuffer(blob);
  });
}

async function rasterizeBitmapToPngBlob(file: File): Promise<Blob> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    throw new Error('ImageBitmap decoding unavailable.');
  }
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() =>
    createImageBitmap(file)
  );
  try {
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('Canvas context unavailable.');
    ctx.drawImage(bmp, 0, 0);
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/png'));
    if (!blob) throw new Error('Could not serialize decoded bitmap.');
    return blob;
  } finally {
    bmp.close();
  }
}

function inferSafeImageMime(file: { name?: string; type?: string }): string {
  const raw = (file.type || '').toLowerCase().trim();
  if (ACCEPTED_IMAGE_MIME_TYPES.has(raw)) {
    return raw === 'image/jpg' ? 'image/jpeg' : raw;
  }
  const name = (file.name || '').toLowerCase();
  if (/\.png$/.test(name)) return 'image/png';
  if (/\.webp$/.test(name)) return 'image/webp';
  if (/\.heic$/.test(name)) return 'image/heic';
  if (/\.heif$/.test(name)) return 'image/heif';
  if (/\.avif$/.test(name)) return 'image/avif';
  if (/\.bmp$/.test(name)) return 'image/bmp';
  if (/\.gif$/.test(name)) return 'image/gif';
  return 'image/jpeg';
}

/**
 * Immediately materializes a transient browser `File` (e.g., from `<input type="file">`, drag-and-drop,
 * mobile gallery pickers, or cloud folders like OneDrive) into an immutable RAM-backed `File` copy
 * so scoped OS/browser file permissions cannot expire mid-analysis (`NotReadableError`).
 */
export async function materializeUploadFile(file: File): Promise<File> {
  const validation = validatePhotoFile(file);
  if (!validation.valid) {
    throw new Error(validation.error ?? 'Invalid photo file.');
  }
  const safeMime = inferSafeImageMime(file);
  const safeName = file.name || `photo.${safeMime.split('/')[1] || 'jpg'}`;

  const tryReadArrayBuffer = async (): Promise<ArrayBuffer> => {
    try {
      return await file.arrayBuffer();
    } catch (arrayBufErr) {
      if (typeof FileReader !== 'function') {
        throw arrayBufErr;
      }
      try {
        return await readBlobViaFileReader(file);
      } catch (readerErr) {
        const isArrayBufPerm =
          typeof DOMException !== 'undefined' &&
          arrayBufErr instanceof DOMException &&
          (arrayBufErr.name === 'NotReadableError' ||
            arrayBufErr.name === 'SecurityError' ||
            arrayBufErr.name === 'NotFoundError');
        throw isArrayBufPerm ? arrayBufErr : readerErr;
      }
    }
  };

  try {
    let buf: ArrayBuffer;
    try {
      buf = await tryReadArrayBuffer();
    } catch (firstErr) {
      await new Promise((r) => setTimeout(r, 75));
      try {
        buf = await tryReadArrayBuffer();
      } catch {
        try {
          const pngBlob = await rasterizeBitmapToPngBlob(file);
          const pngBuf = await pngBlob.arrayBuffer();
          return new File([pngBuf], `${safeName.replace(/\.[^.]+$/, '')}.png`, {
            type: 'image/png',
            lastModified: file.lastModified || Date.now(),
          });
        } catch {
          throw firstErr;
        }
      }
    }
    const copy = new Uint8Array(buf.byteLength);
    copy.set(new Uint8Array(buf));
    return new File([copy], safeName, {
      type: safeMime,
      lastModified: file.lastModified || Date.now(),
    });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err ?? '');
    const isPermErr =
      (typeof DOMException !== 'undefined' &&
        err instanceof DOMException &&
        (err.name === 'NotReadableError' ||
          err.name === 'SecurityError' ||
          err.name === 'NotFoundError')) ||
      /could not be read|permission problems|notreadable/i.test(rawMsg);
    if (isPermErr) {
      throw new Error(
        `Could not read "${safeName}" from your device or cloud folder (temporary file access expired after selecting the file). Save a local copy or re-select the photo from your gallery and try again.`
      );
    }
    throw new Error(rawMsg || `Could not read "${safeName}". Please select the photo again.`);
  }
}

async function decodeImageFile(file: Blob, fileHint?: { name?: string; type?: string }): Promise<{ img: HTMLImageElement; cleanup: () => void }> {
  const objectUrl = URL.createObjectURL(file);
  const isHeic = Boolean(
    HEIC_MIME_OR_EXT_RE.test(file.type || '') ||
      HEIC_MIME_OR_EXT_RE.test(fileHint?.name || '') ||
      HEIC_MIME_OR_EXT_RE.test(fileHint?.type || '')
  );
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(
          new Error(
            isHeic
              ? 'HEIC/HEIF photos are not supported by this browser. Convert the photo to JPG or PNG (or use standard camera format) and upload again.'
              : 'This photo could not be decoded. Please upload a valid JPG, PNG, or WebP image.'
          )
        );
      el.src = objectUrl;
    });
    return {
      img,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

async function decodeOrientedImageSource(
  file: Blob,
  fileHint?: { name?: string; type?: string }
): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      // For ultra-high-resolution camera images (>2200px), downscale smoothly via GPU bitmap
      // to keep browser canvas memory safe while preserving crisp >960px analysis detail.
      if (Math.max(bitmap.width, bitmap.height) > 2200) {
        const targetLongEdge = 1600;
        const resized = await createImageBitmap(
          file,
          bitmap.width >= bitmap.height
            ? { resizeWidth: targetLongEdge, resizeQuality: 'high', imageOrientation: 'from-image' }
            : { resizeHeight: targetLongEdge, resizeQuality: 'high', imageOrientation: 'from-image' }
        ).catch(() => null);
        if (resized) {
          bitmap.close();
          return {
            source: resized,
            width: resized.width,
            height: resized.height,
            cleanup: () => resized.close(),
          };
        }
      }
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      try {
        const bitmap = await createImageBitmap(file);
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          cleanup: () => bitmap.close(),
        };
      } catch {
        // Fall back to HTMLImageElement if createImageBitmap fails on this blob
      }
    }
  }
  const { img, cleanup } = await decodeImageFile(file, fileHint);
  return {
    source: img,
    width: img.naturalWidth || img.width,
    height: img.naturalHeight || img.height,
    cleanup,
  };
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
  const bufferedSideFile = await materializeUploadFile(sideFile);
  const headerBuf = await bufferedSideFile.slice(0, 16).arrayBuffer();
  if (!hasValidImageMagicBytes(new Uint8Array(headerBuf))) {
    throw new Error('The side photo does not look like a valid JPG, PNG, or WebP image.');
  }
  const decoded = await decodeOrientedImageSource(bufferedSideFile);
  const srcW = decoded.width;
  const srcH = decoded.height;
  if (srcW < 10 || srcH < 10) {
    decoded.cleanup();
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
  if (!ctx) {
    decoded.cleanup();
    throw new Error('Canvas image processing unavailable.');
  }
  let cues: VisualCueSummary;
  try {
    ctx.drawImage(decoded.source, 0, 0, targetW, targetH);
    cues = analyzeCanvasVisualCues(ctx, targetW, targetH, undefined, {
      origW: srcW,
      origH: srcH,
      sourceForNativeCheck: decoded.source,
    });
  } finally {
    decoded.cleanup();
  }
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
  const bufferedFile = await materializeUploadFile(file);

  // Read magic header bytes from immutable in-memory buffer before decoding
  const headerBuf = await bufferedFile.slice(0, 16).arrayBuffer();
  if (!hasValidImageMagicBytes(new Uint8Array(headerBuf))) {
    throw new Error(
      'This image format is not supported. Please upload JPG, PNG, WebP, or browser-supported HEIC.'
    );
  }

  const decoded = await decodeOrientedImageSource(bufferedFile, { name: file.name, type: file.type });
  const srcW = decoded.width;
  const srcH = decoded.height;
  if (srcW < 10 || srcH < 10) {
    decoded.cleanup();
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
    decoded.cleanup();
    throw new Error('Canvas image processing is unavailable in this browser.');
  }

  let cues: VisualCueSummary;
  try {
    ctx.drawImage(decoded.source, 0, 0, targetW, targetH);
    cues = analyzeCanvasVisualCues(ctx, targetW, targetH, undefined, {
      origW: srcW,
      origH: srcH,
      sourceForNativeCheck: decoded.source,
    });
  } finally {
    decoded.cleanup();
  }

  const previewDataUrl = encodeCompressedPhoto(canvas);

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
    .replace(/\b(?:img|dsc|pxl|photo|image|screenshot|wa|front|side|top|angled|demo)\b/gi, '')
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
  const bufferedFile = await materializeUploadFile(file);

  const headerBuf = await bufferedFile.slice(0, 16).arrayBuffer();
  if (!hasValidImageMagicBytes(new Uint8Array(headerBuf))) {
    throw new Error(
      'This image format is not supported. Please upload JPG, PNG, WebP, or browser-supported HEIC.'
    );
  }

  const decoded = await decodeOrientedImageSource(bufferedFile, { name: file.name, type: file.type });
  const srcW = decoded.width;
  const srcH = decoded.height;
  if (srcW < 10 || srcH < 10) {
    decoded.cleanup();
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
    decoded.cleanup();
    throw new Error('Canvas image processing is unavailable in this browser.');
  }

  let cues: VisualCueSummary;
  try {
    ctx.drawImage(decoded.source, 0, 0, targetW, targetH);
    cues = analyzeCanvasVisualCues(ctx, targetW, targetH, undefined, {
      origW: srcW,
      origH: srcH,
      sourceForNativeCheck: decoded.source,
    });
  } finally {
    decoded.cleanup();
  }
  const previewDataUrl = encodeCompressedPhoto(canvas);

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

/**
 * Solves a 3x3 planar projective homography matrix H mapping 4 src pixels to 4 dst world cm coordinates
 * via 8x8 Gaussian elimination with partial pivoting for planar perspective correction.
 */
export function solvePlanarHomography(
  srcPts: Array<[number, number]>,
  dstPts: Array<[number, number]>
): number[] | null {
  if (srcPts.length !== 4 || dstPts.length !== 4) return null;
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = srcPts[i];
    const [u, v] = dstPts[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(A[row][col]) > Math.abs(A[pivot][col])) pivot = row;
    }
    if (Math.abs(A[pivot][col]) < 1e-9) return null;
    [A[col], A[pivot]] = [A[pivot], A[col]];
    [b[col], b[pivot]] = [b[pivot], b[col]];
    const diag = A[col][col];
    for (let j = col; j < n; j++) A[col][j] /= diag;
    b[col] /= diag;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = A[row][col];
      for (let j = col; j < n; j++) A[row][j] -= factor * A[col][j];
      b[row] -= factor * b[col];
    }
  }
  return [b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], 1];
}

export function mapPointHomography(
  H: number[],
  x: number,
  y: number
): [number, number] | null {
  if (H.length !== 9) return null;
  const w = H[6] * x + H[7] * y + H[8];
  if (Math.abs(w) < 1e-9) return null;
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}

/**
 * Computes a deterministic dual-pass FNV-1a hex fingerprint for image-set & dependency tracking.
 */
export function computeFingerprint(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function computeCalibrationInputFingerprint(refSpec: CalibrationReferenceSpec): string {
  return computeFingerprint(
    `${refSpec.type}|${Number(refSpec.widthCm) || 0}|${Number(refSpec.heightCm) || 0}|${refSpec.label || ''}`
  );
}

function evaluateMarkerAgainstRefSpec(params: {
  refSpec: CalibrationReferenceSpec;
  markerKind: CalibrationReferenceType | null;
  basePixelsPerCm: number | null;
  markerRectSpanPx: number | null;
  markerLabel?: string;
  skewPct?: number;
  solidity?: number;
  markerClipped?: boolean;
  diagnostic?: CalibrationDiagnostic | null;
}): {
  valid: boolean;
  rejectedReason: CapturedViewAnalysis['rejectedReason'];
  errorMessage: string | null;
  calibrated: CapturedViewAnalysis['calibrationDetected'];
} {
  const {
    refSpec,
    markerKind,
    basePixelsPerCm,
    markerRectSpanPx,
    markerLabel,
    skewPct = 0,
    solidity = 1,
    markerClipped = false,
    diagnostic = null,
  } = params;

  if (refSpec.type === 'ruler' && (refSpec.widthCm < 5 || refSpec.widthCm > 100)) {
    return {
      valid: false,
      rejectedReason: 'invalid-calibration',
      errorMessage: 'Physical ruler length must be between 5 cm and 100 cm before calibrating.',
      calibrated: null,
    };
  }

  if (refSpec.widthCm <= 0 || refSpec.heightCm <= 0) {
    return {
      valid: false,
      rejectedReason: 'invalid-calibration',
      errorMessage:
        'Calibration reference dimensions must be greater than 0 cm before analyzing photos.',
      calibrated: null,
    };
  }

  if (markerClipped) {
    return {
      valid: false,
      rejectedReason: 'invalid-calibration',
      errorMessage:
        'Reference marker touches the frame edge and appears cropped. Keep the full reference visible beside the item.',
      calibrated: null,
    };
  }

  if (markerKind && skewPct > 22) {
    return {
      valid: false,
      rejectedReason: 'perspective-tilt',
      errorMessage: `Calibration marker shows ${skewPct}% perspective foreshortening tilt. Hold camera parallel to the measurement plane.`,
      calibrated: null,
    };
  }

  if (!markerKind || !basePixelsPerCm) {
    const defaultByType: Record<CalibrationReferenceType, string> = {
      checkerboard:
        'Your photo is clear. Add a Calibration Checkerboard Grid beside the item or enter dimensions below for accurate sizing.',
      'credit-card':
        'Your photo is clear. Add a known-size reference (such as a CR80 ID / Credit / Debit Card · 8.56 × 5.40 cm) or enter dimensions below to calculate accurate dimensions.',
      'a4-sheet':
        'Your photo is clear. Add an A4 Sheet (29.7 × 21.0 cm) flat beside the item with all 4 corners visible, or enter dimensions below.',
      custom:
        'Your photo is clear. Add the custom rectangular card matching your entered dimensions, or enter item dimensions manually below.',
      ruler:
        'Your photo is clear. Add a graduated Physical Ruler matching your entered length, or switch to Card / A4 / Checkerboard or manual entry.',
    };
    const isPlacementIssue =
      diagnostic?.reasonCode === 'partially-occluded' ||
      diagnostic?.reasonCode === 'blurry-marker' ||
      diagnostic?.reasonCode === 'clipped-edge' ||
      diagnostic?.reasonCode === 'unsupported-reference' ||
      diagnostic?.reasonCode === 'too-small';
    return {
      valid: false,
      rejectedReason:
        diagnostic?.reasonCode === 'perspective-tilt'
          ? 'perspective-tilt'
          : isPlacementIssue
            ? 'invalid-calibration'
            : 'missing-reference',
      errorMessage: diagnostic?.message ?? defaultByType[refSpec.type],
      calibrated: null,
    };
  }

  if (markerKind === 'checkerboard' && refSpec.type !== 'checkerboard') {
    return {
      valid: false,
      rejectedReason: 'invalid-calibration',
      errorMessage: `Detected a 2D checkerboard pattern, but ${refSpec.label} is selected. Switch the Calibration Reference selector to Calibration Checkerboard Grid.`,
      calibrated: null,
    };
  }

  if (markerKind === 'ruler' && refSpec.type !== 'ruler') {
    return {
      valid: false,
      rejectedReason: 'invalid-calibration',
      errorMessage: `Detected a graduated ruler, but ${refSpec.label} is selected. Switch Calibration Reference to Physical Ruler / Scale Bar or use a flat card/sheet.`,
      calibrated: null,
    };
  }

  if (refSpec.type === 'ruler' && markerKind !== 'ruler') {
    return {
      valid: false,
      rejectedReason: 'invalid-calibration',
      errorMessage: `Physical Ruler / Scale Bar selected, but a ${markerLabel ?? 'different marker'} appeared. Switch Calibration Reference selector to match your marker.`,
      calibrated: null,
    };
  }

  if (refSpec.type === 'checkerboard' && markerKind !== 'checkerboard') {
    return {
      valid: false,
      rejectedReason: 'invalid-calibration',
      errorMessage:
        'Checkerboard not detected, although a rectangular card/paper appeared. Ensure the full checkerboard grid is visible or switch Calibration Reference to match your card/sheet.',
      calibrated: null,
    };
  }

  if (refSpec.type === 'a4-sheet' && markerKind === 'credit-card') {
    return {
      valid: false,
      rejectedReason: 'invalid-calibration',
      errorMessage:
        'Detected marker aspect ratio (~1.59:1) matches a CR80 ID / Credit Card, not A4 Paper (1.41:1). Switch Calibration Reference to ID / Credit / Debit Card or retake.',
      calibrated: null,
    };
  }

  if (refSpec.type === 'credit-card' && markerKind === 'a4-sheet') {
    return {
      valid: false,
      rejectedReason: 'invalid-calibration',
      errorMessage:
        'Detected marker proportions (~1.41:1) match an A4 Sheet, not a CR80 ID / Credit Card (1.59:1). Switch Calibration Reference to A4 Sheet or retake.',
      calibrated: null,
    };
  }

  let resolvedPixelsPerCm = basePixelsPerCm;
  let resolvedLabel = markerLabel ?? refSpec.label;
  let resolvedKind: CalibrationReferenceType = markerKind;

  if (markerKind === 'checkerboard' && refSpec.type === 'checkerboard') {
    const rawSquarePx = basePixelsPerCm * 2.0;
    resolvedPixelsPerCm = Number((rawSquarePx / refSpec.widthCm).toFixed(2));
    resolvedLabel = `Checkerboard (${refSpec.widthCm} cm squares)`;
  } else if (refSpec.type === 'ruler' && markerKind === 'ruler') {
    if (markerRectSpanPx && markerRectSpanPx > 0) {
      resolvedPixelsPerCm = Number((markerRectSpanPx / refSpec.widthCm).toFixed(2));
    }
    resolvedLabel = `Physical Ruler (${refSpec.widthCm} cm)`;
    resolvedKind = 'ruler';
  } else if (refSpec.type === 'custom' && markerRectSpanPx && markerRectSpanPx > 0) {
    const longCm = Math.max(refSpec.widthCm, refSpec.heightCm);
    resolvedPixelsPerCm = Number((markerRectSpanPx / longCm).toFixed(2));
    resolvedLabel = `Custom Reference (${refSpec.widthCm} × ${refSpec.heightCm} cm)`;
    resolvedKind = 'custom';
  }

  return {
    valid: true,
    rejectedReason: null,
    errorMessage: null,
    calibrated: {
      label: resolvedLabel,
      pixelsPerCm: resolvedPixelsPerCm,
      kind: resolvedKind,
      skewPct,
      solidity,
      cameraCalibrated: false, // Browser 2D planar capture lacks camera intrinsics/6-DoF pose calibration
    },
  };
}

export function inferDetectedViewAngle(
  cues: Pick<VisualCueSummary, 'structureState' | 'darkCavityRatio' | 'shapeAspectRatio'>,
  targetKind: 'product' | 'box',
  fileName: string,
  fallbackSlot: CaptureViewId
): { role: CaptureViewId; label: string } {
  const lower = fileName.toLowerCase();
  if (targetKind === 'box') {
    if (cues.structureState === 'open') {
      const angled = /\bangled\b/.test(lower) || cues.darkCavityRatio < 0.34;
      return angled
        ? { role: 'angled', label: 'Open Interior (Angled)' }
        : { role: 'top', label: 'Top / Open Interior' };
    }
    if (/\bside\b/.test(lower)) return { role: 'side', label: 'Side Exterior' };
    if (/\btop\b/.test(lower)) return { role: 'top', label: 'Top Exterior' };
    if (/\bangled\b/.test(lower)) return { role: 'angled', label: 'Angled View' };
    if (
      cues.shapeAspectRatio !== null &&
      cues.shapeAspectRatio >= 0.72 &&
      cues.shapeAspectRatio <= 1.25 &&
      fallbackSlot !== 'front'
    ) {
      return { role: 'side', label: 'Side Exterior' };
    }
    return fallbackSlot === 'side'
      ? { role: 'side', label: 'Side Exterior' }
      : { role: 'front', label: 'Closed Exterior' };
  }

  if (/\btop\b/.test(lower)) return { role: 'top', label: 'Top / Overhead View' };
  if (/\bside\b/.test(lower)) return { role: 'side', label: 'Side Profile' };
  if (/\bangled\b/.test(lower)) return { role: 'angled', label: '3/4 Angled View' };
  if (/\bfront\b/.test(lower)) return { role: 'front', label: 'Front View' };

  if (cues.shapeAspectRatio !== null) {
    if (cues.shapeAspectRatio < 0.48) return { role: 'side', label: 'Tall / Side Profile' };
    if (cues.shapeAspectRatio > 1.9) return { role: 'top', label: 'Slim / Top Profile' };
  }
  return fallbackSlot === 'side'
    ? { role: 'side', label: 'Side / Second Angle' }
    : fallbackSlot === 'top'
      ? { role: 'top', label: 'Top / Third Angle' }
      : fallbackSlot === 'angled'
        ? { role: 'angled', label: 'Additional Angle' }
        : { role: 'front', label: 'Primary / Front View' };
}

const STAGE_A_REJECT_REASONS = new Set<NonNullable<CapturedViewAnalysis['rejectedReason']>>([
  'wrong-type-box',
  'wrong-type-product',
  'unrelated',
  'unclear',
  'uncertain',
]);

/**
 * Stage A — Photo Acceptance check: true when the uploaded image was decoded, legible,
 * and matches the expected category (Product vs Box), independent of whether Stage B calibration
 * or full 3D bounds could be established.
 */
export function isStageAPhotoAccepted(
  view: Pick<CapturedViewAnalysis, 'valid' | 'photoAccepted' | 'rejectedReason' | 'imageQualityOk'>
): boolean {
  if (typeof view.photoAccepted === 'boolean') return view.photoAccepted;
  if (view.valid) return true;
  if (view.rejectedReason && STAGE_A_REJECT_REASONS.has(view.rejectedReason)) return false;
  return view.imageQualityOk !== false;
}

/**
 * Validates and extracts calibrated geometric cues for a photo upload in either
 * Product or Cardboard Box flexible multi-photo workflows (1 to 4 photos).
 */
export async function analyzeCaptureView(
  file: File,
  viewId: CaptureViewId,
  targetKind: 'product' | 'box',
  refSpec: CalibrationReferenceSpec,
  options?: { requireOpenInterior?: boolean }
): Promise<CapturedViewAnalysis> {
  const bufferedFile = await materializeUploadFile(file);
  const headerBuf = await bufferedFile.slice(0, 16).arrayBuffer();
  if (!hasValidImageMagicBytes(new Uint8Array(headerBuf))) {
    throw new Error(
      'This image format is not supported. Please upload JPG, PNG, WebP, or browser-supported HEIC.'
    );
  }
  const decoded = await decodeOrientedImageSource(bufferedFile, { name: file.name, type: file.type });
  const srcW = decoded.width;
  const srcH = decoded.height;
  if (!Number.isFinite(srcW) || !Number.isFinite(srcH) || srcW < 10 || srcH < 10) {
    decoded.cleanup();
    throw new Error(
      'Image dimensions are too small or invalid (minimum 10×10 px) for measurement calibration.'
    );
  }

  const maxEdge = 960;
  const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    decoded.cleanup();
    throw new Error('Canvas image processing is unavailable in this browser.');
  }
  let cues: VisualCueSummary;
  try {
    ctx.drawImage(decoded.source, 0, 0, targetW, targetH);
    cues = analyzeCanvasVisualCues(ctx, targetW, targetH, refSpec, {
      origW: srcW,
      origH: srcH,
      sourceForNativeCheck: decoded.source,
    });
  } finally {
    decoded.cleanup();
  }

  const previewDataUrl = encodeCompressedPhoto(canvas);
  const imageFingerprint = computeFingerprint(
    `${targetKind}|${viewId}|${srcW}x${srcH}|${file.size}|${previewDataUrl}`
  );
  const calInputFp = computeCalibrationInputFingerprint(refSpec);
  const rawPixelsPerCmBase = cues.calibrationDetected?.pixelsPerCm ?? null;
  const rawMarkerKind = cues.calibrationDetected?.kind ?? null;
  const rawMarkerRectSpanPx =
    cues.calibrationDetected?.longSpanPx ??
    (cues.calibrationDetected?.rect
      ? Math.max(
          cues.calibrationDetected.rect.maxX - cues.calibrationDetected.rect.minX,
          cues.calibrationDetected.rect.maxY - cues.calibrationDetected.rect.minY
        )
      : null);

  const finalizeView = (view: CapturedViewAnalysis): CapturedViewAnalysis => ({
    ...view,
    imageFingerprint,
    calibrationInputFingerprint: calInputFp,
    calibrationVersion: `cal-${computeFingerprint(
      `${imageFingerprint}|${calInputFp}|${view.valid ? (view.calibrationDetected?.pixelsPerCm ?? 0) : (view.rejectedReason ?? 'invalid')}`
    )}`,
    rawPixelsPerCmBase,
    rawMarkerKind,
    rawMarkerRectSpanPx,
  });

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

  const ocrParsedStamp = parsePrintedBoxText(ocrRawText);
  const fileBase = (file.name || '').replace(/\.[a-z0-9]{1,6}$/i, '').replace(/[_]+/g, ' ');
  // Extract explicit 3-axis dimensions from filename only when OCR did not read printed text
  // (requires 3 dimensions + unit or carton keywords so 2D screen resolutions like 1280x960 are never treated as box cm)
  const hasExplicitFileTriplet =
    /(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:cm|mm|in(?:ch(?:es)?)?|["”″])?\s*[x×*]\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:cm|mm|in(?:ch(?:es)?)?|["”″])?\s*[x×*]\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:cm|mm|in(?:ch(?:es)?)?|["”″])?/i.test(
      fileBase
    ) &&
    (/\b(?:cm|mm|in(?:ch(?:es)?)?)\b/i.test(fileBase) ||
      /\b(?:box|carton|mailer|inside|internal|outside|external|single[\s-]?wall|double[\s-]?wall|heavy[\s-]?duty)\b/i.test(
        fileBase
      ));
  const parsedStamp =
    ocrParsedStamp.length !== null && ocrParsedStamp.width !== null && ocrParsedStamp.height !== null
      ? ocrParsedStamp
      : hasExplicitFileTriplet
        ? parsePrintedBoxText(`${ocrRawText} ${fileBase}`.trim())
        : ocrParsedStamp;
  const catValidation =
    targetKind === 'product'
      ? classifyProductImageContent(cues, ocrRawText)
      : classifyBoxImageContent(cues, ocrRawText);

  if (!catValidation.valid) {
    return finalizeView({
      viewId,
      valid: false,
      photoAccepted: false,
      measurementReliable: false,
      rejectedReason: catValidation.reason,
      errorMessage: catValidation.message,
      previewDataUrl,
      foregroundPx: null,
      edgeClipped: cues.edgeClipped,
      imageQualityOk: cues.imageQualityOk,
      calibrationDetected: null,
      checkerboardDetected: cues.checkerboardDetected,
      structureState: cues.structureState,
      ocrRawText,
      parsedStamp,
    });
  }

  const prodMeta =
    targetKind === 'product'
      ? inferProductSuggestions(ocrRawText, file.name || '', [], cues.aspectHint, {
          shapeAspectRatio: cues.shapeAspectRatio,
          foregroundPx: cues.foregroundPx,
          imageQualityOk: cues.imageQualityOk,
        })
      : null;

  const detectedAngle = inferDetectedViewAngle(cues, targetKind, file.name || '', viewId);
  const viewIdentificationSummary =
    targetKind === 'product'
      ? `${detectedAngle.label}${prodMeta?.categoryLabel ? ` · ${prodMeta.categoryLabel}` : ''}${cues.aspectHint ? ` · ${cues.aspectHint}` : ''}`
      : `${detectedAngle.label} (${cues.structureState === 'open' ? 'open interior visible' : cues.structureState === 'closed' ? 'closed exterior' : 'box structure'})`;

  if (cues.edgeClipped) {
    return finalizeView({
      viewId,
      valid: false,
      photoAccepted: true,
      measurementReliable: false,
      rejectedReason: 'cropped',
      errorMessage:
        'The object is partially outside the frame (cropped at the border). Photo accepted — please upload another angle if possible, or enter dimensions manually.',
      previewDataUrl,
      foregroundPx: cues.foregroundPx,
      edgeClipped: true,
      imageQualityOk: cues.imageQualityOk,
      calibrationDetected: null,
      checkerboardDetected: cues.checkerboardDetected,
      structureState: cues.structureState,
      ocrRawText,
      parsedStamp,
      viewIdentificationSummary,
      detectedViewRole: detectedAngle.role,
      detectedViewLabel: detectedAngle.label,
      measuredPlaneCm: null,
      ...(prodMeta
        ? {
            categoryHint: prodMeta.category,
            suggestedName: prodMeta.suggestedName,
            suggestedFragile: prodMeta.suggestedFragile,
            suggestedKeepUpright: prodMeta.suggestedKeepUpright,
          }
        : {}),
    });
  }

  const viewMatchedSpec: CapturedViewAnalysis['matchedSpec'] =
    targetKind === 'product' &&
    prodMeta?.estimatedDimensions &&
    (prodMeta.measurementMethod === 'verified-model' || prodMeta.measurementMethod === 'printed-spec')
      ? {
          name: prodMeta.suggestedName || 'Measured Product',
          lengthCm: Number(fromMm(toMm(prodMeta.estimatedDimensions.length, prodMeta.estimatedDimensions.unit), 'cm').toFixed(1)),
          widthCm: Number(fromMm(toMm(prodMeta.estimatedDimensions.width, prodMeta.estimatedDimensions.unit), 'cm').toFixed(1)),
          heightCm: Number(fromMm(toMm(prodMeta.estimatedDimensions.height, prodMeta.estimatedDimensions.unit), 'cm').toFixed(1)),
          source: prodMeta.measurementMethod,
        }
      : targetKind === 'box' && parsedStamp.length && parsedStamp.width && parsedStamp.height
        ? {
            name: 'Printed Carton Specification',
            lengthCm: Number(fromMm(toMm(parsedStamp.length, parsedStamp.unit ?? 'cm'), 'cm').toFixed(1)),
            widthCm: Number(fromMm(toMm(parsedStamp.width, parsedStamp.unit ?? 'cm'), 'cm').toFixed(1)),
            heightCm: Number(fromMm(toMm(parsedStamp.height, parsedStamp.unit ?? 'cm'), 'cm').toFixed(1)),
            source: 'printed-spec',
            ...(parsedStamp.dimensionBasisHint ? { dimensionBasis: parsedStamp.dimensionBasisHint } : {}),
          }
        : null;

  const markerCheck = evaluateMarkerAgainstRefSpec({
    refSpec,
    markerKind: rawMarkerKind,
    basePixelsPerCm: rawPixelsPerCmBase,
    markerRectSpanPx: rawMarkerRectSpanPx,
    markerLabel: cues.calibrationDetected?.label,
    skewPct: cues.calibrationDetected?.skewPct,
    solidity: cues.calibrationDetected?.solidity,
    markerClipped: cues.calibrationDetected?.markerClipped,
    diagnostic: cues.calibrationDiagnostic ?? null,
  });

  if (!markerCheck.valid || !markerCheck.calibrated) {
    const missingRefMsg =
      markerCheck.rejectedReason === 'missing-reference' &&
      markerCheck.errorMessage &&
      !/^Photo accepted/i.test(markerCheck.errorMessage)
        ? `Photo accepted, but physical scale information is missing. ${markerCheck.errorMessage}`
        : markerCheck.errorMessage;
    return finalizeView({
      viewId,
      valid: false,
      photoAccepted: true,
      measurementReliable: false,
      rejectedReason: markerCheck.rejectedReason,
      errorMessage: missingRefMsg,
      previewDataUrl,
      foregroundPx: cues.foregroundPx,
      edgeClipped: false,
      imageQualityOk: cues.imageQualityOk,
      calibrationDetected: null,
      checkerboardDetected: cues.checkerboardDetected,
      structureState: cues.structureState,
      ocrRawText,
      parsedStamp,
      viewIdentificationSummary,
      detectedViewRole: detectedAngle.role,
      detectedViewLabel: detectedAngle.label,
      measuredPlaneCm: null,
      ...(viewMatchedSpec ? { matchedSpec: viewMatchedSpec } : {}),
      ...(prodMeta
        ? {
            categoryHint: prodMeta.category,
            suggestedName: prodMeta.suggestedName,
            suggestedFragile: prodMeta.suggestedFragile,
            suggestedKeepUpright: prodMeta.suggestedKeepUpright,
          }
        : {}),
    });
  }

  const calibrated = markerCheck.calibrated;
  const measuredPlaneCm =
    cues.foregroundPx && calibrated.pixelsPerCm > 0
      ? {
          widthCm: Number((cues.foregroundPx.width / calibrated.pixelsPerCm).toFixed(1)),
          heightCm: Number((cues.foregroundPx.height / calibrated.pixelsPerCm).toFixed(1)),
        }
      : null;

  // Enforce open interior strictly when requested by caller
  if (
    options?.requireOpenInterior &&
    targetKind === 'box' &&
    viewId === 'top' &&
    cues.structureState === 'closed' &&
    parsedStamp.length === null
  ) {
    return finalizeView({
      viewId,
      valid: false,
      photoAccepted: true,
      measurementReliable: false,
      rejectedReason: 'closed-interior',
      errorMessage:
        'Top/Interior box view appears closed. Open the box flaps to show the interior for internal dimension measurement, or enter dimensions manually.',
      previewDataUrl,
      foregroundPx: cues.foregroundPx,
      edgeClipped: false,
      imageQualityOk: cues.imageQualityOk,
      calibrationDetected: calibrated,
      checkerboardDetected: cues.checkerboardDetected,
      structureState: cues.structureState,
      ocrRawText,
      parsedStamp,
      viewIdentificationSummary,
      detectedViewRole: detectedAngle.role,
      detectedViewLabel: detectedAngle.label,
      measuredPlaneCm,
    });
  }

  return finalizeView({
    viewId,
    valid: true,
    photoAccepted: true,
    measurementReliable: true,
    rejectedReason: null,
    errorMessage: null,
    previewDataUrl,
    foregroundPx: cues.foregroundPx,
    edgeClipped: false,
    imageQualityOk: cues.imageQualityOk,
    calibrationDetected: calibrated,
    checkerboardDetected: cues.checkerboardDetected,
    structureState: cues.structureState,
    ocrRawText,
    parsedStamp,
    viewIdentificationSummary,
    detectedViewRole: detectedAngle.role,
    detectedViewLabel: detectedAngle.label,
    measuredPlaneCm,
    ...(viewMatchedSpec ? { matchedSpec: viewMatchedSpec } : {}),
    ...(prodMeta
      ? {
          categoryHint: prodMeta.category,
          suggestedName: prodMeta.suggestedName,
          suggestedFragile: prodMeta.suggestedFragile,
          suggestedKeepUpright: prodMeta.suggestedKeepUpright,
        }
      : {}),
  });
}

/**
 * Re-evaluates planar calibration rules for an already-decoded view when CalibrationReferenceSpec changes,
 * without reusing stale pixels/cm or bypassing image-type/crop/tilt/closed-interior checks.
 */
export function recalibrateCaptureView(
  view: CapturedViewAnalysis,
  targetKind: 'product' | 'box',
  refSpec: CalibrationReferenceSpec
): CapturedViewAnalysis {
  const calInputFp = computeCalibrationInputFingerprint(refSpec);
  const imgFp =
    view.imageFingerprint ??
    computeFingerprint(`${targetKind}|${view.viewId}|${view.previewDataUrl}`);
  const makeCalVersion = (suffix: string) =>
    `cal-${computeFingerprint(`${imgFp}|${calInputFp}|${suffix}`)}`;

  // Non-calibration rejections cannot be rescued simply by changing refSpec
  if (
    !view.valid &&
    view.rejectedReason &&
    view.rejectedReason !== 'invalid-calibration' &&
    view.rejectedReason !== 'missing-reference'
  ) {
    return {
      ...view,
      imageFingerprint: imgFp,
      calibrationInputFingerprint: calInputFp,
      calibrationVersion: makeCalVersion(view.rejectedReason),
    };
  }

  const markerCheck = evaluateMarkerAgainstRefSpec({
    refSpec,
    markerKind: view.rawMarkerKind ?? view.calibrationDetected?.kind ?? null,
    basePixelsPerCm: view.rawPixelsPerCmBase ?? view.calibrationDetected?.pixelsPerCm ?? null,
    markerRectSpanPx: view.rawMarkerRectSpanPx ?? null,
    markerLabel: view.calibrationDetected?.label,
    skewPct: view.calibrationDetected?.skewPct,
    solidity: view.calibrationDetected?.solidity,
  });

  if (!markerCheck.valid || !markerCheck.calibrated) {
    return {
      ...view,
      valid: false,
      photoAccepted: isStageAPhotoAccepted(view),
      measurementReliable: false,
      rejectedReason: markerCheck.rejectedReason,
      errorMessage: markerCheck.errorMessage,
      calibrationDetected: null,
      measuredPlaneCm: null,
      imageFingerprint: imgFp,
      calibrationInputFingerprint: calInputFp,
      calibrationVersion: makeCalVersion(markerCheck.rejectedReason ?? 'invalid-calibration'),
    };
  }

  const nextCal = markerCheck.calibrated;
  const nextPlaneCm =
    view.foregroundPx && nextCal.pixelsPerCm > 0
      ? {
          widthCm: Number((view.foregroundPx.width / nextCal.pixelsPerCm).toFixed(1)),
          heightCm: Number((view.foregroundPx.height / nextCal.pixelsPerCm).toFixed(1)),
        }
      : null;

  return {
    ...view,
    valid: true,
    photoAccepted: true,
    measurementReliable: true,
    rejectedReason: null,
    errorMessage: null,
    calibrationDetected: nextCal,
    measuredPlaneCm: nextPlaneCm,
    imageFingerprint: imgFp,
    calibrationInputFingerprint: calInputFp,
    calibrationVersion: makeCalVersion(String(nextCal.pixelsPerCm)),
  };
}

function buildLineageRecord(
  views: Partial<Record<CaptureViewId, CapturedViewAnalysis>>,
  options: {
    targetKind: 'product' | 'box';
    targetId?: string;
    materialType?: MaterialType;
    establishedWallThicknessMm?: number | null;
    refSpec?: CalibrationReferenceSpec;
    reusedViewIds?: CaptureViewId[];
    recomputedViewIds?: CaptureViewId[];
    invalidatedAt?: string | null;
  },
  reconstructionStatus: DimensionSourceStatus,
  dimensionsCm: { length: number; width: number; height: number } | null
): MeasurementLineage {
  const orderedIds: CaptureViewId[] = ['front', 'side', 'top', 'angled'];
  const presentIds = orderedIds.filter((id) => Boolean(views[id]));
  const viewFpSignature = presentIds
    .map((id) => {
      const v = views[id]!;
      const fp = v.imageFingerprint ?? computeFingerprint(v.previewDataUrl);
      return `${id}:${fp}:${v.valid ? '1' : '0'}`;
    })
    .join('|');
  const calFpSignature = presentIds
    .map((id) => {
      const v = views[id]!;
      return `${id}:${v.calibrationVersion ?? computeFingerprint(String(v.calibrationDetected?.pixelsPerCm ?? 0))}`;
    })
    .join('|');
  const refSig = options.refSpec ? computeCalibrationInputFingerprint(options.refSpec) : 'default-ref';
  const targetId = options.targetId || (options.targetKind === 'box' ? 'box-draft' : 'product-draft');

  const imageSetVersion = `img-${computeFingerprint(`${options.targetKind}|${targetId}|${viewFpSignature || 'empty'}`)}`;
  const calibrationVersion = `cal-${computeFingerprint(`${imageSetVersion}|${refSig}|${calFpSignature || 'none'}`)}`;
  const reconstructionVersion = `rec-${computeFingerprint(
    `${calibrationVersion}|${options.materialType ?? ''}|${options.establishedWallThicknessMm ?? ''}|${dimensionsCm ? `${dimensionsCm.length}x${dimensionsCm.width}x${dimensionsCm.height}` : 'none'}`
  )}`;

  const anyHardInvalid = presentIds.some(
    (id) =>
      !views[id]?.valid &&
      views[id]?.rejectedReason !== 'missing-reference' &&
      views[id]?.rejectedReason !== 'invalid-calibration'
  );
  const processingStatus: PipelineProcessingStatus =
    presentIds.length === 0
      ? 'invalidated'
      : anyHardInvalid || !dimensionsCm || reconstructionStatus === 'insufficient-data'
        ? 'failed'
        : 'valid';

  const measurementResultVersion =
    processingStatus === 'valid'
      ? `meas-${computeFingerprint(`${reconstructionVersion}|${reconstructionStatus}`)}`
      : `inv-${computeFingerprint(`${reconstructionVersion}|${processingStatus}`)}`;

  return {
    targetKind: options.targetKind,
    targetId,
    imageSetVersion,
    calibrationVersion,
    reconstructionVersion,
    measurementResultVersion,
    processingStatus,
    reusedViewIds: options.reusedViewIds ?? [],
    recomputedViewIds: options.recomputedViewIds ?? presentIds,
    invalidatedAt: options.invalidatedAt ?? (processingStatus !== 'valid' ? new Date().toISOString() : null),
  };
}

/**
 * Diffs previous vs next capture views and reference config, selectively reuses provably unchanged
 * view calibration results, invalidates dependent reconstruction outputs, and runs multi-view synthesis.
 */
export function reprocessMeasurementViews(params: {
  targetKind: 'product' | 'box';
  targetId: string;
  previousViews: Partial<Record<CaptureViewId, CapturedViewAnalysis>>;
  nextViews: Partial<Record<CaptureViewId, CapturedViewAnalysis>>;
  refSpec: CalibrationReferenceSpec;
  materialType?: MaterialType;
  establishedWallThicknessMm?: number | null;
  previousResult?: MultiViewReconstructionResult | null;
  changedViewIds?: CaptureViewId[];
}): {
  views: Partial<Record<CaptureViewId, CapturedViewAnalysis>>;
  reconstruction: MultiViewReconstructionResult | null;
} {
  const orderedIds: CaptureViewId[] = ['front', 'side', 'top', 'angled'];
  const nextRefFp = computeCalibrationInputFingerprint(params.refSpec);
  const resolvedViews: Partial<Record<CaptureViewId, CapturedViewAnalysis>> = {};
  const reusedViewIds: CaptureViewId[] = [];
  const recomputedViewIds: CaptureViewId[] = [];
  const explicitChanged = new Set(params.changedViewIds ?? []);

  for (const id of orderedIds) {
    const candidate = params.nextViews[id];
    if (!candidate) {
      if (params.previousViews[id]) {
        recomputedViewIds.push(id);
      }
      continue;
    }
    const prev = params.previousViews[id];
    const sameImage =
      Boolean(prev) &&
      !explicitChanged.has(id) &&
      (prev?.imageFingerprint ?? prev?.previewDataUrl) ===
        (candidate.imageFingerprint ?? candidate.previewDataUrl);
    const sameRef = (candidate.calibrationInputFingerprint ?? '') === nextRefFp;

    if (sameImage && sameRef) {
      resolvedViews[id] = candidate;
      reusedViewIds.push(id);
    } else if (!sameRef) {
      resolvedViews[id] = recalibrateCaptureView(candidate, params.targetKind, params.refSpec);
      recomputedViewIds.push(id);
    } else {
      resolvedViews[id] = candidate;
      recomputedViewIds.push(id);
    }
  }

  if (Object.keys(resolvedViews).length === 0) {
    return { views: resolvedViews, reconstruction: null };
  }

  const invalidatedAt =
    recomputedViewIds.length > 0 || !params.previousResult
      ? new Date().toISOString()
      : params.previousResult?.lineage?.invalidatedAt ?? null;

  const reconstruction = solveMultiViewReconstruction(resolvedViews, {
    targetKind: params.targetKind,
    materialType: params.materialType,
    establishedWallThicknessMm: params.establishedWallThicknessMm,
    targetId: params.targetId,
    refSpec: params.refSpec,
    reusedViewIds,
    recomputedViewIds,
    invalidatedAt,
  });

  return {
    views: resolvedViews,
    reconstruction,
  };
}

/**
 * Combines 1–4 calibrated views using flexible orthogonal axis matching:
 * - 1 valid calibrated view: computes visible 2D plane dimensions honestly (partialDimensionsCm),
 *   reports Insufficient Data for missing depth without fabricating a 3rd axis.
 * - 2 valid calibrated views: matches shared perpendicular axis (<= 25% error) to estimate L x W x H.
 * - 3–4 valid calibrated views: validates all 3 shared axis pairs, deducts box walls when applicable,
 *   and reports honest status ('verified' only if full camera intrinsics/6-DoF are validated, else 'estimated').
 */
export function solveMultiViewReconstruction(
  views: Partial<Record<CaptureViewId, CapturedViewAnalysis>>,
  options: {
    targetKind: 'product' | 'box';
    materialType?: MaterialType;
    establishedWallThicknessMm?: number | null;
    targetId?: string;
    refSpec?: CalibrationReferenceSpec;
    reusedViewIds?: CaptureViewId[];
    recomputedViewIds?: CaptureViewId[];
    invalidatedAt?: string | null;
  }
): MultiViewReconstructionResult {
  const isBox = options.targetKind === 'box';
  const orderedIds: CaptureViewId[] = ['front', 'side', 'top', 'angled'];
  const presentViews = orderedIds
    .map((id) => views[id])
    .filter((v): v is CapturedViewAnalysis => Boolean(v));
  const stageARejectedViews = presentViews.filter((v) => !isStageAPhotoAccepted(v));
  const stageAccepted = presentViews.length > 0 && stageARejectedViews.length === 0;
  const validViews = presentViews.filter(
    (v) => Boolean(v.valid && v.foregroundPx && v.calibrationDetected)
  );
  const hardInvalidViews = presentViews.filter(
    (v) =>
      !v.valid &&
      v.rejectedReason !== 'missing-reference' &&
      v.rejectedReason !== 'invalid-calibration'
  );
  const missingRefViews = presentViews.filter(
    (v) =>
      isStageAPhotoAccepted(v) &&
      !v.valid &&
      (v.rejectedReason === 'missing-reference' || v.rejectedReason === 'invalid-calibration')
  );

  if (stageARejectedViews.length > 0) {
    const lineage = buildLineageRecord(views, options, 'insufficient-data', null);
    const firstErr = stageARejectedViews[0]?.errorMessage ?? 'An uploaded photo could not be analyzed.';
    return {
      status: 'insufficient-data',
      photoAccepted: false,
      stageAMessage: `${stageARejectedViews.length} uploaded photo${stageARejectedViews.length === 1 ? '' : 's'} need replacement or adjustment`,
      dimensionsCm: null,
      partialDimensionsCm: null,
      isInternalBox: isBox,
      wallDeductionMm: 0,
      crossViewDiscrepancyPct: null,
      cameraCalibrated: false,
      missingViews: stageARejectedViews.map((v) => v.viewId),
      summaryMessage: `${stageARejectedViews.length} uploaded photo${stageARejectedViews.length === 1 ? '' : 's'} need attention.`,
      cautionMessage: firstErr,
      lineage,
    };
  }

  if (hardInvalidViews.length > 0) {
    const lineage = buildLineageRecord(views, options, 'insufficient-data', null);
    const firstErr =
      hardInvalidViews[0]?.errorMessage ??
      'Photo accepted, but additional measurement angles or reference scale are needed.';
    return {
      status: 'insufficient-data',
      photoAccepted: true,
      stageAMessage: 'Photo Accepted · Analysis Completed',
      dimensionsCm: null,
      partialDimensionsCm: null,
      isInternalBox: isBox,
      wallDeductionMm: 0,
      crossViewDiscrepancyPct: null,
      cameraCalibrated: false,
      missingViews: hardInvalidViews.map((v) => v.viewId),
      summaryMessage: 'Needs More Information · Measurement incomplete',
      cautionMessage: firstErr,
      lineage,
    };
  }

  const specView =
    validViews.length <= 1
      ? presentViews.find((v) => isStageAPhotoAccepted(v) && Boolean(v.matchedSpec))
      : undefined;
  if (specView?.matchedSpec) {
    const ms = specView.matchedSpec;
    if (isBox) {
      const parsedMat = presentViews.map((v) => v.parsedStamp.materialHint).find(Boolean) ?? null;
      const wallMm =
        options.establishedWallThicknessMm ??
        (parsedMat
          ? getWallThicknessMm(parsedMat)
          : options.materialType
            ? MATERIAL_PRESETS_SAFE_DEFAULTS[options.materialType].wall
            : MATERIAL_PRESETS_SAFE_DEFAULTS['single-wall'].wall);
      const deductWalls = ms.dimensionBasis !== 'internal';
      const wallDeductionMm = deductWalls ? wallMm * 2 : 0;
      const wallCm = wallDeductionMm / 10;
      const sortedBox = [
        Math.max(0.5, ms.lengthCm - wallCm),
        Math.max(0.5, ms.widthCm - wallCm),
        Math.max(0.5, ms.heightCm - wallCm),
      ]
        .map((n) => Number(n.toFixed(1)))
        .sort((a, b) => b - a);
      const boxDims = { length: sortedBox[0], width: sortedBox[1], height: sortedBox[2] };
      const boxStatus: DimensionSourceStatus =
        ms.dimensionBasis === 'internal' ? 'verified' : 'estimated';
      const lineage = buildLineageRecord(views, options, boxStatus, boxDims);
      return {
        status: boxStatus,
        photoAccepted: stageAccepted,
        stageAMessage: 'Photo Accepted · Analysis Completed',
        dimensionsCm: boxDims,
        partialDimensionsCm: null,
        isInternalBox: true,
        wallDeductionMm,
        crossViewDiscrepancyPct: null,
        cameraCalibrated: false,
        missingViews: [],
        lineage,
        summaryMessage:
          ms.dimensionBasis === 'internal'
            ? `Printed internal box dimensions: ${boxDims.length} × ${boxDims.width} × ${boxDims.height} cm.`
            : `Estimated internal box space: ${boxDims.length} × ${boxDims.width} × ${boxDims.height} cm (−${wallDeductionMm} mm walls from carton label).`,
        cautionMessage:
          ms.dimensionBasis === 'internal'
            ? 'Read internal box dimensions from printed carton stamp. Confirm actual fit clearance below.'
            : ms.dimensionBasis === 'external'
              ? `Converted printed external dimensions to usable internal space (−${wallDeductionMm} mm wall thickness). Confirm actual wall thickness below.`
              : `Printed carton label read (${ms.lengthCm} × ${ms.widthCm} × ${ms.heightCm} cm) and converted with −${wallDeductionMm} mm wall allowance — confirm whether printed label is internal or external.`,
      };
    }

    const sortedProd = [ms.lengthCm, ms.widthCm, ms.heightCm]
      .map((n) => Number(n.toFixed(1)))
      .sort((a, b) => b - a);
    const prodDims = { length: sortedProd[0], width: sortedProd[1], height: sortedProd[2] };
    const lineage = buildLineageRecord(views, options, 'verified', prodDims);
    return {
      status: 'verified',
      photoAccepted: stageAccepted,
      stageAMessage: 'Photo Accepted · Analysis Completed',
      dimensionsCm: prodDims,
      partialDimensionsCm: null,
      isInternalBox: false,
      wallDeductionMm: 0,
      crossViewDiscrepancyPct: null,
      cameraCalibrated: false,
      missingViews: [],
      lineage,
      summaryMessage:
        ms.source === 'verified-model'
          ? `Verified model spec (${ms.name}): ${prodDims.length} × ${prodDims.width} × ${prodDims.height} cm.`
          : `Printed product label: ${prodDims.length} × ${prodDims.width} × ${prodDims.height} cm.`,
      cautionMessage:
        ms.source === 'verified-model'
          ? `Loaded verified manufacturer dimensions for ${ms.name} — adjust if item includes outer retail packaging.`
          : 'Dimensions read from printed specification on packaging — confirm before optimizing.',
    };
  }

  if (validViews.length === 0) {

    const lineage = buildLineageRecord(views, options, 'insufficient-data', null);
    if (missingRefViews.length > 0) {
      const refLabel =
        options.refSpec?.label ?? 'Credit/Debit/ID Card, A4 Sheet, Physical Ruler, or Checkerboard';
      const hasUncertainCal = missingRefViews.some(
        (v) => v.rejectedReason === 'invalid-calibration'
      );
      return {
        status: 'insufficient-data',
        photoAccepted: stageAccepted,
        stageAMessage: 'Photo Accepted · Analysis Completed',
        dimensionsCm: null,
        partialDimensionsCm: null,
        isInternalBox: isBox,
        wallDeductionMm: 0,
        crossViewDiscrepancyPct: null,
        cameraCalibrated: false,
        missingViews: missingRefViews.map((v) => v.viewId),
        summaryMessage: hasUncertainCal
          ? 'Needs More Information · Calibration unavailable from photo'
          : 'Needs More Information · Add a known-size reference or enter dimensions',
        cautionMessage: hasUncertainCal
          ? `Photo accepted and usable, but reference calibration is unavailable (${missingRefViews[0]?.errorMessage ?? 'marker could not be validated'}). Add a clear ${refLabel} beside the item or enter dimensions manually below.`
          : `Photo accepted and object identified, but physical scale information (${refLabel}) is missing. Upload another useful view with the reference beside the item or enter dimensions manually below.`,
        lineage,
      };
    }
    return {
      status: 'insufficient-data',
      photoAccepted: false,
      dimensionsCm: null,
      partialDimensionsCm: null,
      isInternalBox: isBox,
      wallDeductionMm: 0,
      crossViewDiscrepancyPct: null,
      cameraCalibrated: false,
      missingViews: ['front'],
      summaryMessage: 'Upload 1–4 calibrated photos to estimate dimensions.',
      cautionMessage: isBox
        ? 'Upload a calibrated box photo with the reference visible, or enter dimensions manually below.'
        : 'Upload a calibrated product photo with the reference visible, or enter dimensions manually below.',
      lineage,
    };
  }

  // Case 1: 1 valid calibrated view -> compute 2 visible axes honestly; never fabricate depth or reuse scale on uncalibrated photos
  if (validViews.length === 1) {
    const single = validViews[0];
    const extW = single.foregroundPx!.width / single.calibrationDetected!.pixelsPerCm;
    const extH = single.foregroundPx!.height / single.calibrationDetected!.pixelsPerCm;
    if (!Number.isFinite(extW) || !Number.isFinite(extH) || extW <= 0 || extH <= 0) {
      const lineage = buildLineageRecord(views, options, 'insufficient-data', null);
      return {
        status: 'insufficient-data',
        dimensionsCm: null,
        partialDimensionsCm: null,
        isInternalBox: isBox,
        wallDeductionMm: 0,
        crossViewDiscrepancyPct: null,
        cameraCalibrated: false,
        missingViews: [],
        summaryMessage: 'Dimension calculation returned invalid values.',
        cautionMessage:
          'Scale could not be established reliably from this photo. Check clarity and reference placement.',
        lineage,
      };
    }

    const parsedMatSingle = single.parsedStamp.materialHint ?? null;
    const wallMmSingle = isBox
      ? options.establishedWallThicknessMm ??
        (parsedMatSingle
          ? getWallThicknessMm(parsedMatSingle)
          : options.materialType
            ? MATERIAL_PRESETS_SAFE_DEFAULTS[options.materialType].wall
            : MATERIAL_PRESETS_SAFE_DEFAULTS['single-wall'].wall)
      : 0;
    const wallDeductionSingleMm = isBox ? wallMmSingle * 2 : 0;
    const wallCmSingle = wallDeductionSingleMm / 10;
    const wSingle = isBox ? Math.max(0.5, extW - wallCmSingle) : extW;
    const hSingle = isBox ? Math.max(0.5, extH - wallCmSingle) : extH;

    const major = Number(Math.max(wSingle, hSingle).toFixed(1));
    const minor = Number(Math.min(wSingle, hSingle).toFixed(1));
    const isBottleOrTall =
      !isBox &&
      (single.categoryHint === 'drinkware' || major / Math.max(0.1, minor) >= 1.8);
    const missingRefNote =
      missingRefViews.length > 0
        ? ` ${missingRefViews.map((v) => v.detectedViewLabel || v.viewId).join(', ')} lacked a scale reference (one photo's reference cannot calibrate another separate photo)—place a reference there too or enter depth manually.`
        : '';
    const note = isBox
      ? `Single photo measured ${major} × ${minor} cm internal axes (−${wallDeductionSingleMm} mm walls). Hidden depth requires a perpendicular view with a reference (or enter the 3rd internal dimension manually).${missingRefNote}`
      : isBottleOrTall
        ? `Visible height & width measured (${major} × ${minor} cm); hidden depth cannot be verified from a single side photo without a top/perpendicular calibrated photo (or enter depth manually).${missingRefNote}`
        : `Single photo measured ${major} × ${minor} cm on the visible plane. Hidden depth cannot be inferred from one 2D photo — add 1 perpendicular photo with the reference or enter depth manually.${missingRefNote}`;

    const lineage = buildLineageRecord(views, options, 'insufficient-data', null);
    return {
      status: 'insufficient-data',
      photoAccepted: true,
      stageAMessage: 'Photo Accepted · Analysis Completed',
      dimensionsCm: null,
      partialDimensionsCm: { axis1Cm: major, axis2Cm: minor, axis3Cm: null, note },
      isInternalBox: isBox,
      wallDeductionMm: wallDeductionSingleMm,
      crossViewDiscrepancyPct: null,
      cameraCalibrated: Boolean(single.calibrationDetected?.cameraCalibrated),
      missingViews:
        missingRefViews.length > 0 ? missingRefViews.map((v) => v.viewId) : ['side'],
      summaryMessage:
        missingRefViews.length > 0
          ? `Visible 2D plane: ${major} × ${minor} cm · ${missingRefViews.length} view missing reference`
          : `Visible 2D plane: ${major} × ${minor} cm (missing depth axis).`,
      cautionMessage: note,
      lineage,
    };
  }

  const extractDims = (v: CapturedViewAnalysis) => ({
    w: v.foregroundPx!.width / v.calibrationDetected!.pixelsPerCm,
    h: v.foregroundPx!.height / v.calibrationDetected!.pixelsPerCm,
  });

  for (const v of validViews) {
    const { w, h } = extractDims(v);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
      const lineage = buildLineageRecord(views, options, 'insufficient-data', null);
      return {
        status: 'insufficient-data',
        dimensionsCm: null,
        partialDimensionsCm: null,
        isInternalBox: isBox,
        wallDeductionMm: 0,
        crossViewDiscrepancyPct: null,
        cameraCalibrated: false,
        missingViews: [],
        summaryMessage: 'Dimension calculation returned invalid values.',
        cautionMessage:
          'Scale could not be established reliably from the uploaded views. Retake photos with the calibration reference clear and flat.',
        lineage,
      };
    }
  }

  const applyWallAndFinalize = (
    rawAxes: [number, number, number],
    maxErrPct: number,
    usedViews: CapturedViewAnalysis[]
  ): MultiViewReconstructionResult => {
    const hasOpenInterior = usedViews.some((v) => v.structureState === 'open');
    const parsedMaterial =
      usedViews.map((v) => v.parsedStamp.materialHint).find(Boolean) ?? null;
    const wallMmPerWall =
      options.establishedWallThicknessMm ??
      (parsedMaterial
        ? getWallThicknessMm(parsedMaterial)
        : options.materialType
          ? MATERIAL_PRESETS_SAFE_DEFAULTS[options.materialType].wall
          : null);

    let finalDims = [...rawAxes];
    let wallDeductionMm = 0;
    let wallUncertain = false;

    if (isBox) {
      const appliedWallMm = wallMmPerWall ?? MATERIAL_PRESETS_SAFE_DEFAULTS['single-wall'].wall;
      wallDeductionMm = appliedWallMm * 2;
      const wallCm = wallDeductionMm / 10;
      finalDims = finalDims.map((v) => Math.max(0.5, v - wallCm));
      wallUncertain = wallMmPerWall === null;
    }

    const sorted = finalDims
      .map((v) => Number(v.toFixed(1)))
      .sort((a, b) => b - a);

    const allCameraCalibrated = usedViews.every((v) =>
      Boolean(v.calibrationDetected?.cameraCalibrated)
    );
    const status: DimensionSourceStatus =
      allCameraCalibrated && maxErrPct <= 12 && !wallUncertain ? 'verified' : 'estimated';

    const dimsOut = { length: sorted[0], width: sorted[1], height: sorted[2] };
    const lineage = buildLineageRecord(views, options, status, dimsOut);

    const baseCaution =
      status === 'verified'
        ? 'Camera intrinsics, 6-DoF pose, and multi-view consistency verified.'
        : !allCameraCalibrated
          ? `Estimated via ${validViews.length}-photo planar calibration (${maxErrPct}% cross-view variance)${isBox && !hasOpenInterior ? ' without an open-interior view (wall deduction assumed from material preset)' : ''}. Camera intrinsics are unavailable in-browser — confirm dimensions below.`
          : wallUncertain
            ? `Estimated internal space using standard ${wallDeductionMm} mm single-wall allowance. Select cardboard grade to confirm wall thickness.`
            : `Moderate perspective/scale variance (${maxErrPct}%). Retake views parallel to the reference plane for tighter consistency.`;
    const excludedNote =
      missingRefViews.length > 0
        ? ` Note: ${missingRefViews.length} photo (${missingRefViews.map((v) => v.detectedViewLabel || v.viewId).join(', ')}) lacked a scale reference and was excluded rather than assuming another photo's scale.`
        : '';

    return {
      status,
      photoAccepted: true,
      stageAMessage: 'Photo Accepted · Analysis Completed',
      dimensionsCm: dimsOut,
      partialDimensionsCm: null,
      isInternalBox: isBox,
      wallDeductionMm,
      crossViewDiscrepancyPct: maxErrPct,
      cameraCalibrated: allCameraCalibrated,
      missingViews: missingRefViews.map((v) => v.viewId),
      lineage,
      summaryMessage: isBox
        ? `Internal box dimensions: ${sorted[0]} × ${sorted[1]} × ${sorted[2]} cm (−${wallDeductionMm} mm walls, ${maxErrPct}% variance, ${validViews.length} views).`
        : `Product dimensions: ${sorted[0]} × ${sorted[1]} × ${sorted[2]} cm (${maxErrPct}% variance, ${validViews.length} views).`,
      cautionMessage: `${baseCaution}${excludedNote}`,
    };
  };

  // Case 2: Exactly 2 valid calibrated photos -> pair across best shared perpendicular axis
  if (validViews.length === 2) {
    const [v1, v2] = validViews;
    if (v1.imageFingerprint && v2.imageFingerprint && v1.imageFingerprint === v2.imageFingerprint) {
      const lineage = buildLineageRecord(views, options, 'insufficient-data', null);
      return {
        status: 'insufficient-data',
        photoAccepted: true,
        stageAMessage: 'Photo Accepted · Analysis Completed',
        dimensionsCm: null,
        partialDimensionsCm: null,
        isInternalBox: isBox,
        wallDeductionMm: 0,
        crossViewDiscrepancyPct: null,
        cameraCalibrated: false,
        missingViews: ['side'],
        summaryMessage: 'Duplicate photo detected across both uploads.',
        cautionMessage:
          'Upload a different perpendicular angle (e.g., side or top view beside the reference) to establish the 3rd dimension.',
        lineage,
      };
    }

    const d1 = extractDims(v1);
    const d2 = extractDims(v2);
    const hypotheses: Array<{ err: number; dims: [number, number, number] }> = [
      {
        err: Math.abs(d1.h - d2.h) / Math.max(0.1, d1.h, d2.h),
        dims: [d1.w, (d1.h + d2.h) / 2, d2.w],
      },
      {
        err: Math.abs(d1.w - d2.w) / Math.max(0.1, d1.w, d2.w),
        dims: [(d1.w + d2.w) / 2, d1.h, d2.h],
      },
      {
        err: Math.abs(d1.h - d2.w) / Math.max(0.1, d1.h, d2.w),
        dims: [d1.w, (d1.h + d2.w) / 2, d2.h],
      },
      {
        err: Math.abs(d1.w - d2.h) / Math.max(0.1, d1.w, d2.h),
        dims: [(d1.w + d2.h) / 2, d1.h, d2.w],
      },
    ];
    hypotheses.sort((a, b) => a.err - b.err);
    const best = hypotheses[0];
    const bestErrPct = Math.round(best.err * 1000) / 10;

    if (bestErrPct > 25) {
      const lineage = buildLineageRecord(views, options, 'insufficient-data', null);
      return {
        status: 'insufficient-data',
        photoAccepted: true,
        stageAMessage: 'Photo Accepted · Analysis Completed',
        dimensionsCm: null,
        partialDimensionsCm: null,
        isInternalBox: isBox,
        wallDeductionMm: 0,
        crossViewDiscrepancyPct: bestErrPct,
        cameraCalibrated: false,
        missingViews: ['top'],
        summaryMessage: `2-view scale mismatch (${bestErrPct}% discrepancy).`,
        cautionMessage:
          'The two angles do not share a consistent axis at matching scale. Capture perpendicular front/side/top views with the reference card flat beside the object.',
        lineage,
      };
    }

    return applyWallAndFinalize(best.dims, bestErrPct, validViews);
  }

  // Case 3: 3 or 4 valid calibrated views -> prefer explicit front/side/top if aligned,
  // otherwise find the optimal orthogonal permutation across any uploaded angles.
  const evaluateTriplet = (
    vF: CapturedViewAnalysis,
    vS: CapturedViewAnalysis,
    vT: CapturedViewAnalysis
  ): { maxErrPct: number; dims: [number, number, number] } => {
    const f = extractDims(vF);
    const s = extractDims(vS);
    const t = extractDims(vT);
    const errH = Math.abs(f.h - s.h) / Math.max(0.1, f.h, s.h);
    const errW = Math.abs(f.w - t.w) / Math.max(0.1, f.w, t.w);
    const errD = Math.abs(s.w - t.h) / Math.max(0.1, s.w, t.h);
    return {
      maxErrPct: Math.round(Math.max(errH, errW, errD) * 1000) / 10,
      dims: [(f.w + t.w) / 2, (f.h + s.h) / 2, (s.w + t.h) / 2],
    };
  };

  let bestTriplet: { maxErrPct: number; dims: [number, number, number]; isPermuted: boolean } | null = null;
  if (
    views.front?.valid &&
    views.side?.valid &&
    views.top?.valid &&
    views.front.foregroundPx &&
    views.side.foregroundPx &&
    views.top.foregroundPx &&
    views.front.calibrationDetected &&
    views.side.calibrationDetected &&
    views.top.calibrationDetected
  ) {
    const direct = evaluateTriplet(views.front, views.side, views.top);
    if (direct.maxErrPct <= 25) {
      bestTriplet = { ...direct, isPermuted: false };
    }
  }

  // Only search view-order permutations when direct ordering did not align cleanly;
  // require tighter consistency (<= 18%) on reordered angles so mismatched objects are rejected.
  const allCameraCalibratedForDirect = validViews.every((v) =>
    Boolean(v.calibrationDetected?.cameraCalibrated)
  );
  if (!bestTriplet && !(allCameraCalibratedForDirect && views.front && views.side && views.top)) {
    for (let i = 0; i < validViews.length; i++) {
      for (let j = 0; j < validViews.length; j++) {
        if (j === i) continue;
        for (let k = 0; k < validViews.length; k++) {
          if (k === i || k === j) continue;
          const res = evaluateTriplet(validViews[i], validViews[j], validViews[k]);
          if (!bestTriplet || res.maxErrPct < bestTriplet.maxErrPct) {
            bestTriplet = { ...res, isPermuted: true };
          }
        }
      }
    }
  }

  const maxAllowedErrPct = bestTriplet?.isPermuted ? 18 : 25;
  if (!bestTriplet || bestTriplet.maxErrPct > maxAllowedErrPct) {
    const directFallbackErr =
      views.front?.valid &&
      views.side?.valid &&
      views.top?.valid &&
      views.front.foregroundPx &&
      views.side.foregroundPx &&
      views.top.foregroundPx &&
      views.front.calibrationDetected &&
      views.side.calibrationDetected &&
      views.top.calibrationDetected
        ? evaluateTriplet(views.front, views.side, views.top).maxErrPct
        : null;
    const errPct = directFallbackErr ?? (bestTriplet ? bestTriplet.maxErrPct : null);
    const lineage = buildLineageRecord(views, options, 'insufficient-data', null);
    return {
      status: 'insufficient-data',
      photoAccepted: true,
      stageAMessage: 'Photo Accepted · Analysis Completed',
      dimensionsCm: null,
      partialDimensionsCm: null,
      isInternalBox: isBox,
      wallDeductionMm: 0,
      crossViewDiscrepancyPct: errPct,
      cameraCalibrated: false,
      missingViews: ['angled'],
      summaryMessage: `Cross-view scale mismatch (${errPct ?? 0}% discrepancy).`,
      cautionMessage:
        'Views disagree beyond tolerance (different camera distance, reference off-plane, perspective tilt, or mismatched objects). Retake aligned views.',
      lineage,
    };
  }

  return applyWallAndFinalize(bestTriplet.dims, bestTriplet.maxErrPct, validViews);
}
