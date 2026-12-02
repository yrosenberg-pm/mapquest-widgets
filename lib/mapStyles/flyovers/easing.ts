import type { FlyoverCamera } from './types';

/** Cubic ease-in-out (shot curves). */
export function ease(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/** Smoothstep. */
export function sm(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** MapLibre `flyTo` easing (same curve). */
export function cubicEaseInOut(t: number): number {
  return ease(t);
}

/** Ease-in/out at the ends, linear in the middle — smooth starts/stops without mid-shot acceleration kinks. */
export function plateauSm(t: number, ramp = 0.12): number {
  const x = Math.max(0, Math.min(1, t));
  if (x < ramp) return sm(x / ramp) * ramp;
  if (x > 1 - ramp) return 1 - ramp + sm((x - (1 - ramp)) / ramp) * ramp;
  return x;
}

/** Shortest-path bearing blend (degrees). */
export function lerpBearing(from: number, to: number, t: number): number {
  let delta = ((to - from + 540) % 360) - 180;
  return from + delta * t;
}

export function smoothFlyoverCamera(
  prev: FlyoverCamera,
  next: FlyoverCamera,
  positionAlpha: number,
  bearingAlpha = positionAlpha,
): FlyoverCamera {
  const a = Math.max(0, Math.min(1, positionAlpha));
  const b = Math.max(0, Math.min(1, bearingAlpha));
  return {
    center: [lerp(prev.center[0], next.center[0], a), lerp(prev.center[1], next.center[1], a)],
    zoom: lerp(prev.zoom, next.zoom, a),
    pitch: lerp(prev.pitch, next.pitch, a),
    bearing: lerpBearing(prev.bearing, next.bearing, b),
  };
}