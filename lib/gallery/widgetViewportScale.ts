import type { CSSProperties } from 'react';

/** Never shrink below this — avoids illegible UI while still fitting the frame. */
export const WIDGET_VIEWPORT_SCALE_MIN = 0.82;

/**
 * Widgets that mis-measure or break when the gallery applies CSS transform on the shell
 * (nested maps, WebGL, multi-pane layouts). These rely on scroll / responsive CSS instead.
 */
export const WIDGET_VIEWPORT_SCALE_SKIP_IDS = new Set<string>([
  'listing-tour',
  'multistop',
  'map-styles',
  'streetview-showcase',
  'truck-route-planner',
]);

export type WidgetViewportScaleInput = {
  availableWidth: number;
  naturalWidth: number;
  naturalHeight: number;
  availableHeight: number;
  enabled: boolean;
};

/**
 * Scale down only when the widget would actually overflow the preview area (no proactive shrink).
 */
export function computeWidgetViewportScale(input: WidgetViewportScaleInput): number {
  if (!input.enabled) return 1;
  const { availableWidth, naturalWidth, naturalHeight, availableHeight } = input;
  if (!naturalWidth || !availableWidth) return 1;

  const widthOverflow = naturalWidth > availableWidth - 6;
  let scale = widthOverflow ? (availableWidth - 12) / naturalWidth : 1;

  const heightOverflow =
    naturalHeight > 0 && availableHeight > 240 && naturalHeight > availableHeight - 28;
  if (heightOverflow && scale >= 0.999) {
    scale = (availableHeight - 24) / naturalHeight;
  }

  if (scale >= 0.995) return 1;
  return Math.max(WIDGET_VIEWPORT_SCALE_MIN, Math.min(1, scale));
}

export function shouldSkipWidgetViewportScale(widgetId: string): boolean {
  return WIDGET_VIEWPORT_SCALE_SKIP_IDS.has(widgetId);
}

/** Outer clip box — reserves only the visual height after scale. */
export function widgetViewportShellStyle(scaledLayoutHeight: number | null): CSSProperties {
  if (scaledLayoutHeight == null) {
    return { width: 'fit-content', maxWidth: '100%', marginInline: 'auto' };
  }
  return {
    width: 'fit-content',
    maxWidth: '100%',
    marginInline: 'auto',
    height: scaledLayoutHeight,
    minHeight: scaledLayoutHeight,
    overflow: 'hidden',
    display: 'flex',
    justifyContent: 'center',
    // Default stretch would clamp the frame to this stale height, so the
    // measurer could never see the widget grow (shell height deadlocks tiny).
    alignItems: 'flex-start',
    transition: 'height 180ms ease',
  };
}

/** In-flow transform (no absolute positioning — preserves hit targets and map layout). */
export function widgetViewportInnerStyle(
  scale: number,
  options: { skipScale?: boolean; fluidWidth?: boolean },
): CSSProperties {
  const skip = options.skipScale || scale >= 1;
  const base: CSSProperties = {
    transformOrigin: 'top center',
    width: options.fluidWidth ? '100%' : 'fit-content',
    maxWidth: '100%',
    flexShrink: 0,
  };
  if (skip) return base;
  return {
    ...base,
    transform: `scale(${scale})`,
    transition: 'transform 180ms ease',
  };
}

export function computeScaledLayoutHeight(naturalHeight: number, scale: number): number | null {
  if (!naturalHeight || scale >= 1) return null;
  return Math.ceil(naturalHeight * scale);
}

export const GALLERY_FIT_PREVIEW_STORAGE_KEY = 'mq_gallery_fit_preview';

export function readGalleryFitPreviewEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const prefsRaw = localStorage.getItem('widgetPreferences');
    if (prefsRaw) {
      const prefs = JSON.parse(prefsRaw) as { fitPreviewToViewport?: boolean };
      if (prefs.fitPreviewToViewport !== undefined) return !!prefs.fitPreviewToViewport;
    }
    const raw = localStorage.getItem(GALLERY_FIT_PREVIEW_STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
    if (raw === '1' || raw === 'true') return true;
  } catch {
    /* ignore */
  }
  return true;
}