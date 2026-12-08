import React from 'react';
import { ArrowRight, Cpu, Leaf, Lock, Scale, ShieldCheck } from 'lucide-react';
import { AppTab } from '../types/packaging';

interface AboutViewProps {
  onNavigate: (tab: AppTab) => void;
  onStartDemo: () => void;
}

export const AboutView: React.FC<AboutViewProps> = ({ onNavigate, onStartDemo }) => {
  return (
    <div className="space-y-6 max-w-4xl mx-auto animate-fade-up">
      <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-6 sm:p-8 shadow-xs space-y-4">
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--bg-sage)] border border-[var(--border-sage)] text-[var(--brand-text)] text-xs font-medium">
          <Leaf className="w-3.5 h-3.5" />
          Green Shift Hacks 2026
        </div>
        <h1 className="text-2xl font-bold text-[var(--text-primary)]">About PackLess</h1>
        <p className="text-sm sm:text-base text-[var(--text-secondary)] leading-relaxed">
          PackLess is a frontend-only smart packaging assistant built to help small and medium
          e-commerce businesses replace oversized shipping cartons with right-sized boxes—reducing
          cardboard waste and empty void space without compromising product protection.
        </p>
        <div className="flex flex-wrap gap-3 pt-1">
          <button
            type="button"
            onClick={onStartDemo}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-white text-sm font-semibold cursor-pointer"
          >
            Try Live Demo
            <ArrowRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate('optimize')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[var(--border-strong)] hover:bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] text-sm font-medium cursor-pointer"
          >
            Open Optimizer
          </button>
        </div>
      </section>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-2.5">
          <h2 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
            <Cpu className="w-4 h-4 text-[var(--brand-text)]" />
            Real Deterministic Optimization Engine
          </h2>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            No fake AI or hardcoded recommendations. PackLess normalizes all units (`mm`, `cm`,
            `in`, `g`, `kg`, `lb`), checks up to 6 axis-aligned product rotations (respecting
            upright-only constraints), reserves protective side clearance, and ranks suitable
            boxes by cardboard surface area or estimated board mass.
          </p>
        </section>

        <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-2.5">
          <h2 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[var(--brand-text)]" />
            Protection &amp; Reuse First
          </h2>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            Three decision modes—Balanced Optimization, Maximum Material Savings, and Maximum
            Product Protection—adjust priorities while enforcing minimum safety clearance floors.
            Clean reusable packaging is prioritized when suitable; damaged or contaminated boxes
            are strictly excluded.
          </p>
        </section>

        <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-2.5">
          <h2 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
            <Scale className="w-4 h-4 text-[var(--brand-text)]" />
            Transparent Environmental Estimates
          </h2>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            Cardboard surface area is estimated using exterior dimensions{' '}
            <span className="font-mono text-[var(--text-primary)]">2 × (L×W + L×H + W×H)</span> and
            board weight via <span className="font-mono text-[var(--text-primary)]">Area_m² × GSM</span>.
            Volume reduction and cardboard savings are reported separately, and unverified carbon
            claims are intentionally omitted.
          </p>
        </section>

        <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-2.5">
          <h2 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
            <Lock className="w-4 h-4 text-[var(--brand-text)]" />
            100% Client-Side &amp; Hardened
          </h2>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            Runs entirely in your browser using React, TypeScript, and Vite with no backend or API
            keys. All inputs, CSV exports, filenames, and LocalStorage payloads are schema-validated
            and protected against formula injection and XSS.
          </p>
        </section>
      </div>
    </div>
  );
};
