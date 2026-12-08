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

const HeroSvgFallback: React.FC = () => (
  <div className="relative rounded-xl border border-[#d6e2d9] bg-[#eef3ef] p-4 h-64 sm:h-76 flex flex-col justify-between">
    <div className="flex items-center justify-between text-[11px]">
      <span className="bg-white/95 border border-[#e6e3dc] rounded-md px-2.5 py-1 font-semibold text-[#14532d]">
        Sample Right-Sizing · 44×34×24 → 36×18×9 cm
      </span>
      <span className="text-[#5c645e] font-medium">2D Diagram</span>
    </div>
    <svg viewBox="0 0 320 180" className="w-full h-44" role="img" aria-label="2D comparison between oversized and right-sized box">
      {/* Oversized outer dashed */}
      <rect x="35" y="18" width="250" height="140" rx="4" fill="#e6e3dc" fillOpacity="0.35" stroke="#848f87" strokeDasharray="5 4" strokeWidth="1.5" />
      <text x="45" y="34" fontSize="10" fill="#5c645e" fontWeight="600">Oversized Legacy Box (44×34×24 cm)</text>
      {/* Recommended inner */}
      <rect x="75" y="64" width="170" height="62" rx="4" fill="#cfe2d4" fillOpacity="0.7" stroke="#14532d" strokeWidth="2" />
      {/* Cushion zone */}
      <rect x="85" y="72" width="150" height="46" rx="2" fill="none" stroke="#16a34a" strokeDasharray="3 2" strokeWidth="1" />
      {/* Product */}
      <rect x="92" y="78" width="136" height="34" rx="2" fill="#0f766e" />
      <text x="160" y="99" textAnchor="middle" fontSize="10" fill="#ffffff" fontWeight="600">Product + Protection Fit</text>
    </svg>
    <div className="text-[11px] text-[#5c645e] text-center">
      Right-sized carton eliminates unused internal air while preserving protection clearance.
    </div>
  </div>
);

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
      {/* Premium Hero Section: Crisp 2D Copy + One Purposeful 3D Illustration */}
      <section className="bg-white rounded-xl border border-[#e6e3dc] p-6 sm:p-8 lg:p-10 shadow-xs">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 space-y-4">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#eef3ef] border border-[#cfe0d3] text-[#14532d] text-xs font-medium">
              <Leaf className="w-3.5 h-3.5" />
              Smart Packaging Optimization · Green Shift Hacks 2026
            </div>

            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#181a18] leading-[1.15]">
              PackLess — Ship Smarter. Waste Less.
            </h1>

            <p className="text-base sm:text-lg text-[#5c645e] leading-relaxed max-w-2xl">
              Find the right-sized packaging for every product. Reduce unnecessary packaging material
              while maintaining product protection.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={onStartDemo}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-[#14532d] hover:bg-[#114224] text-white text-sm font-semibold shadow-xs transition-colors cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current" />
                Try Live Demo
              </button>

              <button
                type="button"
                onClick={() => onNavigate('optimize')}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-white hover:bg-[#f7f6f2] text-[#181a18] border border-[#d6d3cb] text-sm font-semibold transition-colors cursor-pointer"
              >
                <Sliders className="w-4 h-4 text-[#14532d]" />
                Optimize Packaging
              </button>

              <button
                type="button"
                onClick={scrollToHowItWorks}
                className="inline-flex items-center gap-1.5 px-3.5 py-3 rounded-lg text-[#5c645e] hover:text-[#181a18] hover:bg-[#f7f6f2] text-sm font-medium transition-colors cursor-pointer"
              >
                <HelpCircle className="w-4 h-4" />
                How It Works
              </button>
            </div>

            <p className="text-xs text-[#5c645e]">
              100% browser-based · No sign-up required ·{' '}
              <button
                type="button"
                onClick={onOpenLibrary}
                className="font-medium text-[#14532d] hover:underline underline-offset-2 cursor-pointer"
              >
                {boxes.length} packaging options ready
              </button>
            </p>
          </div>

          {/* Purposeful 3D Illustration with 2D Fallback */}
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
        className="bg-white rounded-xl border border-[#e6e3dc] p-6 shadow-xs space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#5c645e]">
            How PackLess Works
          </h2>
          <span className="text-xs text-[#5c645e]">4-step deterministic analysis</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {HOW_IT_WORKS_STEPS.map((item, idx) => {
            const Icon = item.icon;
            return (
              <div
                key={item.step}
                className="relative rounded-lg border border-[#e6e3dc] bg-[#f7f6f2]/80 p-4 flex flex-col justify-between gap-2"
              >
                <div className="flex items-center justify-between">
                  <div className="inline-flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-[#14532d] text-white text-xs font-bold flex items-center justify-center">
                      {item.step}
                    </span>
                    <span className="text-sm font-semibold text-[#181a18]">{item.title}</span>
                  </div>
                  <Icon className="w-4 h-4 text-[#14532d] shrink-0" />
                </div>
                <p className="text-xs text-[#5c645e] leading-relaxed">{item.desc}</p>
                {idx < HOW_IT_WORKS_STEPS.length - 1 && (
                  <ArrowRight className="hidden lg:block w-4 h-4 text-[#9ea6a0] absolute -right-3.5 top-1/2 -translate-y-1/2 z-10 bg-white rounded-full" />
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Sample Demo Scenarios */}
      <section className="bg-white rounded-xl border border-[#e6e3dc] p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#181a18] flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#14532d]" />
              Sample Demo Scenarios
            </h2>
            <p className="text-xs text-[#5c645e] mt-0.5">
              Click any sample SKU below to run the real optimization engine and inspect its 3D fit.
            </p>
          </div>
          <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-[#eef3ef] text-[#14532d] self-start">
            Sample Data Only
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {SAMPLE_SCENARIOS.map((scenario) => (
            <button
              key={scenario.id}
              type="button"
              onClick={() => onLoadScenario(scenario)}
              className="text-left rounded-lg border border-[#e6e3dc] hover:border-[#14532d] hover:bg-[#eef3ef]/40 p-4 transition-colors group cursor-pointer flex flex-col justify-between gap-3"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[#181a18] group-hover:text-[#14532d]">
                    {scenario.label}
                  </span>
                  <span
                    className={`text-[11px] font-medium px-2 py-0.5 rounded-full shrink-0 ${
                      scenario.product.fragile
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-[#f7f6f2] text-[#5c645e] border border-[#e6e3dc]'
                    }`}
                  >
                    {scenario.product.fragile ? 'Fragile' : 'Standard'}
                  </span>
                </div>
                <p className="text-xs text-[#5c645e] leading-relaxed">{scenario.description}</p>
              </div>
              <div className="text-xs font-semibold text-[#14532d] inline-flex items-center gap-1">
                Run Demo Calculation <ArrowRight className="w-3.5 h-3.5" />
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Saved Optimizations */}
      {savedOptimizations.length > 0 && (
        <section className="bg-white rounded-xl border border-[#e6e3dc] p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-[#181a18] flex items-center gap-2">
                <Box className="w-4 h-4 text-[#14532d]" />
                Your Saved Optimizations ({savedOptimizations.length})
              </h2>
              <p className="text-xs text-[#5c645e] mt-0.5">
                Stored locally in your browser. Reopen or simulate multi-order impact.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('impact')}
              className="text-xs font-semibold text-[#14532d] hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              View Impact <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#e6e3dc] text-xs text-[#5c645e] uppercase tracking-wider">
                  <th className="py-2 pr-4 font-semibold">Product</th>
                  <th className="py-2 pr-4 font-semibold">Baseline → Recommended</th>
                  <th className="py-2 pr-4 font-semibold">Est. Material Saved</th>
                  <th className="py-2 pr-4 font-semibold">Volume Reduced</th>
                  <th className="py-2 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#efede8]">
                {savedOptimizations.slice(0, 4).map((item) => (
                  <tr key={item.id} className="hover:bg-[#f7f6f2]/70">
                    <td className="py-2.5 pr-4 font-medium text-[#181a18]">{item.product.name}</td>
                    <td className="py-2.5 pr-4 text-xs text-[#5c645e]">
                      <span>{item.baselineBoxName}</span>{' '}
                      <span className="mx-1">→</span>{' '}
                      <span className="font-semibold text-[#14532d]">
                        {item.recommendedBoxName}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-xs font-semibold text-[#14532d]">
                      {formatArea(item.surfaceAreaSavedCm2)} ({formatMass(item.cardboardMassSavedG)})
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-xs text-[#181a18]">
                      {formatVolume(item.volumeReducedCm3)}
                    </td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => onLoadSaved(item)}
                        className="text-xs font-semibold text-[#14532d] hover:underline cursor-pointer"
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
