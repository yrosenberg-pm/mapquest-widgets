'use client';

import { useEffect, useState, type CSSProperties, type RefObject } from 'react';
import {
  computeScaledLayoutHeight,
  computeWidgetViewportScale,
  shouldSkipWidgetViewportScale,
  widgetViewportInnerStyle,
  widgetViewportShellStyle,
} from '@/lib/gallery/widgetViewportScale';

type UseWidgetViewportScaleArgs = {
  viewportRef: RefObject<HTMLElement | null>;
  measureRef: RefObject<HTMLElement | null>;
  widgetId: string;
  fluidWidth?: boolean;
  enabled?: boolean;
  deps?: readonly unknown[];
};

export function useWidgetViewportScale({
  viewportRef,
  measureRef,
  widgetId,
  fluidWidth = false,
  enabled = true,
  deps = [],
}: UseWidgetViewportScaleArgs): {
  scale: number;
  scaledLayoutHeight: number | null;
  shellStyle: CSSProperties;
  innerStyle: CSSProperties;
  skipScale: boolean;
} {
  const [scale, setScale] = useState(1);
  const [scaledLayoutHeight, setScaledLayoutHeight] = useState<number | null>(null);
  const skipScale = shouldSkipWidgetViewportScale(widgetId);

  useEffect(() => {
    const recompute = () => {
      const viewport = viewportRef.current;
      const measured = measureRef.current;
      if (!viewport || !measured) return;

      const naturalWidth = measured.scrollWidth || measured.offsetWidth;
      const naturalHeight = measured.offsetHeight;
      const availableWidth = viewport.clientWidth;
      if (!naturalWidth || !availableWidth) return;

      const viewportTop = viewport.getBoundingClientRect().top;
      const availableHeight = Math.max(280, window.innerHeight - viewportTop - 40);

      const nextScale = skipScale
        ? 1
        : computeWidgetViewportScale({
            availableWidth,
            naturalWidth,
            naturalHeight,
            availableHeight,
            enabled,
          });

      setScale(nextScale);
      setScaledLayoutHeight(
        skipScale ? null : computeScaledLayoutHeight(naturalHeight, nextScale),
      );
    };

    const raf = window.requestAnimationFrame(recompute);
    window.addEventListener('resize', recompute);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(recompute) : null;
    const viewportEl = viewportRef.current;
    const measureEl = measureRef.current;
    if (ro) {
      if (viewportEl) ro.observe(viewportEl);
      if (measureEl) ro.observe(measureEl);
    }

    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', recompute);
      ro?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deps supplied by caller for widget-specific remeasure triggers
  }, [viewportRef, measureRef, widgetId, skipScale, fluidWidth, enabled, ...deps]);

  useEffect(() => {
    if (scale >= 1) return;
    const id = window.setTimeout(() => window.dispatchEvent(new Event('resize')), 220);
    return () => window.clearTimeout(id);
  }, [scale, widgetId]);

  const innerStyle = widgetViewportInnerStyle(scale, { skipScale, fluidWidth });
  const shellStyle = widgetViewportShellStyle(skipScale ? null : scaledLayoutHeight);

  return { scale, scaledLayoutHeight, shellStyle, innerStyle, skipScale };
}