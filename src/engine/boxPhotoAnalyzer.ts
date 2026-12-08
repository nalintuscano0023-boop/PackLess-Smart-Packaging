import {
  BoxPhotoAnalysisResult,
  DimensionUnit,
  MaterialType,
  ParsedBoxStamp,
  PhotoAnalysisStatus,
  ProductCategoryId,
  ProductPhotoSuggestion,
  SavedProduct,
} from '../types/packaging';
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

function analyzeCanvasVisualCues(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number
): {
  cardboardToneDetected: boolean;
  boxShapeDetected: boolean;
  aspectHint: string | null;
} {
  const sampleW = Math.min(160, w);
  const sampleH = Math.min(160, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  const stepX = Math.max(1, Math.floor(w / sampleW));
  const stepY = Math.max(1, Math.floor(h / sampleH));

  let totalSamples = 0;
  let cardboardPixels = 0;
  let edgePixels = 0;
  let minEdgeX = w;
  let maxEdgeX = 0;
  let minEdgeY = h;
  let maxEdgeY = 0;

  for (let y = 1; y < h - 1; y += stepY) {
    for (let x = 1; x < w - 1; x += stepX) {
      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      totalSamples++;

      // Warm brown/kraft/cardboard tone heuristic
      const isWarmKraft =
        r >= 105 &&
        r <= 238 &&
        g >= 75 &&
        g <= 212 &&
        b >= 40 &&
        b <= 178 &&
        r > g + 6 &&
        g >= b + 4 &&
        r - b >= 18;

      if (isWarmKraft) cardboardPixels++;

      // Simple local gradient edge check
      const rightIdx = (y * w + (x + 1)) * 4;
      const downIdx = ((y + 1) * w + x) * 4;
      const lum = (r + g + b) / 3;
      const lumR = (data[rightIdx] + data[rightIdx + 1] + data[rightIdx + 2]) / 3;
      const lumD = (data[downIdx] + data[downIdx + 1] + data[downIdx + 2]) / 3;
      if (Math.abs(lum - lumR) + Math.abs(lum - lumD) > 36) {
        edgePixels++;
        if (x < minEdgeX) minEdgeX = x;
        if (x > maxEdgeX) maxEdgeX = x;
        if (y < minEdgeY) minEdgeY = y;
        if (y > maxEdgeY) maxEdgeY = y;
      }
    }
  }

  const cardboardRatio = totalSamples > 0 ? cardboardPixels / totalSamples : 0;
  const edgeRatio = totalSamples > 0 ? edgePixels / totalSamples : 0;
  const cardboardToneDetected = cardboardRatio >= 0.14;
  const boxShapeDetected = edgeRatio >= 0.03 && maxEdgeX > minEdgeX && maxEdgeY > minEdgeY;

  let aspectHint: string | null = null;
  if (boxShapeDetected) {
    const bw = maxEdgeX - minEdgeX;
    const bh = maxEdgeY - minEdgeY;
    const ratio = bw / Math.max(1, bh);
    if (ratio > 1.45) {
      aspectHint = 'Wide / flat profile on screen (perspective only)';
    } else if (ratio < 0.72) {
      aspectHint = 'Tall profile on screen (perspective only)';
    } else {
      aspectHint = 'Compact / cube-like profile on screen (perspective only)';
    }
  }

  return { cardboardToneDetected, boxShapeDetected, aspectHint };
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
  const { cardboardToneDetected, boxShapeDetected, aspectHint } = analyzeCanvasVisualCues(
    ctx,
    targetW,
    targetH
  );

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

  const parsed = parsePrintedBoxText(ocrRawText);
  const { status, summaryMessage, cautionMessage } = buildAnalysisMessages(
    parsed,
    cardboardToneDetected,
    boxShapeDetected,
    ocrSupported
  );

  return {
    status,
    previewDataUrl,
    imageWidthPx: targetW,
    imageHeightPx: targetH,
    compressedBytes: previewDataUrl.length,
    boxShapeDetected,
    cardboardToneDetected,
    aspectHint,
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
 * Pure deterministic product-suggestion helper from local OCR text, filename tokens,
 * and existing saved products. Never invents exact physical dimensions from an ordinary photo.
 */
export function inferProductSuggestions(
  rawText: string,
  fileName: string,
  savedProducts: SavedProduct[],
  aspectHint: string | null = null
): Omit<ProductPhotoSuggestion, 'previewDataUrl' | 'ocrRawText'> {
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

  // 3. Check if an actual printed packaging label has dimensions on it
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

  const confidenceNote = matchedSavedProduct
    ? `Matched your saved "${matchedSavedProduct.name}" (${matchedSavedProduct.length}×${matchedSavedProduct.width}×${matchedSavedProduct.height} ${matchedSavedProduct.dimensionUnit}) — reuse in 1 click without re-entering.`
    : matchedRule
      ? `Suggested category "${categoryLabel}" from photo/label cues (${suggestedFragile ? 'fragile protection recommended' : 'standard handling'}). Confirm or adjust below.`
      : 'Photo ready. Confirm product name and category details below.';

  const dimensionsWarning = hasPrintedDims
    ? `Printed dimensions (${parsed.length} × ${parsed.width} × ${parsed.height}${parsed.unit ? ` ${parsed.unit}` : ''}) detected on packaging label — please verify before optimizing.`
    : 'Exact physical dimensions cannot be measured from an ordinary photo. Enter L × W × H below or reuse a matching saved product.';

  return {
    category,
    categoryLabel,
    suggestedName,
    suggestedFragile,
    suggestedKeepUpright,
    confidenceNote,
    dimensionsWarning,
    printedDims: hasPrintedDims || parsed.matchedText ? parsed : null,
    matchedSavedProduct,
    aspectHint,
  };
}

/**
 * Validates, compresses, scans for printed labels / category cues locally, and
 * suggests matching saved product details for an uploaded product photo.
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
  const { aspectHint } = analyzeCanvasVisualCues(ctx, targetW, targetH);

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

  const suggestions = inferProductSuggestions(ocrRawText, file.name || '', savedProducts, aspectHint);
  return {
    ...suggestions,
    previewDataUrl,
    ocrRawText,
  };
}
