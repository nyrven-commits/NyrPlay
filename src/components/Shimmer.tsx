import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';

export const ShimmerCard: React.FC<{ className?: string }> = ({ className = '' }) => (
  <motion.div
    initial={{ opacity: 0, scale: 0.97 }}
    animate={{ opacity: 1, scale: 1 }}
    exit={{ opacity: 0, scale: 0.97 }}
    transition={{ duration: 0.22 }}
    className={`p-3.5 rounded-xl liquid-glass border border-white/15 flex flex-col gap-3 ${className}`}
    aria-hidden="true"
  >
    <div className="aspect-square w-full rounded-lg image-skeleton" />
    <div className="flex flex-col gap-2 px-1 pb-1">
      <div className="h-3.5 w-3/4 rounded-full shimmer-surface" />
      <div className="h-2.5 w-2/5 rounded-full shimmer-surface" />
    </div>
  </motion.div>
);

export const ShimmerRow: React.FC<{ className?: string }> = ({ className = '' }) => (
  <motion.div
    initial={{ opacity: 0, y: 6 }}
    animate={{ opacity: 1, y: 0 }}
    exit={{ opacity: 0, y: -6 }}
    transition={{ duration: 0.2 }}
    className={`px-5 py-3.5 flex items-center justify-between gap-4 ${className}`}
    aria-hidden="true"
  >
    <div className="flex items-center gap-3.5 flex-1 min-w-0">
      <div className="w-11 h-11 rounded-md image-skeleton shrink-0" />
      <div className="flex flex-col gap-2 flex-1 min-w-0">
        <div className="h-3.5 w-2/5 rounded-full shimmer-surface" />
        <div className="h-2.5 w-1/4 rounded-full shimmer-surface" />
      </div>
    </div>
    <div className="h-2.5 w-12 rounded-full shimmer-surface shrink-0" />
  </motion.div>
);

interface LiquidImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  wrapperClassName?: string;
}

export const LiquidImage: React.FC<LiquidImageProps> = ({
  src,
  alt = '',
  className = '',
  wrapperClassName = '',
  referrerPolicy = 'no-referrer',
  loading = 'lazy',
  ...rest
}) => {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const loaded = typeof src === 'string' && loadedSrc === src;

  useEffect(() => {
    const image = imgRef.current;
    if (!image || !src) return;
    if (image.complete && image.naturalWidth > 0 && image.getAttribute('src') === src) {
      setLoadedSrc(src);
    }
  }, [src]);

  const hasPositionClass = /\b(absolute|fixed|sticky|relative)\b/.test(wrapperClassName);

  return (
    <div className={`${hasPositionClass ? '' : 'relative '}overflow-hidden ${wrapperClassName}`}>
      {!loaded && <div className="image-skeleton image-skeleton-overlay" aria-hidden="true" />}
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        loading={loading}
        decoding="async"
        referrerPolicy={referrerPolicy}
        onLoad={() => setLoadedSrc(typeof src === 'string' ? src : null)}
        onError={() => setLoadedSrc(typeof src === 'string' ? src : null)}
        className={`transition-opacity duration-500 ${loaded ? 'opacity-100' : 'opacity-0'} ${className}`}
        {...rest}
      />
    </div>
  );
};
