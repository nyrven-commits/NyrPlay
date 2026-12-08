import React from 'react';
import { ADMIN_TIER_STYLE, getTierMetaByName } from '../utils/listeningTiers';

export interface TierBadgeProps {
  tier?: string | null;
  isAdmin?: boolean;
  size?: 'xs' | 'sm' | 'md';
  onClick?: () => void;
  title?: string;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<TierBadgeProps['size']>, string> = {
  xs: 'px-2 py-0.5 text-[10px] gap-1',
  sm: 'px-2.5 py-0.5 text-[11px] gap-1.5',
  md: 'px-3 py-1 text-label-sm gap-1.5',
};

const CrownSvg: React.FC<{ className?: string }> = ({ className = 'w-3.5 h-3.5' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M3.5 18.5h17a1 1 0 0 1 0 2h-17a1 1 0 0 1 0-2ZM3.1 7.6l4.6 4.1 3.5-5.6a1 1 0 0 1 1.6 0l3.5 5.6 4.6-4.1a1 1 0 0 1 1.65.94l-1.55 7.96a1 1 0 0 1-.98.8H4.98a1 1 0 0 1-.98-.8L2.45 8.54A1 1 0 0 1 3.1 7.6Z" />
  </svg>
);

export const TierBadge: React.FC<TierBadgeProps> = ({
  tier,
  isAdmin = false,
  size = 'sm',
  onClick,
  title,
  className = '',
}) => {
  const admin = Boolean(isAdmin || (tier || '').trim().toUpperCase() === 'ADMIN');
  const meta = getTierMetaByName(tier);

  const style: React.CSSProperties = admin
    ? {
        background: ADMIN_TIER_STYLE.bgTint,
        color: ADMIN_TIER_STYLE.colorHex,
        borderColor: ADMIN_TIER_STYLE.borderTint,
        boxShadow: `0 0 14px ${ADMIN_TIER_STYLE.glowTint}`,
      }
    : {
        backgroundColor: meta.bgTint,
        color: meta.colorHex,
        borderColor: meta.borderTint,
        boxShadow: meta.id === 'god' ? `0 0 12px ${meta.glowTint}` : undefined,
      };

  const baseCls = `inline-flex items-center rounded-full border font-mono font-semibold uppercase tracking-wider leading-none shrink-0 select-none ${
    SIZE_CLASSES[size]
  } ${
    onClick ? 'cursor-pointer transition-transform hover:scale-105 active:scale-95' : ''
  } ${className}`;

  const content = (
    <>
      {admin ? (
        <CrownSvg className={size === 'xs' ? 'w-2.5 h-2.5 shrink-0' : 'w-3.5 h-3.5 shrink-0'} />
      ) : (
        <span
          className={size === 'xs' ? 'w-1.5 h-1.5 rounded-full shrink-0' : 'w-2 h-2 rounded-full shrink-0'}
          style={{ backgroundColor: meta.colorHex }}
          aria-hidden="true"
        />
      )}
      <span>{admin ? ADMIN_TIER_STYLE.label : meta.label}</span>
    </>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} title={title} style={style} className={baseCls}>
        {content}
      </button>
    );
  }

  return (
    <span title={title} style={style} className={baseCls}>
      {content}
    </span>
  );
};
