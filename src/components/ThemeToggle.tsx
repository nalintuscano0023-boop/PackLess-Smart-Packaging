import React from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { ThemePreference } from '../security/sanitize';
import { useTheme } from '../theme/useTheme';

const OPTIONS: Array<{
  id: ThemePreference;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'light', label: 'Light theme', icon: Sun },
  { id: 'dark', label: 'Dark theme', icon: Moon },
  { id: 'system', label: 'System default theme', icon: Monitor },
];

export const ThemeToggle: React.FC = () => {
  const { themePreference, setThemePreference } = useTheme();

  return (
    <div
      role="group"
      aria-label="Color theme"
      className="inline-flex items-center rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-subtle)] p-0.5 shrink-0"
    >
      {OPTIONS.map(({ id, label, icon: Icon }) => {
        const active = themePreference === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => setThemePreference(id)}
            aria-label={label}
            aria-pressed={active}
            title={label}
            className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              active
                ? 'bg-[var(--bg-surface)] text-[var(--brand-text)] shadow-2xs border border-[var(--border-default)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span className="hidden xl:inline capitalize">{id}</span>
          </button>
        );
      })}
    </div>
  );
};
