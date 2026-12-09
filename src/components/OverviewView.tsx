import React, { Suspense, lazy, useState } from 'react';
import {
  Box,
  CheckCircle2,
  Leaf,
  Sliders,
  TrendingDown,
} from 'lucide-react';
import { AppTab, BoxOption, SavedOptimization } from '../types/packaging';
import { isWebGLAvailable } from '../utils/webgl';
import { useTheme } from '../theme/useTheme';
import { WebGLErrorBoundary } from './WebGLErrorBoundary';

const HeroPackaging3D = lazy(() => import('./HeroPackaging3D'));

interface OverviewViewProps {
  boxes: BoxOption[];
  savedOptimizations: SavedOptimization[];
  onNavigate: (tab: AppTab) => void;
  onOpenLibrary: () => void;
}

const HeroSvgFallback: React.FC = () => {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';

  return (
    <div className="rounded-xl border border-[var(--border-sage)] bg-[var(--bg-sage)] p-4 h-64 sm:h-72 flex flex-col justify-between">
      <div className="flex items-center justify-between text-[11px]">
        <span className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-md px-2.5 py-1 font-semibold text-[var(--brand-text)]">
          Oversized vs. Right-Sized Fit
        </span>
        <span className="text-[var(--text-secondary)] font-medium">Scale View</span>
      </div>
      <svg
        viewBox="0 0 320 180"
        className="w-full h-44"
        role="img"
        aria-label="Comparison showing an oversized box with wasted empty space versus a properly fitted box"
      >
        <rect
          x="35"
          y="18"
          width="250"
          height="140"
          rx="4"
          fill={isDark ? '#2c3630' : '#e6e3dc'}
          fillOpacity="0.35"
          stroke={isDark ? '#9aa89f' : '#848f87'}
          strokeDasharray="5 4"
          strokeWidth="1.5"
        />
        <text x="45" y="34" fontSize="10" fill={isDark ? '#9ba89f' : '#5c645e'} fontWeight="600">
          Oversized Box (Wasted Empty Space)
        </text>
        <rect
          x="75"
          y="64"
          width="170"
          height="62"
          rx="4"
          fill={isDark ? '#253d2e' : '#cfe2d4'}
          fillOpacity="0.7"
          stroke={isDark ? '#6ee7a0' : '#14532d'}
          strokeWidth="2"
        />
        <rect x="92" y="78" width="136" height="34" rx="2" fill={isDark ? '#14b8a6' : '#0f766e'} />
        <text x="160" y="99" textAnchor="middle" fontSize="10" fill="#ffffff" fontWeight="600">
          Properly Fitted Box + Protection
        </text>
      </svg>
      <div className="text-[11px] text-[var(--text-secondary)] text-center">
        Right-sized packaging cuts unused cardboard while keeping the product safely protected.
      </div>
    </div>
  );
};

export const OverviewView: React.FC<OverviewViewProps> = ({
  boxes,
  savedOptimizations,
  onNavigate,
  onOpenLibrary,
}) => {
  const [webglReady, setWebglReady] = useState<boolean>(() => isWebGLAvailable());
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';

  return (
    <div className="space-y-6 animate-fade-up">
      {/* Hero Section */}
      <section className="bg-[var(--bg-surface)] rounded-2xl border border-[var(--border-default)] p-6 sm:p-8 shadow-xs">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-6 space-y-4">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--bg-sage)] border border-[var(--border-sage)] text-[var(--brand-text)] text-xs font-semibold">
              <Leaf className="w-3.5 h-3.5" />
              Smart Packaging Optimization
            </div>

            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--text-primary)] leading-[1.12]">
              Stop Shipping Air.
            </h1>

            <p className="text-sm sm:text-base text-[var(--text-secondary)] leading-relaxed">
              Match products with right-sized boxes to reduce cardboard waste while maintaining protection.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => onNavigate('optimize')}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-sm font-semibold shadow-xs transition-colors cursor-pointer"
              >
                <Sliders className="w-4 h-4" />
                Optimize Packaging
              </button>

              <button
                type="button"
                onClick={onOpenLibrary}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] border border-[var(--border-strong)] text-sm font-medium transition-colors cursor-pointer"
              >
                Box Library ({boxes.length})
              </button>
            </div>

            {savedOptimizations.length > 0 && (
              <div className="text-xs pt-1">
                <button
                  type="button"
                  onClick={() => onNavigate('impact')}
                  className="font-medium text-[var(--brand-text)] hover:underline underline-offset-2 cursor-pointer"
                >
                  View {savedOptimizations.length} saved optimization{savedOptimizations.length === 1 ? '' : 's'}
                </button>
              </div>
            )}
          </div>

          {/* Right Column: Purposeful 3D + Clear Before-vs-After Visual Comparison */}
          <div className="lg:col-span-6 space-y-3">
            {webglReady ? (
              <WebGLErrorBoundary fallback={<HeroSvgFallback />}>
                <Suspense fallback={<HeroSvgFallback />}>
                  <HeroPackaging3D onWebGLUnavailable={() => setWebglReady(false)} />
                </Suspense>
              </WebGLErrorBoundary>
            ) : (
              <HeroSvgFallback />
            )}

            {/* Side-by-side Problem vs Solution visual card */}
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] p-3 flex items-center gap-3">
                <svg viewBox="0 0 64 52" className="w-12 h-10 shrink-0" aria-hidden="true">
                  <rect
                    x="4"
                    y="4"
                    width="56"
                    height="44"
                    rx="3"
                    fill={isDark ? '#2a332d' : '#e6e3dc'}
                    stroke={isDark ? '#8b9990' : '#848f87'}
                    strokeDasharray="3 2"
                    strokeWidth="1.5"
                  />
                  <rect
                    x="22"
                    y="24"
                    width="20"
                    height="14"
                    rx="2"
                    fill={isDark ? '#14b8a6' : '#0f766e'}
                  />
                </svg>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[var(--text-primary)]">
                    Oversized Box
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] leading-snug">
                    Empty air &amp; wasted cardboard
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-[var(--border-sage)] bg-[var(--bg-sage)] p-3 flex items-center gap-3">
                <svg viewBox="0 0 64 52" className="w-12 h-10 shrink-0" aria-hidden="true">
                  <rect
                    x="14"
                    y="12"
                    width="36"
                    height="28"
                    rx="3"
                    fill={isDark ? '#253d2e' : '#cfe2d4'}
                    stroke={isDark ? '#6ee7a0' : '#14532d'}
                    strokeWidth="1.8"
                  />
                  <rect
                    x="19"
                    y="17"
                    width="26"
                    height="18"
                    rx="2"
                    fill={isDark ? '#14b8a6' : '#0f766e'}
                  />
                </svg>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[var(--brand-text)]">
                    Fitted Box
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] leading-snug">
                    Protected fit &amp; less material
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Core 3-step workflow */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-1.5">
          <div className="w-8 h-8 rounded-lg bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] flex items-center justify-center">
            <Box className="w-4 h-4" />
          </div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">1. Add Product</h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Upload a product photo or enter dimensions.
          </p>
        </div>

        <div className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-1.5">
          <div className="w-8 h-8 rounded-lg bg-[var(--bg-sage)] text-[var(--brand-text)] flex items-center justify-center">
            <CheckCircle2 className="w-4 h-4" />
          </div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            2. Add Available Box
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Upload a box photo or choose from your library.
          </p>
        </div>

        <div className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-sage)] p-5 shadow-xs space-y-1.5">
          <div className="w-8 h-8 rounded-lg bg-[var(--bg-sage)] text-[var(--brand-text)] flex items-center justify-center">
            <TrendingDown className="w-4 h-4" />
          </div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            3. Find the Best Box
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Review confirmed sizes, fit, and estimated material savings.
          </p>
        </div>
      </section>
    </div>
  );
};
