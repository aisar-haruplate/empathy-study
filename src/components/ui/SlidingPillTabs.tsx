import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface SlidingPillTabItem<T extends string = string> {
  value: T;
  label: React.ReactNode;
  title?: string;
  disabled?: boolean;
}

export interface SlidingPillTabsProps<T extends string = string> {
  items: readonly SlidingPillTabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel?: string;
  size?: 'xs' | 'sm' | 'md';
  as?: 'div' | 'nav';
  className?: string;
  tabClassName?: string;
}

const SIZE_STYLES = {
  xs: {
    track: 'p-1',
    pillInset: 'top-1 bottom-1',
    button: 'px-3 py-1 text-[11px] font-semibold',
  },
  sm: {
    track: 'p-1',
    pillInset: 'top-1 bottom-1',
    button: 'min-h-[34px] px-3.5 py-1.5 text-xs sm:text-[13px] font-semibold',
  },
  md: {
    track: 'p-1.5',
    pillInset: 'top-1.5 bottom-1.5',
    button: 'min-h-[38px] px-3 sm:px-3.5 py-1.5 text-xs xl:text-sm font-medium',
  },
} as const;

/**
 * Unified HaruPlate Malaysia segmented pill-tab group with a single
 * absolute-positioned gliding Cornflower Blue (#528BCA) indicator.
 *
 * Uses offsetLeft + offsetWidth measured via useLayoutEffect, ResizeObserver,
 * and document.fonts.ready for 60fps translate3d gliding with zero initial jump.
 */
export function SlidingPillTabs<T extends string = string>({
  items,
  value,
  onChange,
  ariaLabel,
  size = 'sm',
  as = 'div',
  className = '',
  tabClassName = '',
}: SlidingPillTabsProps<T>) {
  const containerRef = useRef<HTMLElement | null>(null);
  const buttonRefs = useRef<Map<T, HTMLButtonElement>>(new Map());
  const [indicator, setIndicator] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });
  const [enableTransition, setEnableTransition] = useState(false);

  const measure = useCallback(() => {
    const activeBtn = buttonRefs.current.get(value);
    if (!activeBtn) return;
    const nextLeft = activeBtn.offsetLeft;
    const nextWidth = activeBtn.offsetWidth;
    setIndicator((prev) => {
      if (prev.ready && prev.left === nextLeft && prev.width === nextWidth) {
        return prev;
      }
      return { left: nextLeft, width: nextWidth, ready: true };
    });
  }, [value]);

  useLayoutEffect(() => {
    measure();
  }, [measure, items]);

  // Enable smooth transition after first painted frame so initial mount never jumps
  useEffect(() => {
    if (!indicator.ready || enableTransition) return;
    const raf = window.requestAnimationFrame(() => {
      setEnableTransition(true);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [indicator.ready, enableTransition]);

  // Keep pill aligned on window resize, container resize, and web-font load
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => measure());
      ro.observe(container);
      buttonRefs.current.forEach((btn) => ro?.observe(btn));
    }

    const onWinResize = () => measure();
    window.addEventListener('resize', onWinResize);

    let cancelled = false;
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (!cancelled) measure();
      });
    }

    return () => {
      cancelled = true;
      ro?.disconnect();
      window.removeEventListener('resize', onWinResize);
    };
  }, [measure, items]);

  const sizeCfg = SIZE_STYLES[size];
  const ContainerTag = as;

  return (
    <ContainerTag
      ref={(el: HTMLElement | null) => {
        containerRef.current = el;
      }}
      role={as === 'nav' ? undefined : 'tablist'}
      aria-label={ariaLabel}
      className={`relative inline-flex items-center rounded-full border-0 bg-[#F2F5F3] dark:bg-white/[0.04] dark:backdrop-blur-xl dark:border dark:border-white/[0.06] ${sizeCfg.track} shadow-[0_1px_4px_rgba(30,36,33,0.06)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.35)] gap-1 max-w-full overflow-x-auto no-scrollbar ${className}`}
    >
      {/* Single Absolute-Positioned Gliding Pill Indicator */}
      {indicator.ready && indicator.width > 0 && (
        <span
          aria-hidden="true"
          style={{
            transform: `translate3d(${indicator.left}px, 0, 0)`,
            width: `${indicator.width}px`,
          }}
          className={`pointer-events-none absolute ${sizeCfg.pillInset} left-0 rounded-full bg-[#528BCA] shadow-[0_2px_10px_rgba(82,139,202,0.32)] will-change-[transform,width] ${
            enableTransition
              ? 'transition-[transform,width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]'
              : 'transition-none'
          }`}
        />
      )}

      {items.map((item) => {
        const isActive = item.value === value;
        return (
          <button
            key={item.value}
            ref={(el) => {
              if (el) buttonRefs.current.set(item.value, el);
              else buttonRefs.current.delete(item.value);
            }}
            type="button"
            role={as === 'nav' ? undefined : 'tab'}
            aria-selected={as === 'nav' ? undefined : isActive}
            aria-current={as === 'nav' && isActive ? 'step' : undefined}
            disabled={item.disabled}
            title={item.title}
            onClick={() => onChange(item.value)}
            className={`relative z-10 !bg-transparent !shadow-none border-0 rounded-full inline-flex items-center justify-center gap-1.5 font-heading whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-200 disabled:opacity-45 disabled:cursor-not-allowed ${sizeCfg.button} ${
              isActive
                ? 'text-white font-semibold'
                : 'text-[#1E2421] dark:text-[#94A3B8] hover:text-[#528BCA] dark:hover:text-[#F8FAFC]'
            } ${tabClassName}`}
          >
            {item.label}
          </button>
        );
      })}
    </ContainerTag>
  );
}
