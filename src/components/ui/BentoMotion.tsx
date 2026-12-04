import React, { useEffect, useState } from 'react';
import {
  animate,
  motion,
  useMotionValue,
  type HTMLMotionProps,
  type Variants,
} from 'framer-motion';

export const BENTO_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const bentoContainerVariants: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.05,
      delayChildren: 0.02,
    },
  },
};

export const bentoItemVariants: Variants = {
  hidden: { opacity: 0, y: 12 },
  visible: {
    opacity: 1,
    y: 0,
    transition: {
      duration: 0.28,
      ease: BENTO_EASE,
    },
  },
};

/**
 * Smoothly animates numeric KPI values whenever formula weights, active tabs,
 * or Family Role [FR] / Venue [IL] slicers update.
 */
interface AnimatedCounterProps {
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
  duration?: number;
}

export const AnimatedCounter: React.FC<AnimatedCounterProps> = ({
  value,
  decimals = 0,
  prefix = '',
  suffix = '',
  className = '',
  duration = 0.45,
}) => {
  const safeTarget = Number.isFinite(value) ? value : 0;
  const motionVal = useMotionValue(safeTarget);
  const [display, setDisplay] = useState<string>(
    decimals > 0 ? safeTarget.toFixed(decimals) : String(Math.round(safeTarget))
  );

  useEffect(() => {
    const controls = animate(motionVal, safeTarget, {
      duration,
      ease: BENTO_EASE,
      onUpdate: (latest) => {
        setDisplay(decimals > 0 ? latest.toFixed(decimals) : String(Math.round(latest)));
      },
    });
    return () => controls.stop();
  }, [safeTarget, decimals, duration, motionVal]);

  return (
    <span className={`tabular-nums ${className}`}>
      {prefix}
      {display}
      {suffix}
    </span>
  );
};

export interface AnimatedStatCardProps {
  label: string;
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  secondaryMetric?: string;
  subLabel?: string;
  badge?: React.ReactNode;
  accentDotColor?: string;
  icon?: React.ReactNode;
  isSelected?: boolean;
  tone?: 'neutral' | 'positive' | 'negative' | 'brand';
  onClick?: () => void;
  className?: string;
  children?: React.ReactNode;
}

/**
 * Reusable Dashboard V14 Executive Glassmorphism KPI card with Framer Motion hover lift,
 * animated numeric counters, and full Light (#FDFCF8) + Dark (#0a0a0c) theme support.
 */
export const AnimatedStatCard: React.FC<AnimatedStatCardProps> = ({
  label,
  value,
  decimals = 0,
  prefix = '',
  suffix = '',
  secondaryMetric,
  subLabel,
  badge,
  accentDotColor,
  icon,
  isSelected = false,
  tone = 'neutral',
  onClick,
  className = '',
  children,
}) => {
  const toneRing =
    tone === 'positive'
      ? 'ring-2 ring-[#10B981]/50 bg-[#ECFDF5]/90! dark:bg-[#10B981]/15!'
      : tone === 'negative'
      ? 'ring-2 ring-[#ED5353]/50 bg-[#FEF2F2]/90! dark:bg-[#ED5353]/15!'
      : tone === 'brand'
      ? 'ring-2 ring-[#528BCA]/50 bg-[#EAF1FA]/90! dark:bg-[#528BCA]/20!'
      : 'ring-2 ring-[#528BCA]/45 bg-[#DCE8F7]/80! dark:bg-[#528BCA]/20!';

  const baseClasses = `glass-bento-card rounded-2xl p-5 text-left transition-colors duration-300 ${
    isSelected ? toneRing : ''
  } ${onClick ? 'cursor-pointer select-none' : ''} ${className}`;

  const content = (
    <>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          {icon ? (
            <span className="shrink-0">{icon}</span>
          ) : accentDotColor ? (
            <span
              className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: accentDotColor }}
            />
          ) : null}
          <span className="font-heading text-xs sm:text-[13px] font-semibold text-[#0F172A] dark:text-[#F8FAFC]! whitespace-nowrap truncate">
            {label}
          </span>
        </div>
        {badge && <div className="shrink-0 flex items-center">{badge}</div>}
      </div>

      <div className="mt-3 flex items-baseline gap-2 flex-wrap">
        <AnimatedCounter
          value={value}
          decimals={decimals}
          prefix={prefix}
          suffix={suffix}
          className="font-heading text-2xl sm:text-3xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]!"
        />
        {secondaryMetric && (
          <span className="text-xs font-medium text-[#64748B] dark:text-[#94A3B8]! tabular-nums">
            {secondaryMetric}
          </span>
        )}
      </div>

      {subLabel && (
        <p className="mt-1.5 text-xs text-[#64748B] dark:text-[#94A3B8]! leading-snug">
          {subLabel}
        </p>
      )}

      {children}
    </>
  );

  if (onClick) {
    return (
      <motion.button
        type="button"
        variants={bentoItemVariants}
        whileHover={{ y: -2, transition: { duration: 0.16, ease: 'easeOut' } }}
        whileTap={{ scale: 0.99 }}
        onClick={onClick}
        className={baseClasses}
      >
        {content}
      </motion.button>
    );
  }

  return (
    <motion.div
      variants={bentoItemVariants}
      className={baseClasses}
    >
      {content}
    </motion.div>
  );
};

interface BentoStaggerContainerProps extends HTMLMotionProps<'div'> {
  children: React.ReactNode;
}

export const BentoStaggerContainer: React.FC<BentoStaggerContainerProps> = ({
  children,
  className = '',
  ...rest
}) => (
  <motion.div
    variants={bentoContainerVariants}
    initial="hidden"
    animate="visible"
    className={className}
    {...rest}
  >
    {children}
  </motion.div>
);

export const BentoStaggerItem: React.FC<BentoStaggerContainerProps> = ({
  children,
  className = '',
  ...rest
}) => (
  <motion.div variants={bentoItemVariants} className={className} {...rest}>
    {children}
  </motion.div>
);

interface BentoTabPanelProps {
  panelKey: string;
  children: React.ReactNode;
  className?: string;
}

export const BentoTabPanel: React.FC<BentoTabPanelProps> = ({
  panelKey,
  children,
  className = '',
}) => (
  <motion.div
    key={panelKey}
    initial={{ opacity: 0, y: 12 }}
    animate={{ opacity: 1, y: 0 }}
    exit={{ opacity: 0, y: -6 }}
    transition={{ duration: 0.26, ease: BENTO_EASE }}
    className={className}
  >
    {children}
  </motion.div>
);

interface GlassShimmerCardProps {
  title: string;
  subtitle?: string;
  rows?: number;
  compact?: boolean;
  className?: string;
}

/**
 * Glassmorphic skeleton shimmer displayed while Gemini processes Step 2 translations,
 * Step 3 theme decoding, or Step 4 batch polarity analysis.
 */
export const GlassShimmerCard: React.FC<GlassShimmerCardProps> = ({
  title,
  subtitle,
  rows = 3,
  compact = false,
  className = '',
}) => (
  <motion.div
    initial={{ opacity: 0, y: 8 }}
    animate={{ opacity: 1, y: 0 }}
    exit={{ opacity: 0, y: -4 }}
    transition={{ duration: 0.24, ease: BENTO_EASE }}
    className={`glass-bento-card rounded-2xl ${compact ? 'p-4' : 'p-5'} space-y-3 ${className}`}
    role="status"
    aria-live="polite"
  >
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-2.5 min-w-0">
        <span
          aria-hidden="true"
          className="inline-flex rounded-full h-2.5 w-2.5 bg-[#528BCA] dark:bg-[#22d3ee]! shrink-0"
        />
        <div className="min-w-0">
          <p className="font-heading text-xs sm:text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]! truncate">
            {title}
          </p>
          {subtitle && (
            <p className="text-[11px] sm:text-xs text-[#64748B] dark:text-[#94A3B8]! truncate">
              {subtitle}
            </p>
          )}
        </div>
      </div>
      <span className="px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-[#EAF1FA] dark:bg-[#528BCA]/20! text-[#234B78] dark:text-[#93C5FD]! shrink-0 whitespace-nowrap">
        Processing
      </span>
    </div>

    <div className="space-y-2">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-3 rounded-full bento-shimmer-bar"
          style={{ width: i === rows - 1 ? '64%' : i % 2 === 0 ? '96%' : '84%' }}
        />
      ))}
    </div>
  </motion.div>
);
