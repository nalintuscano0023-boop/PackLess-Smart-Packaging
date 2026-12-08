import React, { Suspense, lazy, useState } from 'react';
import { BoxEvaluation, DimensionUnit, DimensionsMm } from '../types/packaging';
import { formatArea, formatDim, formatDimsTriple, formatMass, formatVolume } from '../engine/units';
import { Box, Cuboid, Layers } from 'lucide-react';
import { isWebGLAvailable } from '../utils/webgl';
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

  const isRec = accent === 'recommended';
  const boxStroke = isRec ? '#15803D' : '#64748B';
  const boxFill = isRec ? 'rgba(22, 163, 74, 0.06)' : 'rgba(148, 163, 184, 0.12)';
  const floorFill = isRec ? 'rgba(22, 163, 74, 0.12)' : 'rgba(148, 163, 184, 0.18)';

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
        <g opacity={0.7}>
          <polygon
            points={ptsToStr(envFaces.top)}
            fill="rgba(34, 197, 94, 0.10)"
            stroke="#16A34A"
            strokeWidth={1}
            strokeDasharray="3 2"
          />
          <polygon
            points={ptsToStr(envFaces.frontLeft)}
            fill="rgba(34, 197, 94, 0.08)"
            stroke="#16A34A"
            strokeWidth={0.9}
            strokeDasharray="3 2"
          />
          <polygon
            points={ptsToStr(envFaces.frontRight)}
            fill="rgba(34, 197, 94, 0.08)"
            stroke="#16A34A"
            strokeWidth={0.9}
            strokeDasharray="3 2"
          />
        </g>
      )}

      {/* Product solid prism */}
      <polygon
        points={ptsToStr(prodFaces.frontLeft)}
        fill={evaluation.status === 'rejected' ? '#F43F5E' : '#0F766E'}
        stroke="#0F172A"
        strokeWidth={1}
        strokeOpacity={0.45}
      />
      <polygon
        points={ptsToStr(prodFaces.frontRight)}
        fill={evaluation.status === 'rejected' ? '#E11D48' : '#115E59'}
        stroke="#0F172A"
        strokeWidth={1}
        strokeOpacity={0.45}
      />
      <polygon
        points={ptsToStr(prodFaces.top)}
        fill={evaluation.status === 'rejected' ? '#FB7185' : '#14B8A6'}
        stroke="#0F172A"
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
      <text x={12} y={svgH - 10} fontSize={10.5} fill="#475569" fontFamily="JetBrains Mono, monospace">
        Int: {formatDimsTriple(boxDims, unit)}
      </text>
    </svg>
  );
};

interface SingleBox2DSvgProps {
  evaluation: BoxEvaluation;
  productDimsMm: DimensionsMm;
  maxDimMm: number;
  accent: 'baseline' | 'recommended';
  unit: DimensionUnit;
}

const SingleBox2DSvg: React.FC<SingleBox2DSvgProps> = ({
  evaluation,
  productDimsMm,
  maxDimMm,
  accent,
  unit,
}) => {
  const svgW = 320;
  const svgH = 210;
  const boxDims = evaluation.internalMm;
  const prodDims = evaluation.bestOrientation?.dimsMm ?? productDimsMm;

  const isRec = accent === 'recommended';
  const boxStroke = isRec ? '#15803D' : '#64748B';
  const prodFill = evaluation.status === 'rejected' ? '#E11D48' : '#0D9488';

  // Top-down view on left (L x W), Front view on right (L x H)
  const panelW = 132;
  const panelH = 126;
  const scale = Math.min(panelW / (maxDimMm || 1), panelH / (maxDimMm || 1));

  const topBoxW = boxDims.length * scale;
  const topBoxH = boxDims.width * scale;
  const topProdW = Math.min(topBoxW, prodDims.length * scale);
  const topProdH = Math.min(topBoxH, prodDims.width * scale);

  const frontBoxW = boxDims.length * scale;
  const frontBoxH = boxDims.height * scale;
  const frontProdW = Math.min(frontBoxW, prodDims.length * scale);
  const frontProdH = Math.min(frontBoxH, prodDims.height * scale);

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
      <text x={leftCenterX} y={18} textAnchor="middle" fontSize={10.5} fontWeight={600} fill="#475569">
        Top-Down (L × W)
      </text>
      <text x={rightCenterX} y={18} textAnchor="middle" fontSize={10.5} fontWeight={600} fill="#475569">
        Side Profile (L × H)
      </text>

      {/* Top-down */}
      <rect
        x={leftCenterX - topBoxW / 2}
        y={centerY - topBoxH / 2}
        width={topBoxW}
        height={topBoxH}
        fill={isRec ? '#ECFDF5' : '#F1F5F9'}
        stroke={boxStroke}
        strokeWidth={1.6}
        rx={2}
      />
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
        fill={isRec ? '#ECFDF5' : '#F1F5F9'}
        stroke={boxStroke}
        strokeWidth={1.6}
        rx={2}
      />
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
          fill="#334155"
          fontFamily="JetBrains Mono, monospace"
        >
          Side margins: {formatDim(side.length, unit)} × {formatDim(side.width, unit)} × {formatDim(side.height, unit)} {unit}
        </text>
      ) : (
        <text x={svgW / 2} y={svgH - 12} textAnchor="middle" fontSize={10} fill="#BE123C">
          Does not meet protective clearance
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
  const cushionPct = Math.min(
    100 - prodPct,
    ((evaluation.cushioningVolumeCm3 ?? 0) / total) * 100
  );
  const voidPct = Math.max(0, 100 - prodPct - cushionPct);

  return (
    <div className="space-y-1.5">
      <div className="flex justify-between text-xs text-slate-600">
        <span>Internal Space Breakdown</span>
        <span className="font-mono font-medium text-slate-800">
          {prodPct.toFixed(0)}% product fill
        </span>
      </div>
      <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden flex border border-slate-200">
        <div
          className="bg-teal-600 h-full transition-all"
          style={{ width: `${prodPct}%` }}
          title={`Product: ${prodPct.toFixed(1)}%`}
        />
        <div
          className="bg-emerald-300 h-full transition-all"
          style={{ width: `${cushionPct}%` }}
          title={`Required protection zone: ${cushionPct.toFixed(1)}%`}
        />
        <div
          className="bg-amber-200 h-full transition-all"
          style={{ width: `${voidPct}%` }}
          title={`Unused void space: ${voidPct.toFixed(1)}%`}
        />
      </div>
      <div className="flex flex-wrap gap-3 text-[11px] text-slate-500">
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-xs bg-teal-600 inline-block" /> Product
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-xs bg-emerald-300 inline-block" /> Protection Zone
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-xs bg-amber-200 inline-block" /> Unused Void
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
        <div className="rounded-lg border border-[#e6e3dc] bg-[#f7f6f2]/70 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="text-[11px] uppercase tracking-wider font-semibold text-[#5c645e]">
                Current / Baseline Box
              </span>
              <h4 className="text-sm font-semibold text-[#181a18]">{baseline.box.name}</h4>
            </div>
            <span
              className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                baseline.status === 'rejected'
                  ? 'bg-rose-100 text-rose-700'
                  : 'bg-[#e6e3dc] text-[#181a18]'
              }`}
            >
              {baseline.status === 'rejected' ? 'Insufficient Fit' : 'Current'}
            </span>
          </div>

          <div className="bg-white rounded-md border border-[#e6e3dc] p-2">
            {mode === 'cross-section' ? (
              <SingleBox2DSvg
                evaluation={baseline}
                productDimsMm={productDimsMm}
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

          <div className="grid grid-cols-3 gap-2 text-center bg-white rounded-md border border-[#e6e3dc] p-2.5">
            <div>
              <div className="text-[11px] text-[#5c645e]">Surface Area</div>
              <div className="text-xs font-semibold font-mono text-[#181a18]">
                {formatArea(baseline.externalSurfaceAreaCm2)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#5c645e]">Est. Cardboard</div>
              <div className="text-xs font-semibold font-mono text-[#181a18]">
                {formatMass(baseline.estimatedCardboardMassG)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#5c645e]">Empty Void</div>
              <div className="text-xs font-semibold font-mono text-[#181a18]">
                {formatVolume(baseline.emptyVoidVolumeCm3 ?? baseline.internalVolumeCm3)}
              </div>
            </div>
          </div>

          <VolumeBreakdownBar evaluation={baseline} />
        </div>
      )}

      {recommended && (
        <div className="rounded-lg border-2 border-[#14532d]/60 bg-[#eef3ef]/60 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="text-[11px] uppercase tracking-wider font-semibold text-[#14532d]">
                PackLess Recommended
              </span>
              <h4 className="text-sm font-semibold text-[#181a18]">{recommended.box.name}</h4>
            </div>
            <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-[#dce8df] text-[#14532d]">
              Best Match
            </span>
          </div>

          <div className="bg-white rounded-md border border-[#cfe0d3] p-2">
            {mode === 'cross-section' ? (
              <SingleBox2DSvg
                evaluation={recommended}
                productDimsMm={productDimsMm}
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

          <div className="grid grid-cols-3 gap-2 text-center bg-white rounded-md border border-[#cfe0d3] p-2.5">
            <div>
              <div className="text-[11px] text-[#5c645e]">Surface Area</div>
              <div className="text-xs font-semibold font-mono text-[#14532d]">
                {formatArea(recommended.externalSurfaceAreaCm2)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#5c645e]">Est. Cardboard</div>
              <div className="text-xs font-semibold font-mono text-[#14532d]">
                {formatMass(recommended.estimatedCardboardMassG)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#5c645e]">Empty Void</div>
              <div className="text-xs font-semibold font-mono text-[#14532d]">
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
    <div className="bg-white rounded-xl border border-[#e6e3dc] p-5 shadow-xs space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-[#181a18]">
            Visual Packaging Comparison
          </h3>
          <p className="text-xs text-[#5c645e]">
            True-to-scale geometry for{' '}
            <span className="font-medium text-[#181a18]">{productName || 'your product'}</span>
            {!webglSupported && ' · 2D Fallback Active'}
          </p>
        </div>
        <div className="inline-flex flex-wrap rounded-lg border border-[#e6e3dc] bg-[#f7f6f2] p-0.5 self-start">
          {webglSupported && (
            <button
              type="button"
              onClick={() => setMode('webgl-3d')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                mode === 'webgl-3d'
                  ? 'bg-white text-[#14532d] shadow-xs font-semibold'
                  : 'text-[#5c645e] hover:text-[#181a18]'
              }`}
            >
              <Cuboid className="w-3.5 h-3.5" />
              Interactive 3D
            </button>
          )}
          <button
            type="button"
            onClick={() => setMode('isometric')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              mode === 'isometric'
                ? 'bg-white text-[#181a18] shadow-xs font-semibold'
                : 'text-[#5c645e] hover:text-[#181a18]'
            }`}
          >
            <Box className="w-3.5 h-3.5" />
            Isometric 2D
          </button>
          <button
            type="button"
            onClick={() => setMode('cross-section')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              mode === 'cross-section'
                ? 'bg-white text-[#181a18] shadow-xs font-semibold'
                : 'text-[#5c645e] hover:text-[#181a18]'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            2D Cross-Section
          </button>
        </div>
      </div>

      {mode === 'webgl-3d' && webglSupported ? (
        <div className="space-y-4">
          <WebGLErrorBoundary fallback={renderSvgComparison()}>
            <Suspense
              fallback={
                <div className="h-72 sm:h-88 rounded-xl border border-[#e6e3dc] bg-[#f7f6f2] flex items-center justify-center text-xs text-[#5c645e]">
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

          {/* Compact Side-by-Side Metrics Strip underneath 3D scene */}
          <div className={`grid gap-3 ${baseline && recommended ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}`}>
            {baseline && (
              <div className="rounded-lg border border-[#e6e3dc] bg-[#f7f6f2]/60 p-3 space-y-2">
                <div className="flex justify-between items-center text-xs">
                  <span className="font-semibold text-[#181a18]">{baseline.box.name}</span>
                  <span className="font-mono text-[#5c645e]">
                    {formatArea(baseline.externalSurfaceAreaCm2)} · {formatMass(baseline.estimatedCardboardMassG)}
                  </span>
                </div>
                <VolumeBreakdownBar evaluation={baseline} />
              </div>
            )}
            {recommended && (
              <div className="rounded-lg border border-[#b7d3be] bg-[#eef3ef]/60 p-3 space-y-2">
                <div className="flex justify-between items-center text-xs">
                  <span className="font-semibold text-[#14532d]">{recommended.box.name}</span>
                  <span className="font-mono text-[#14532d] font-semibold">
                    {formatArea(recommended.externalSurfaceAreaCm2)} · {formatMass(recommended.estimatedCardboardMassG)}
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
