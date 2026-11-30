import type { Map } from 'maplibre-gl';

const PITCH_PER_DELTA = 0.08;

export type TrackpadPitchMode =
  /** ⌘ + scroll tilts even from pitch 0. */
  | 'always'
  /** ⌘ + scroll tilts only after the map is already pitched. */
  | 'when-pitched';

export type TrackpadPitchOptions = {
  mode?: TrackpadPitchMode;
};

function isVerticalTrackpadWheel(e: WheelEvent): boolean {
  if (e.deltaMode === WheelEvent.DOM_DELTA_LINE) return false;
  const dy = e.deltaY;
  const dx = e.deltaX;
  return Math.abs(dy) >= Math.abs(dx) * 0.6 && dy !== 0;
}

/**
 * macOS trackpads do not emit TouchEvents, so MapLibre's `touchPitch` never runs.
 * While ⌘ is held, vertical two-finger scroll only tilts (events are consumed at pitch
 * limits so scroll zoom does not take over). Release ⌘ to scroll-zoom again.
 */
export function attachTrackpadPitchScroll(
  map: Map,
  options: TrackpadPitchOptions = {},
): () => void {
  const mode = options.mode ?? 'always';
  const target = map.getCanvasContainer();

  const onWheel = (e: WheelEvent) => {
    if (e.ctrlKey || !e.metaKey) return;
    if (!isVerticalTrackpadWheel(e)) return;

    e.preventDefault();
    e.stopImmediatePropagation();

    const pitch = map.getPitch();
    if (mode === 'when-pitched' && pitch <= 0) return;

    const min = map.getMinPitch();
    const max = map.getMaxPitch();
    const next = Math.min(max, Math.max(min, pitch - e.deltaY * PITCH_PER_DELTA));
    if (next !== pitch) map.setPitch(next);
  };

  target.addEventListener('wheel', onWheel, { passive: false, capture: true });
  return () => target.removeEventListener('wheel', onWheel, { capture: true });
}