import React, { Suspense, lazy, useState } from 'react';
import { BoxEvaluation, DimensionUnit, DimensionsMm } from '../types/packaging';
import { formatArea, formatDim, formatDimsTriple, formatMass, formatVolume } from '../engine/units';
import { Box, Cuboid, Layers } from 'lucide-react';
import { isWebGLAvailable } from '../utils/webgl';
import { useTheme } from '../theme/useTheme';
import { WebGLErrorBoundary } from './WebGLErrorBoundary';

const Packaging3DScene = lazy(() => import('./Packaging3DScene'));

interface BoxComparisonVisualProps {
  productName: string;
  productDimsMm: DimensionsMm;
  clearancePerSideMm: number;
  unit: DimensionUnit;
  baseline: BoxEvaluation | null;
  recommended: BoxEvaluation | null;
}

type VisualMode = 'webgl-3d' | 'isometric' | 'cross-section';

interface IsoPoint {
  x: number;
  y: number;
}

function projectIso(
  px: number,
  py: number,
  pz: number,
  originX: number,
  originY: number,
  scale: number
): IsoPoint {
  const cos30 = 0.8660254;
  const sin30 = 0.5;
  return {
    x: originX + (px - py) * cos30 * scale,
    y: originY + (px + py) * sin30 * scale - pz * scale,
  };
}

function ptsToStr(pts: IsoPoint[]): string {
  return pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
}

function drawPrismFaces(
  dx: number,
  dy: number,
  dz: number,
  offsetX: number,
  offsetY: number,
  offsetZ: number,
  originX: number,
  originY: number,
  scale: number
) {
  const p = (x: number, y: number, z: number) =>
    projectIso(offsetX + x, offsetY + y, offsetZ + z, originX, originY, scale);

  const b00 = p(0, 0, 0);
  const b10 = p(dx, 0, 0);
  const b11 = p(dx, dy, 0);
  const b01 = p(0, dy, 0);

  const t00 = p(0, 0, dz);
  const t10 = p(dx, 0, dz);
  const t11 = p(dx, dy, dz);
  const t01 = p(0, dy, dz);

  return {
    bottom: [b00, b10, b11, b01],
    top: [t00, t10, t11, t01],
    frontRight: [b10, b11, t11, t10],
    frontLeft: [b01, b11, t11, t01],
    backLeft: [b00, b01, t01, t00],
    backRight: [b00, b10, t10, t00],
    corners: { b00, b10, b11, b01, t00, t10, t11, t01 },
  };
}

interface SingleBoxIsoSvgProps {
  evaluation: BoxEvaluation;
  productDimsMm: DimensionsMm;
  clearancePerSideMm: number;
  maxIsoWidthMm: number;
  maxIsoHeightMm: number;
  accent: 'baseline' | 'recommended';
  unit: DimensionUnit;
}

const SingleBoxIsoSvg: React.FC<SingleBoxIsoSvgProps> = ({
  evaluation,
  productDimsMm,
  clearancePerSideMm,
  maxIsoWidthMm,
  maxIsoHeightMm,
  accent,
  unit,
}) => {
  const svgW = 320;
  const svgH = 230;
  const boxDims = evaluation.internalMm;
  const prodDims = evaluation.bestOrientation?.dimsMm ?? productDimsMm;

  // Compute uniform scale shared across both panels
  const cos30 = 0.8660254;
  const sin30 = 0.5;
  const scale = Math.min(
    (svgW * 0.78) / (maxIsoWidthMm * cos30 || 1),
    (svgH * 0.78) / (maxIsoHeightMm * sin30 + maxIsoHeightMm * 0.65 || 1)
  );

  // Center the specific box inside the SVG canvas
  const projSpanY = (boxDims.length + boxDims.width) * sin30 * scale;
  const projHeight = boxDims.height * scale;
  const centerXOffset = ((boxDims.width - boxDims.length) * cos30 * scale) / 2;
  const originX = svgW / 2 + centerXOffset;
  const originY = svgH / 2 + projHeight / 2 - projSpanY / 2 + 12;

  const boxFaces = drawPrismFaces(
    boxDims.length,
    boxDims.width,
    boxDims.height,
    0,
    0,
    0,
    originX,
    originY,
    scale
  );

  // Center product inside box
  const pOffX = Math.max(0, (boxDims.length - prodDims.length) / 2);
  const pOffY = Math.max(0, (boxDims.width - prodDims.width) / 2);
  const pOffZ = Math.max(0, (boxDims.height - prodDims.height) / 2);

  const prodFaces = drawPrismFaces(
    prodDims.length,
    prodDims.width,
    prodDims.height,
    pOffX,
    pOffY,
    pOffZ,
    originX,
    originY,
    scale
  );

  // Protective clearance zone around product
  const envL = Math.min(boxDims.length, prodDims.length + clearancePerSideMm * 2);
  const envW = Math.min(boxDims.width, prodDims.width + clearancePerSideMm * 2);
  const envH = Math.min(boxDims.height, prodDims.height + clearancePerSideMm * 2);
  const eOffX = Math.max(0, (boxDims.length - envL) / 2);
  const eOffY = Math.max(0, (boxDims.width - envW) / 2);
  const eOffZ = Math.max(0, (boxDims.height - envH) / 2);

  const envFaces = drawPrismFaces(
    envL,
    envW,
    envH,
    eOffX,
    eOffY,
    eOffZ,
    originX,
    originY,
    scale
  );

  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';
  const isRec = accent === 'recommended';
  const boxStroke = isDark
    ? isRec
      ? '#39BBD5'
      : '#8EB5D0'
    : isRec
      ? '#39BBD5'
      : '#244C70';
  const boxFill = isDark
    ? isRec
      ? 'rgba(57, 187, 213, 0.10)'
      : 'rgba(142, 181, 208, 0.12)'
    : isRec
      ? 'rgba(57, 187, 213, 0.08)'
      : 'rgba(36, 76, 112, 0.06)';
  const floorFill = isDark
    ? isRec
      ? 'rgba(57, 187, 213, 0.18)'
      : 'rgba(36, 76, 112, 0.24)'
    : isRec
      ? 'rgba(234, 243, 247, 0.90)'
      : 'rgba(220, 234, 242, 0.85)';
  const labelColor = isDark ? '#C5DCEB' : '#244C70';

  return (
    <svg
      viewBox={`0 0 ${svgW} ${svgH}`}
      className="w-full h-52 select-none"
      role="img"
      aria-label={`Isometric illustration of ${evaluation.box.name}`}
    >
      {/* Box back faces & floor */}
      <polygon points={ptsToStr(boxFaces.bottom)} fill={floorFill} stroke={boxStroke} strokeWidth={1} strokeOpacity={0.35} />
      <polygon points={ptsToStr(boxFaces.backLeft)} fill={boxFill} stroke={boxStroke} strokeWidth={1} strokeOpacity={0.25} strokeDasharray="3 3" />
      <polygon points={ptsToStr(boxFaces.backRight)} fill={boxFill} stroke={boxStroke} strokeWidth={1} strokeOpacity={0.25} strokeDasharray="3 3" />

      {/* Protective clearance halo */}
      {evaluation.status !== 'rejected' && (
        <g opacity={0.8}>
          <polygon
            points={ptsToStr(envFaces.top)}
            fill="rgba(57, 187, 213, 0.16)"
            stroke="#39BBD5"
            strokeWidth={1}
            strokeDasharray="3 2"
          />
          <polygon
            points={ptsToStr(envFaces.frontLeft)}
            fill="rgba(57, 187, 213, 0.12)"
            stroke="#39BBD5"
            strokeWidth={0.9}
            strokeDasharray="3 2"
          />
          <polygon
            points={ptsToStr(envFaces.frontRight)}
            fill="rgba(57, 187, 213, 0.12)"
            stroke="#39BBD5"
            strokeWidth={0.9}
            strokeDasharray="3 2"
          />
        </g>
      )}

      {/* Product solid prism */}
      <polygon
        points={ptsToStr(prodFaces.frontLeft)}
        fill={evaluation.status === 'rejected' ? '#9E1C28' : isDark ? '#244C70' : '#101D35'}
        stroke={isDark ? '#EAF3F7' : '#101D35'}
        strokeWidth={1}
        strokeOpacity={0.45}
      />
      <polygon
        points={ptsToStr(prodFaces.frontRight)}
        fill={evaluation.status === 'rejected' ? '#7F1620' : isDark ? '#1A3A58' : '#244C70'}
        stroke={isDark ? '#EAF3F7' : '#101D35'}
        strokeWidth={1}
        strokeOpacity={0.45}
      />
      <polygon
        points={ptsToStr(prodFaces.top)}
        fill={evaluation.status === 'rejected' ? '#C93B47' : isDark ? '#39BBD5' : '#2E6696'}
        stroke={isDark ? '#EAF3F7' : '#101D35'}
        strokeWidth={1}
        strokeOpacity={0.45}
      />

      {/* Box front wireframe edges (cutaway clarity) */}
      <polygon
        points={ptsToStr(boxFaces.frontLeft)}
        fill={boxFill}
        stroke={boxStroke}
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
      <polygon
        points={ptsToStr(boxFaces.frontRight)}
        fill={boxFill}
        stroke={boxStroke}
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
      <polygon
        points={ptsToStr(boxFaces.top)}
        fill="none"
        stroke={boxStroke}
        strokeWidth={1.5}
        strokeLinejoin="round"
      />

      {/* Dimension callout footer inside SVG */}
      <text x={12} y={svgH - 10} fontSize={10.5} fill={labelColor} fontFamily="JetBrains Mono, monospace">
        Int: {formatDimsTriple(boxDims, unit)}
      </text>
    </svg>
  );
};

interface SingleBox2DSvgProps {
  evaluation: BoxEvaluation;
  productDimsMm: DimensionsMm;
  clearancePerSideMm: number;
  maxDimMm: number;
  accent: 'baseline' | 'recommended';
  unit: DimensionUnit;
}

const SingleBox2DSvg: React.FC<SingleBox2DSvgProps> = ({
  evaluation,
  productDimsMm,
  clearancePerSideMm,
  maxDimMm,
  accent,
  unit,
}) => {
  const svgW = 320;
  const svgH = 210;
  const boxDims = evaluation.internalMm;
  const prodDims = evaluation.bestOrientation?.dimsMm ?? productDimsMm;

  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';
  const isRec = accent === 'recommended';
  const boxStroke = isDark
    ? isRec
      ? '#39BBD5'
      : '#8EB5D0'
    : isRec
      ? '#39BBD5'
      : '#244C70';
  const boxRectFill = isDark
    ? isRec
      ? '#183454'
      : '#162640'
    : isRec
      ? '#FFFFFF'
      : '#EAF3F7';
  const prodFill = evaluation.status === 'rejected' ? '#9E1C28' : isDark ? '#39BBD5' : '#101D35';
  const labelColor = isDark ? '#C5DCEB' : '#244C70';
  const marginTextColor = isDark ? '#FFFFFF' : '#101D35';

  // Top-down view on left (L x W), Front view on right (L x H)
  const panelW = 132;
  const panelH = 126;
  const scale = Math.min(panelW / (maxDimMm || 1), panelH / (maxDimMm || 1));

  const topBoxW = boxDims.length * scale;
  const topBoxH = boxDims.width * scale;
  const topProdW = Math.min(topBoxW, prodDims.length * scale);
  const topProdH = Math.min(topBoxH, prodDims.width * scale);
  const topEnvW = Math.min(topBoxW, (prodDims.length + clearancePerSideMm * 2) * scale);
  const topEnvH = Math.min(topBoxH, (prodDims.width + clearancePerSideMm * 2) * scale);

  const frontBoxW = boxDims.length * scale;
  const frontBoxH = boxDims.height * scale;
  const frontProdW = Math.min(frontBoxW, prodDims.length * scale);
  const frontProdH = Math.min(frontBoxH, prodDims.height * scale);
  const frontEnvW = Math.min(frontBoxW, (prodDims.length + clearancePerSideMm * 2) * scale);
  const frontEnvH = Math.min(frontBoxH, (prodDims.height + clearancePerSideMm * 2) * scale);

  const leftCenterX = 82;
  const rightCenterX = 238;
  const centerY = 98;

  const side = evaluation.sideClearanceMm;

  return (
    <svg
      viewBox={`0 0 ${svgW} ${svgH}`}
      className="w-full h-52 select-none"
      role="img"
      aria-label={`2D cross section of ${evaluation.box.name}`}
    >
      <text x={leftCenterX} y={18} textAnchor="middle" fontSize={10.5} fontWeight={600} fill={labelColor}>
        Top-Down (L × W)
      </text>
      <text x={rightCenterX} y={18} textAnchor="middle" fontSize={10.5} fontWeight={600} fill={labelColor}>
        Side Profile (L × H)
      </text>

      {/* Top-down */}
      <rect
        x={leftCenterX - topBoxW / 2}
        y={centerY - topBoxH / 2}
        width={topBoxW}
        height={topBoxH}
        fill={boxRectFill}
        stroke={boxStroke}
        strokeWidth={1.6}
        rx={2}
      />
      {evaluation.status !== 'rejected' && (
        <rect
          x={leftCenterX - topEnvW / 2}
          y={centerY - topEnvH / 2}
          width={topEnvW}
          height={topEnvH}
          fill="rgba(57, 187, 213, 0.16)"
          stroke="#39BBD5"
          strokeWidth={1}
          strokeDasharray="3 2"
          rx={2}
        />
      )}
      <rect
        x={leftCenterX - topProdW / 2}
        y={centerY - topProdH / 2}
        width={topProdW}
        height={topProdH}
        fill={prodFill}
        fillOpacity={0.85}
        rx={2}
      />

      {/* Side profile */}
      <rect
        x={rightCenterX - frontBoxW / 2}
        y={centerY - frontBoxH / 2}
        width={frontBoxW}
        height={frontBoxH}
        fill={boxRectFill}
        stroke={boxStroke}
        strokeWidth={1.6}
        rx={2}
      />
      {evaluation.status !== 'rejected' && (
        <rect
          x={rightCenterX - frontEnvW / 2}
          y={centerY - frontEnvH / 2}
          width={frontEnvW}
          height={frontEnvH}
          fill="rgba(57, 187, 213, 0.16)"
          stroke="#39BBD5"
          strokeWidth={1}
          strokeDasharray="3 2"
          rx={2}
        />
      )}
      <rect
        x={rightCenterX - frontProdW / 2}
        y={centerY - frontProdH / 2}
        width={frontProdW}
        height={frontProdH}
        fill={prodFill}
        fillOpacity={0.85}
        rx={2}
      />

      {/* Side clearance summary */}
      {side ? (
        <text
          x={svgW / 2}
          y={svgH - 12}
          textAnchor="middle"
          fontSize={10}
          fill={marginTextColor}
          fontFamily="JetBrains Mono, monospace"
        >
          Protection space: {formatDim(side.length, unit)} × {formatDim(side.width, unit)} × {formatDim(side.height, unit)} {unit}
        </text>
      ) : (
        <text x={svgW / 2} y={svgH - 12} textAnchor="middle" fontSize={10} fill="#fb7185">
          Not enough protection space
        </text>
      )}
    </svg>
  );
};

interface VolumeBreakdownBarProps {
  evaluation: BoxEvaluation;
}

const VolumeBreakdownBar: React.FC<VolumeBreakdownBarProps> = ({ evaluation }) => {
  const total = evaluation.internalVolumeCm3 || 1;
  const prodPct = evaluation.spaceUtilizationPct ?? 0;
  const packedPct =
    evaluation.packedUtilizationPct ??
    Math.min(100, ((evaluation.internalVolumeCm3 - (evaluation.unfilledVoidVolumeCm3 ?? 0)) / total) * 100);
  const cushionPct = Math.min(
    100 - prodPct,
    ((evaluation.cushioningVolumeCm3 ?? 0) / total) * 100
  );
  const voidPct = Math.max(0, 100 - prodPct - cushionPct);

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap justify-between gap-1 text-xs text-[var(--text-secondary)]">
        <span>Box Utilization</span>
        <span className="font-mono font-medium text-[var(--text-primary)]">
          Product {prodPct.toFixed(0)}% · Packed fit {packedPct.toFixed(0)}%
        </span>
      </div>
      <div className="h-2.5 w-full rounded-full bg-[var(--bg-surface-subtle)] overflow-hidden flex border border-[var(--border-default)]">
        <div
          className="bg-[#101D35] dark:bg-[#39BBD5] h-full transition-all"
          style={{ width: `${prodPct}%` }}
          title={`Product: ${prodPct.toFixed(1)}%`}
        />
        <div
          className="bg-[#39BBD5] dark:bg-[#244C70] h-full transition-all"
          style={{ width: `${cushionPct}%` }}
          title={`Protection space: ${cushionPct.toFixed(1)}%`}
        />
        <div
          className="bg-[#B8D2E3] dark:bg-[#193356] h-full transition-all"
          style={{ width: `${voidPct}%` }}
          title={`Empty space: ${voidPct.toFixed(1)}%`}
        />
      </div>
      <div className="flex flex-wrap gap-3 text-[11px] text-[var(--text-secondary)]">
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-xs bg-[#101D35] dark:bg-[#39BBD5] inline-block" /> Product
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-xs bg-[#39BBD5] dark:bg-[#244C70] inline-block" /> Protection
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-xs bg-[#B8D2E3] dark:bg-[#193356] inline-block" /> Empty Space
        </span>
      </div>
    </div>
  );
};

export const BoxComparisonVisual: React.FC<BoxComparisonVisualProps> = ({
  productName,
  productDimsMm,
  clearancePerSideMm,
  unit,
  baseline,
  recommended,
}) => {
  const [webglSupported, setWebglSupported] = useState<boolean>(() => isWebGLAvailable());
  const [mode, setMode] = useState<VisualMode>(() =>
    isWebGLAvailable() ? 'webgl-3d' : 'isometric'
  );

  if (!recommended && !baseline) {
    return null;
  }

  const handleWebGLFallback = () => {
    setWebglSupported(false);
    setMode('isometric');
  };

  const candidates = [baseline, recommended].filter(Boolean) as BoxEvaluation[];
  const maxIsoWidthMm = Math.max(
    ...candidates.map((c) => c.internalMm.length + c.internalMm.width),
    100
  );
  const maxIsoHeightMm = Math.max(
    ...candidates.map((c) => c.internalMm.length + c.internalMm.width + c.internalMm.height),
    100
  );
  const maxSingleDimMm = Math.max(
    ...candidates.flatMap((c) => [c.internalMm.length, c.internalMm.width, c.internalMm.height]),
    100
  );

  const renderSvgComparison = () => (
    <div className={`grid gap-4 ${baseline && recommended ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}`}>
      {baseline && (
        <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="text-[11px] uppercase tracking-wider font-semibold text-[var(--text-secondary)]">
                Current Box
              </span>
              <h4 className="text-sm font-semibold text-[var(--text-primary)]">{baseline.box.name}</h4>
            </div>
            <span
              className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                baseline.status === 'rejected'
                  ? 'bg-[var(--rose-bg)] text-[var(--rose-text)]'
                  : 'bg-[var(--bg-surface)] border border-[var(--border-default)] text-[var(--text-primary)]'
              }`}
            >
              {baseline.status === 'rejected' ? 'Does Not Fit' : 'Current'}
            </span>
          </div>

          <div className="bg-[var(--bg-surface)] rounded-md border border-[var(--border-default)] p-2">
            {mode === 'cross-section' ? (
              <SingleBox2DSvg
                evaluation={baseline}
                productDimsMm={productDimsMm}
                clearancePerSideMm={clearancePerSideMm}
                maxDimMm={maxSingleDimMm}
                accent="baseline"
                unit={unit}
              />
            ) : (
              <SingleBoxIsoSvg
                evaluation={baseline}
                productDimsMm={productDimsMm}
                clearancePerSideMm={clearancePerSideMm}
                maxIsoWidthMm={maxIsoWidthMm}
                maxIsoHeightMm={maxIsoHeightMm}
                accent="baseline"
                unit={unit}
              />
            )}
          </div>

          <div className="grid grid-cols-3 gap-2 text-center bg-[var(--bg-surface)] rounded-md border border-[var(--border-default)] p-2.5">
            <div>
              <div className="text-[11px] text-[var(--text-secondary)]">Est. Material</div>
              <div className="text-xs font-semibold font-mono text-[var(--text-primary)]">
                {formatMass(baseline.estimatedCardboardMassG)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[var(--text-secondary)]">Surface Area</div>
              <div className="text-xs font-semibold font-mono text-[var(--text-primary)]">
                {formatArea(baseline.externalSurfaceAreaCm2)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[var(--text-secondary)]">Empty Space</div>
              <div className="text-xs font-semibold font-mono text-[var(--text-primary)]">
                {formatVolume(baseline.emptyVoidVolumeCm3 ?? baseline.internalVolumeCm3)}
              </div>
            </div>
          </div>

          <VolumeBreakdownBar evaluation={baseline} />
        </div>
      )}

      {recommended && (
        <div className="rounded-lg border-2 border-[var(--border-sage)] bg-[var(--bg-sage)] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="text-[11px] uppercase tracking-wider font-semibold text-[var(--brand-text)]">
                Recommended Box
              </span>
              <h4 className="text-sm font-semibold text-[var(--text-primary)]">{recommended.box.name}</h4>
              {recommended.bestOrientation && (
                <div className="text-[11px] text-[var(--text-secondary)]">
                  Orientation: <span className="font-medium text-[var(--text-primary)]">{recommended.bestOrientation.orientationLabel}</span>
                </div>
              )}
            </div>
            <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-[var(--bg-sage-strong)] text-[var(--brand-text)] shrink-0">
              Best Match
            </span>
          </div>

          <div className="bg-[var(--bg-surface)] rounded-md border border-[var(--border-sage)] p-2">
            {mode === 'cross-section' ? (
              <SingleBox2DSvg
                evaluation={recommended}
                productDimsMm={productDimsMm}
                clearancePerSideMm={clearancePerSideMm}
                maxDimMm={maxSingleDimMm}
                accent="recommended"
                unit={unit}
              />
            ) : (
              <SingleBoxIsoSvg
                evaluation={recommended}
                productDimsMm={productDimsMm}
                clearancePerSideMm={clearancePerSideMm}
                maxIsoWidthMm={maxIsoWidthMm}
                maxIsoHeightMm={maxIsoHeightMm}
                accent="recommended"
                unit={unit}
              />
            )}
          </div>

          <div className="grid grid-cols-3 gap-2 text-center bg-[var(--bg-surface)] rounded-md border border-[var(--border-sage)] p-2.5">
            <div>
              <div className="text-[11px] text-[var(--text-secondary)]">Est. Material</div>
              <div className="text-xs font-semibold font-mono text-[var(--brand-text)]">
                {formatMass(recommended.estimatedCardboardMassG)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[var(--text-secondary)]">Surface Area</div>
              <div className="text-xs font-semibold font-mono text-[var(--brand-text)]">
                {formatArea(recommended.externalSurfaceAreaCm2)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[var(--text-secondary)]">Empty Space</div>
              <div className="text-xs font-semibold font-mono text-[var(--brand-text)]">
                {formatVolume(recommended.emptyVoidVolumeCm3 ?? recommended.internalVolumeCm3)}
              </div>
            </div>
          </div>

          <VolumeBreakdownBar evaluation={recommended} />
        </div>
      )}
    </div>
  );

  return (
    <div className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-[var(--text-primary)]">
            Product Inside Box
          </h3>
          <p className="text-xs text-[var(--text-secondary)]">
            Visual comparison for{' '}
            <span className="font-medium text-[var(--text-primary)]">{productName || 'your product'}</span>
            {!webglSupported && ' · 2D View'}
          </p>
        </div>
        <div className="inline-flex flex-wrap rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] p-0.5 self-start">
          {webglSupported && (
            <button
              type="button"
              onClick={() => setMode('webgl-3d')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                mode === 'webgl-3d'
                  ? 'bg-[var(--bg-surface)] text-[var(--brand-text)] shadow-xs font-semibold'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Cuboid className="w-3.5 h-3.5" />
              3D View
            </button>
          )}
          <button
            type="button"
            onClick={() => setMode('isometric')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              mode === 'isometric'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs font-semibold'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Box className="w-3.5 h-3.5" />
            Isometric
          </button>
          <button
            type="button"
            onClick={() => setMode('cross-section')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              mode === 'cross-section'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs font-semibold'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            2D Flat
          </button>
        </div>
      </div>

      {mode === 'webgl-3d' && webglSupported ? (
        <div className="space-y-4">
          <WebGLErrorBoundary fallback={renderSvgComparison()}>
            <Suspense
              fallback={
                <div className="h-72 sm:h-88 rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] flex items-center justify-center text-xs text-[var(--text-secondary)]">
                  Loading interactive 3D packaging scene...
                </div>
              }
            >
              <Packaging3DScene
                productName={productName}
                productDimsMm={productDimsMm}
                clearancePerSideMm={clearancePerSideMm}
                unit={unit}
                baseline={baseline}
                recommended={recommended}
                onWebGLUnavailable={handleWebGLFallback}
              />
            </Suspense>
          </WebGLErrorBoundary>

          {/* Compact Side-by-Side Metrics & Confirmed Dimensions Strip underneath 3D scene */}
          <div className={`grid gap-3 ${baseline && recommended ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}`}>
            {baseline && (
              <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] p-3 space-y-2">
                <div className="flex justify-between items-center gap-2 text-xs">
                  <span className="font-semibold text-[var(--text-primary)] truncate">{baseline.box.name}</span>
                  <span
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${
                      baseline.status === 'rejected'
                        ? 'bg-[var(--rose-bg)] text-[var(--rose-text)]'
                        : 'bg-[var(--bg-surface)] border border-[var(--border-default)] text-[var(--text-primary)]'
                    }`}
                  >
                    {baseline.status === 'rejected' ? 'Does Not Fit' : 'Fits Safely'}
                  </span>
                </div>
                <div className="text-[11px] font-mono text-[var(--text-secondary)] flex flex-wrap justify-between gap-1">
                  <span>Box inside: {formatDimsTriple(baseline.internalMm, unit)}</span>
                  <span>Empty: {Math.max(0, 100 - Math.round(baseline.spaceUtilizationPct ?? 0))}%</span>
                </div>
                <VolumeBreakdownBar evaluation={baseline} />
              </div>
            )}
            {recommended && (
              <div className="rounded-lg border border-[var(--border-sage)] bg-[var(--bg-sage)] p-3 space-y-2">
                <div className="flex justify-between items-center gap-2 text-xs">
                  <span className="font-semibold text-[var(--brand-text)] truncate">{recommended.box.name}</span>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-sage)] text-[var(--brand-text)] shrink-0">
                    {recommended.bestOrientation?.wasRotated ? 'Fits (Rotated)' : 'Fits Upright'}
                  </span>
                </div>
                {recommended.bestOrientation && (
                  <div className="text-[11px] text-[var(--text-secondary)]">
                    Orientation:{' '}
                    <span className="font-medium text-[var(--text-primary)]">
                      {recommended.bestOrientation.orientationLabel}
                    </span>
                  </div>
                )}
                <div className="text-[11px] font-mono text-[var(--text-secondary)] flex flex-wrap justify-between gap-1">
                  <span>Box inside: {formatDimsTriple(recommended.internalMm, unit)}</span>
                  <span>
                    Product: {formatDimsTriple(recommended.bestOrientation?.dimsMm ?? productDimsMm, unit)} · Empty: {Math.max(0, 100 - Math.round(recommended.spaceUtilizationPct ?? 0))}%
                  </span>
                </div>
                <VolumeBreakdownBar evaluation={recommended} />
              </div>
            )}
          </div>
        </div>
      ) : (
        renderSvgComparison()
      )}
    </div>
  );
};
