import { useCallback, useEffect, useState } from 'react';

/**
 * Evaluates cubic-bezier(0.22, 1, 0.36, 1) ease-out at normalized time t in [0, 1].
 */
function cubicBezierEaseOut(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const x1 = 0.22;
  const y1 = 1.0;
  const x2 = 0.36;
  const y2 = 1.0;

  const sampleX = (u: number) => ((1 - 3 * x2 + 3 * x1) * u + (3 * x2 - 6 * x1)) * u * u + 3 * x1 * u;
  const sampleDX = (u: number) => (3 * (1 - 3 * x2 + 3 * x1) * u + 2 * (3 * x2 - 6 * x1)) * u + 3 * x1;
  const sampleY = (u: number) => ((1 - 3 * y2 + 3 * y1) * u + (3 * y2 - 6 * y1)) * u * u + 3 * y1 * u;

  let u = t;
  for (let i = 0; i < 4; i++) {
    const dx = sampleDX(u);
    if (Math.abs(dx) < 1e-6) break;
    u -= (sampleX(u) - t) / dx;
    if (u < 0) u = 0;
    else if (u > 1) u = 1;
  }
  return Math.min(1, Math.max(0, sampleY(u)));
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export interface UseChartRevealOptions {
  /** Base animation duration in ms (default 700ms). */
  durationMs?: number;
  /** Optional extra time in ms to accommodate staggered rows (default 0ms). */
  staggerTailMs?: number;
  /** Viewport intersection ratio required to trigger (default 0.18). */
  threshold?: number;
  /** Viewport rootMargin (default '0px 0px -40px 0px'). */
  rootMargin?: string;
  /** Bypass animation & observer immediately at progress = 1 (used for export captures). */
  disableAnimation?: boolean;
}

/**
 * Scroll-triggered empty-to-value chart reveal hook using IntersectionObserver.
 * Keeps progress = 0 until the attached `ref` element scrolls into view, then
 * animates smoothly from 0 -> 1 over 700ms (cubic-bezier(0.22, 1, 0.36, 1))
 * and disconnects the observer once triggered. Re-triggers cleanly when `resetKey` changes.
 */
export function useChartReveal(
  resetKey: string | number,
  options: UseChartRevealOptions = {}
) {
  const {
    durationMs = 700,
    staggerTailMs = 0,
    threshold = 0.18,
    rootMargin = '0px 0px -40px 0px',
    disableAnimation = false,
  } = options;

  const instant = disableAnimation || prefersReducedMotion();
  const totalMs = durationMs + staggerTailMs;

  const [targetEl, setTargetEl] = useState<HTMLElement | null>(null);
  const [hasEntered, setHasEntered] = useState<boolean>(() => instant);
  const [elapsedMs, setElapsedMs] = useState<number>(() => (instant ? totalMs : 0));

  const ref = useCallback((node: HTMLElement | null) => {
    setTargetEl(node);
  }, []);

  // Reset & observe viewport entry whenever resetKey or targetEl changes
  useEffect(() => {
    if (instant) {
      setHasEntered(true);
      setElapsedMs(totalMs);
      return;
    }

    setHasEntered(false);
    setElapsedMs(0);

    // Safe fallback if IntersectionObserver is unavailable
    if (typeof IntersectionObserver === 'undefined') {
      setHasEntered(true);
      return;
    }

    // If ref isn't attached to a DOM node, reveal after a short frame fallback so nothing stays stuck at 0
    if (!targetEl) {
      const timer = window.setTimeout(() => setHasEntered(true), 120);
      return () => window.clearTimeout(timer);
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setHasEntered(true);
            observer.disconnect();
            break;
          }
        }
      },
      { threshold, rootMargin }
    );

    observer.observe(targetEl);
    return () => observer.disconnect();
  }, [resetKey, targetEl, threshold, rootMargin, instant, totalMs]);

  // Snap immediately to 100% when a PNG chart export requests completed visual state
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleForceReveal = () => {
      setHasEntered(true);
      setElapsedMs(totalMs);
    };
    window.addEventListener('empathy_force_chart_reveal', handleForceReveal);
    return () => window.removeEventListener('empathy_force_chart_reveal', handleForceReveal);
  }, [totalMs]);

  // Run 60fps requestAnimationFrame timeline once the element has entered the viewport
  useEffect(() => {
    if (instant) {
      setElapsedMs(totalMs);
      return;
    }
    if (!hasEntered) {
      setElapsedMs(0);
      return;
    }

    let rafId = 0;
    let startTs: number | null = null;

    const tick = (ts: number) => {
      if (startTs === null) startTs = ts;
      const elapsed = ts - startTs;
      if (elapsed >= totalMs) {
        setElapsedMs(totalMs);
        return;
      }
      setElapsedMs(elapsed);
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [hasEntered, resetKey, totalMs, instant]);

  const progress = instant
    ? 1
    : hasEntered
    ? cubicBezierEaseOut(Math.min(1, Math.max(0, elapsedMs / Math.max(1, durationMs))))
    : 0;

  const rowProgress = (index: number, stepMs = 45, maxDelayMs = 300): number => {
    if (instant) return 1;
    if (!hasEntered) return 0;
    const delay = Math.min(index * stepMs, maxDelayMs);
    const localT = (elapsedMs - delay) / Math.max(1, durationMs);
    return cubicBezierEaseOut(Math.min(1, Math.max(0, localT)));
  };

  return { ref, progress, rowProgress, hasEntered, isInstant: instant };
}

export function lerpInt(target: number, p: number): number {
  return Math.round(target * p);
}

export function lerpSignedInt(target: number, p: number): number {
  const val = Math.round(target * p);
  return Object.is(val, -0) ? 0 : val;
}
