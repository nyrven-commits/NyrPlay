import React from 'react';

interface GlassCheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  ariaLabel?: string;
  className?: string;
}

export const GlassCheckbox: React.FC<GlassCheckboxProps> = ({
  checked,
  onChange,
  label,
  ariaLabel,
  className = '',
}) => {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={ariaLabel ?? label}
      onClick={() => onChange(!checked)}
      className={`group inline-flex items-center gap-2.5 text-left select-none cursor-pointer focus:outline-none ${className}`}
    >
      <span
        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-all duration-150 ${
          checked
            ? 'bg-dark-primary-container border-dark-primary text-dark-on-primary-container shadow-[0_0_12px_rgba(124,58,237,0.45)]'
            : 'bg-black/10 dark:bg-dark-surface-container-low/80 border-black/20 dark:border-white/25 group-hover:border-dark-primary/60'
        }`}
      >
        <span
          className={`material-symbols-outlined text-[15px] leading-none font-bold transition-all duration-150 ${
            checked ? 'opacity-100 scale-100' : 'opacity-0 scale-50'
          }`}
        >
          check
        </span>
      </span>
      {label && (
        <span className="font-body text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant group-hover:text-light-on-surface dark:group-hover:text-dark-on-surface transition-colors">
          {label}
        </span>
      )}
    </button>
  );
};
