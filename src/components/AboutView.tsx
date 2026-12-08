import React from 'react';
import {
  ArrowRight,
  Cpu,
  Leaf,
  Lock,
  Scale,
  ShieldCheck,
} from 'lucide-react';
import { AppTab } from '../types/packaging';

interface AboutViewProps {
  onNavigate: (tab: AppTab) => void;
  onStartDemo: () => void;
}

export const AboutView: React.FC<AboutViewProps> = ({ onNavigate, onStartDemo }) => {
  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      <section className="bg-white rounded-xl border border-[#e6e3dc] p-6 sm:p-8 shadow-xs space-y-4 animate-fade-up">
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#eef3ef] border border-[#cfe0d3] text-[#14532d] text-xs font-medium">
          <Leaf className="w-3.5 h-3.5" />
          Green Shift Hacks 2026
        </div>
        <h1 className="text-2xl font-bold text-[#181a18]">
          About PackLess
        </h1>
        <p className="text-sm sm:text-base text-[#5c645e] leading-relaxed">
          PackLess is a frontend-only smart packaging assistant built to help small and medium
          e-commerce businesses replace oversized shipping cartons with right-sized boxes—reducing
          cardboard waste and empty void space without compromising product protection.
        </p>
        <div className="flex flex-wrap gap-3 pt-1">
          <button
            type="button"
            onClick={onStartDemo}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#14532d] hover:bg-[#114224] text-white text-sm font-semibold cursor-pointer"
          >
            Try Live Demo
            <ArrowRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate('optimize')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[#d6d3cb] hover:bg-[#f7f6f2] text-[#181a18] text-sm font-medium cursor-pointer"
          >
            Open Optimizer
          </button>
        </div>
      </section>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-2.5">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Cpu className="w-4 h-4 text-emerald-700" />
            Real Deterministic Optimization Engine
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            No fake AI or hardcoded recommendations. PackLess normalizes all units (`mm`, `cm`,
            `in`, `g`, `kg`, `lb`), checks up to 6 axis-aligned product rotations (respecting
            upright-only constraints), reserves protective side clearance, and ranks suitable
            boxes by cardboard surface area or estimated board mass.
          </p>
        </section>

        <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-2.5">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-700" />
            Protection &amp; Reuse First
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Three decision modes—Balanced Optimization, Maximum Material Savings, and Maximum
            Product Protection—adjust priorities while enforcing minimum safety clearance floors.
            Clean reusable packaging is prioritized when suitable; damaged or contaminated boxes
            are strictly excluded.
          </p>
        </section>

        <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-2.5">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Scale className="w-4 h-4 text-emerald-700" />
            Transparent Environmental Estimates
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Cardboard surface area is estimated using exterior dimensions{' '}
            <span className="font-mono text-slate-800">2 × (L×W + L×H + W×H)</span> and board
            weight via <span className="font-mono text-slate-800">Area_m² × GSM</span>. Volume
            reduction and cardboard savings are reported separately, and unverified carbon claims
            are intentionally omitted.
          </p>
        </section>

        <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-2.5">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Lock className="w-4 h-4 text-emerald-700" />
            100% Client-Side &amp; Hardened
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Runs entirely in your browser using React, TypeScript, and Vite with no backend or API
            keys. All inputs, CSV exports, filenames, and LocalStorage payloads are schema-validated
            and protected against formula injection and XSS.
          </p>
        </section>
      </div>
    </div>
  );
};
