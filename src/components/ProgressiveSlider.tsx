import React from 'react';

interface ProgressiveSliderProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit: string;
  secondaryValue?: string;
  onChange: (value: number) => void;
  showSign?: boolean;
  decimals?: number;
  disabled?: boolean;
}

export const ProgressiveSlider: React.FC<ProgressiveSliderProps> = ({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  secondaryValue,
  onChange,
  showSign = false,
  decimals = 0,
  disabled = false,
}) => {
  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  const formatted =
    (showSign && value > 0 ? '+' : '') +
    (Math.abs(value) < 1e-6 ? 0 : value).toFixed(decimals);

  return (
    <div className={`space-y-1.5 ${disabled ? 'opacity-50 pointer-events-none' : ''}`}>
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-[13px] font-semibold text-slate-800 leading-tight">
          {label}
        </label>
        <div className="flex items-baseline gap-1 shrink-0">
          <span className="font-mono-num text-[14px] font-bold text-emerald-700">
            {formatted}
          </span>
          <span className="font-mono-num text-[11px] font-semibold text-slate-500">
            {unit}
          </span>
          {secondaryValue && (
            <span className="font-mono-num text-[11px] font-medium text-sky-700 ml-1">
              ({secondaryValue})
            </span>
          )}
        </div>
      </div>

      <div className="relative flex items-center py-1">
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(parseFloat(e.target.value))}
          className="emerald-slider"
          style={{
            background: `linear-gradient(to right, #059669 0%, #059669 ${pct}%, #d1fae5 ${pct}%, #d1fae5 100%)`,
          }}
        />
      </div>

      <div className="flex justify-between font-mono-num text-[10px] text-slate-400 select-none">
        <span>
          {showSign && min > 0 ? `+${min}` : min} {unit}
        </span>
        {min < 0 && max > 0 && <span>0</span>}
        <span>
          {showSign && max > 0 ? `+${max}` : max} {unit}
        </span>
      </div>
    </div>
  );
};
