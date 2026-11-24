import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * Shared measurement hook for 60fps gliding tab indicators (underline or elevated block).
 * Suppresses transition on initial paint so there is zero jump on mount.
 */
export function useSlidingTabIndicator<T extends string>(activeKey: T, depsCount: number) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Map<T, HTMLButtonElement>>(new Map());
  const [rect, setRect] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });
  const [animated, setAnimated] = useState(false);

  const measure = useCallback(() => {
    const el = tabRefs.current.get(activeKey);
    if (!el) return;
    const left = el.offsetLeft;
    const width = el.offsetWidth;
    setRect((prev) =>
      prev.ready && prev.left === left && prev.width === width ? prev : { left, width, ready: true }
    );
  }, [activeKey]);

  useLayoutEffect(() => {
    measure();
  }, [measure, depsCount]);

  useEffect(() => {
    if (!rect.ready || animated) return;
    const raf = window.requestAnimationFrame(() => setAnimated(true));
    return () => window.cancelAnimationFrame(raf);
  }, [rect.ready, animated]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => measure());
      ro.observe(container);
      tabRefs.current.forEach((btn) => ro?.observe(btn));
    }

    const onResize = () => measure();
    window.addEventListener('resize', onResize);

    let cancelled = false;
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (!cancelled) measure();
      });
    }

    return () => {
      cancelled = true;
      ro?.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [measure, depsCount]);

  const setTabRef = useCallback((key: T) => (el: HTMLButtonElement | null) => {
    if (el) tabRefs.current.set(key, el);
    else tabRefs.current.delete(key);
  }, []);

  return { containerRef, setTabRef, rect, animated };
}
