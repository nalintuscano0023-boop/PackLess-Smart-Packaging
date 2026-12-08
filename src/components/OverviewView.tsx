import React, { Suspense, lazy, useState } from 'react';
import {
  ArrowRight,
  Box,
  CheckCircle2,
  Cpu,
  HelpCircle,
  Leaf,
  Package,
  Play,
  Sliders,
  Sparkles,
  TrendingDown,
} from 'lucide-react';
import { AppTab, BoxOption, SavedOptimization } from '../types/packaging';
import { SAMPLE_SCENARIOS, SampleProductScenario } from '../data/presets';
import { formatArea, formatMass, formatVolume } from '../engine/units';
import { isWebGLAvailable } from '../utils/webgl';
import { useTheme } from '../theme/useTheme';
import { WebGLErrorBoundary } from './WebGLErrorBoundary';

const HeroPackaging3D = lazy(() => import('./HeroPackaging3D'));

interface OverviewViewProps {
  boxes: BoxOption[];
  savedOptimizations: SavedOptimization[];
  onNavigate: (tab: AppTab) => void;
  onStartDemo: () => void;
  onOpenLibrary: () => void;
  onLoadScenario: (scenario: SampleProductScenario) => void;
  onLoadSaved: (item: SavedOptimization) => void;
}

const HOW_IT_WORKS_STEPS = [
  {
    step: '1',
    title: 'Product',
    desc: 'Select a saved item or enter dimensions, weight & fragility.',
    icon: Package,
  },
  {
    step: '2',
    title: 'Packaging Analysis',
    desc: 'Tests rotations, protection clearance & reusable box stock.',
    icon: Cpu,
  },
  {
    step: '3',
    title: 'Smart Recommendation',
    desc: 'Selects the best-fit box and explains every trade-off.',
    icon: CheckCircle2,
  },
  {
    step: '4',
    title: 'Material Savings',
    desc: 'Visualizes cardboard area, weight & void reduced.',
    icon: TrendingDown,
  },
];

const HeroSvgFallback: React.FC = () => {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';

  return (
    <div className="relative rounded-xl border border-[var(--border-sage)] bg-[var(--bg-sage)] p-4 h-64 sm:h-76 flex flex-col justify-between">
      <div className="flex items-center justify-between text-[11px]">
        <span className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-md px-2.5 py-1 font-semibold text-[var(--brand-text)]">
          Sample Right-Sizing · 44×34×24 → 36×18×9 cm
        </span>
        <span className="text-[var(--text-secondary)] font-medium">2D Diagram</span>
      </div>
      <svg
        viewBox="0 0 320 180"
        className="w-full h-44"
        role="img"
        aria-label="2D comparison between oversized and right-sized box"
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
          Oversized Legacy Box (44×34×24 cm)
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
        <rect
          x="85"
          y="72"
          width="150"
          height="46"
          rx="2"
          fill="none"
          stroke={isDark ? '#4ade80' : '#16a34a'}
          strokeDasharray="3 2"
          strokeWidth="1"
        />
        <rect x="92" y="78" width="136" height="34" rx="2" fill={isDark ? '#14b8a6' : '#0f766e'} />
        <text x="160" y="99" textAnchor="middle" fontSize="10" fill="#ffffff" fontWeight="600">
          Product + Protection Fit
        </text>
      </svg>
      <div className="text-[11px] text-[var(--text-secondary)] text-center">
        Right-sized carton eliminates unused internal air while preserving protection clearance.
      </div>
    </div>
  );
};

export const OverviewView: React.FC<OverviewViewProps> = ({
  boxes,
  savedOptimizations,
  onNavigate,
  onStartDemo,
  onOpenLibrary,
  onLoadScenario,
  onLoadSaved,
}) => {
  const [webglReady, setWebglReady] = useState<boolean>(() => isWebGLAvailable());

  const scrollToHowItWorks = () => {
    const el = document.getElementById('how-it-works');
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="space-y-6 animate-fade-up">
      {/* Hero Section */}
      <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-6 sm:p-8 lg:p-10 shadow-xs">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 space-y-4">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--bg-sage)] border border-[var(--border-sage)] text-[var(--brand-text)] text-xs font-medium">
              <Leaf className="w-3.5 h-3.5" />
              Smart Packaging Optimization · Green Shift Hacks 2026
            </div>

            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--text-primary)] leading-[1.15]">
              PackLess — Ship Smarter. Waste Less.
            </h1>

            <p className="text-base sm:text-lg text-[var(--text-secondary)] leading-relaxed max-w-2xl">
              Find the right-sized packaging for every product. Reduce unnecessary packaging material
              while maintaining product protection.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={onStartDemo}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-sm font-semibold shadow-xs transition-colors cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current" />
                Try Live Demo
              </button>

              <button
                type="button"
                onClick={() => onNavigate('optimize')}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] border border-[var(--border-strong)] text-sm font-semibold transition-colors cursor-pointer"
              >
                <Sliders className="w-4 h-4 text-[var(--brand-text)]" />
                Optimize Packaging
              </button>

              <button
                type="button"
                onClick={scrollToHowItWorks}
                className="inline-flex items-center gap-1.5 px-3.5 py-3 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)] text-sm font-medium transition-colors cursor-pointer"
              >
                <HelpCircle className="w-4 h-4" />
                How It Works
              </button>
            </div>

            <p className="text-xs text-[var(--text-secondary)]">
              100% browser-based · No sign-up required ·{' '}
              <button
                type="button"
                onClick={onOpenLibrary}
                className="font-medium text-[var(--brand-text)] hover:underline underline-offset-2 cursor-pointer"
              >
                {boxes.length} packaging options ready
              </button>
            </p>
          </div>

          <div className="lg:col-span-5">
            {webglReady ? (
              <WebGLErrorBoundary fallback={<HeroSvgFallback />}>
                <Suspense fallback={<HeroSvgFallback />}>
                  <HeroPackaging3D onWebGLUnavailable={() => setWebglReady(false)} />
                </Suspense>
              </WebGLErrorBoundary>
            ) : (
              <HeroSvgFallback />
            )}
          </div>
        </div>
      </section>

      {/* Compact Visual How It Works Diagram */}
      <section
        id="how-it-works"
        className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-6 shadow-xs space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
            How PackLess Works
          </h2>
          <span className="text-xs text-[var(--text-secondary)]">4-step deterministic analysis</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {HOW_IT_WORKS_STEPS.map((item, idx) => {
            const Icon = item.icon;
            return (
              <div
                key={item.step}
                className="relative rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] p-4 flex flex-col justify-between gap-2"
              >
                <div className="flex items-center justify-between">
                  <div className="inline-flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-[var(--brand-primary)] text-white text-xs font-bold flex items-center justify-center">
                      {item.step}
                    </span>
                    <span className="text-sm font-semibold text-[var(--text-primary)]">
                      {item.title}
                    </span>
                  </div>
                  <Icon className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
                </div>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{item.desc}</p>
                {idx < HOW_IT_WORKS_STEPS.length - 1 && (
                  <ArrowRight className="hidden lg:block w-4 h-4 text-[var(--text-secondary)] absolute -right-3.5 top-1/2 -translate-y-1/2 z-10 bg-[var(--bg-surface)] rounded-full" />
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Sample Demo Scenarios */}
      <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[var(--brand-text)]" />
              Sample Demo Scenarios
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              Click any sample SKU below to run the real optimization engine and inspect its 3D fit.
            </p>
          </div>
          <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-[var(--bg-sage)] text-[var(--brand-text)] self-start">
            Sample Data Only
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {SAMPLE_SCENARIOS.map((scenario) => (
            <button
              key={scenario.id}
              type="button"
              onClick={() => onLoadScenario(scenario)}
              className="text-left rounded-lg border border-[var(--border-default)] hover:border-[var(--brand-text)] hover:bg-[var(--bg-sage)] p-4 transition-colors group cursor-pointer flex flex-col justify-between gap-3"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--brand-text)]">
                    {scenario.label}
                  </span>
                  <span
                    className={`text-[11px] font-medium px-2 py-0.5 rounded-full shrink-0 ${
                      scenario.product.fragile
                        ? 'bg-[var(--amber-bg)] text-[var(--amber-text)]'
                        : 'bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] border border-[var(--border-default)]'
                    }`}
                  >
                    {scenario.product.fragile ? 'Fragile' : 'Standard'}
                  </span>
                </div>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {scenario.description}
                </p>
              </div>
              <div className="text-xs font-semibold text-[var(--brand-text)] inline-flex items-center gap-1">
                Run Demo Calculation <ArrowRight className="w-3.5 h-3.5" />
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Saved Optimizations */}
      {savedOptimizations.length > 0 && (
        <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                <Box className="w-4 h-4 text-[var(--brand-text)]" />
                Your Saved Optimizations ({savedOptimizations.length})
              </h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                Stored locally in your browser. Reopen or simulate multi-order impact.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('impact')}
              className="text-xs font-semibold text-[var(--brand-text)] hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              View Impact <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[var(--border-default)] text-xs text-[var(--text-secondary)] uppercase tracking-wider">
                  <th className="py-2 pr-4 font-semibold">Product</th>
                  <th className="py-2 pr-4 font-semibold">Baseline → Recommended</th>
                  <th className="py-2 pr-4 font-semibold">Est. Material Saved</th>
                  <th className="py-2 pr-4 font-semibold">Volume Reduced</th>
                  <th className="py-2 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-default)]">
                {savedOptimizations.slice(0, 4).map((item) => (
                  <tr key={item.id} className="hover:bg-[var(--bg-surface-subtle)]">
                    <td className="py-2.5 pr-4 font-medium text-[var(--text-primary)]">
                      {item.product.name}
                    </td>
                    <td className="py-2.5 pr-4 text-xs text-[var(--text-secondary)]">
                      <span>{item.baselineBoxName}</span>{' '}
                      <span className="mx-1">→</span>{' '}
                      <span className="font-semibold text-[var(--brand-text)]">
                        {item.recommendedBoxName}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-xs font-semibold text-[var(--brand-text)]">
                      {formatArea(item.surfaceAreaSavedCm2)} ({formatMass(item.cardboardMassSavedG)})
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-xs text-[var(--text-primary)]">
                      {formatVolume(item.volumeReducedCm3)}
                    </td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => onLoadSaved(item)}
                        className="text-xs font-semibold text-[var(--brand-text)] hover:underline cursor-pointer"
                      >
                        Open
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
