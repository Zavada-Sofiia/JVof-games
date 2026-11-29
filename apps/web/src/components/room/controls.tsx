import type { ReactNode } from 'react';

/** Картка-рядок налаштування: іконка, назва, підказка і керування праворуч */
export function SettingRow({ icon, title, hint, children }: { icon: string; title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="setting-row">
      <span className="setting-icon" aria-hidden>
        {icon}
      </span>
      <div className="grow">
        <div className="setting-title">{title}</div>
        {hint && <div className="faint">{hint}</div>}
      </div>
      {children}
    </div>
  );
}

export function Toggle({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`switch ${checked ? 'on' : ''}`}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  );
}

export function Stepper({
  value,
  min,
  max,
  step = 1,
  unit,
  onChange,
  disabled,
  label,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (v: number) => void;
  disabled?: boolean;
  label: string;
}) {
  const set = (v: number) => onChange(Math.min(max, Math.max(min, v)));
  return (
    <div className="stepper" aria-label={label}>
      <span className="stepper-value">
        {value}
        {unit && <small> {unit}</small>}
      </span>
      <button type="button" disabled={disabled || value <= min} onClick={() => set(value - step)} aria-label={`${label}: менше`}>
        −
      </button>
      <button type="button" disabled={disabled || value >= max} onClick={() => set(value + step)} aria-label={`${label}: більше`}>
        +
      </button>
    </div>
  );
}

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  disabled,
}: {
  options: { value: T; label: string }[];
  value: T | null;
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="segmented">
      {options.map((o) => (
        <button key={String(o.value)} type="button" className={o.value === value ? 'active' : ''} disabled={disabled} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Велика картка вибору (тип гри, регламент, роль) */
export function ChoiceCard({
  icon,
  title,
  hint,
  active,
  onClick,
  disabled,
  badge,
}: {
  icon: string;
  title: string;
  hint?: string;
  active: boolean;
  onClick?: () => void;
  disabled?: boolean;
  badge?: string;
}) {
  return (
    <button type="button" className={`choice-card ${active ? 'active' : ''}`} onClick={onClick} disabled={disabled} aria-pressed={active}>
      <span className="choice-icon" aria-hidden>
        {icon}
      </span>
      <span className="grow" style={{ textAlign: 'left' }}>
        <span className="choice-title">
          {title} {badge && <span className="badge accent">{badge}</span>}
        </span>
        {hint && <span className="faint choice-hint">{hint}</span>}
      </span>
      <span className="choice-check" aria-hidden>
        {active ? '✓' : ''}
      </span>
    </button>
  );
}
