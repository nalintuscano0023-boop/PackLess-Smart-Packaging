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
          PackLess helps businesses choose better-sized boxes—cutting unnecessary cardboard waste
          while keeping every product safely protected.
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
        <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-2">
          <h2 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
            <Cpu className="w-4 h-4 text-[var(--brand-text)]" />
            Smart Fit Checking
          </h2>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            Tests valid product orientations, leaves required protection space, and picks the
            smallest suitable box from your available options.
          </p>
        </section>

        <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-2">
          <h2 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[var(--brand-text)]" />
            Protection &amp; Reuse First
          </h2>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            Switch between Balanced, Material Efficiency, and Best Protection goals. Safe reusable
            boxes are prioritized while damaged ones are excluded.
          </p>
        </section>

        <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-2">
          <h2 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
            <Scale className="w-4 h-4 text-[var(--brand-text)]" />
            Honest Savings Estimates
          </h2>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            Savings are estimated from your entered box dimensions and material specs—no fake AI
            guesses or unverified carbon claims.
          </p>
          <details className="text-xs pt-1">
            <summary className="font-semibold text-[var(--brand-text)] cursor-pointer hover:underline">
              View calculation details
            </summary>
            <p className="mt-1.5 text-[11px] text-[var(--text-secondary)] font-mono">
              Surface Area = 2×(L×W + L×H + W×H) · Est. Mass = (Area cm² / 10,000) × Board GSM
            </p>
          </details>
        </section>

        <section className="bg-[var(--bg-surface)] rounded-xl border border-[var(--border-default)] p-5 shadow-xs space-y-2">
          <h2 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
            <Lock className="w-4 h-4 text-[var(--brand-text)]" />
            Private &amp; Browser-Only
          </h2>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            Runs locally in your browser with validated inputs, safe CSV exports, and no backend or
            account setup.
          </p>
        </section>
      </div>
    </div>
  );
};
