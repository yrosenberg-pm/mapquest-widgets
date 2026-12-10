// lib/routeSim.ts — shared helpers for route-following demo animations
// (Delivery ETA, Smart Dispatch).

export interface LatLng {
  lat: number;
  lng: number;
}

export function haversineMiles(a: LatLng, b: LatLng): number {
  const R = 3958.8;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export function bearingDeg(a: LatLng, b: LatLng): number {
  const toRad = Math.PI / 180;
  const y = Math.sin((b.lng - a.lng) * toRad) * Math.cos(b.lat * toRad);
  const x =
    Math.cos(a.lat * toRad) * Math.sin(b.lat * toRad) -
    Math.sin(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.cos((b.lng - a.lng) * toRad);
  return (Math.atan2(y, x) * 180) / Math.PI;
}

/** Shortest-path angle lerp so a vehicle eases into turns instead of snapping. */
export function lerpAngle(from: number, to: number, t: number): number {
  const diff = ((to - from + 540) % 360) - 180;
  return from + diff * t;
}

/** Cumulative miles along a shape; cum[0] = 0. */
export function cumulativeMiles(shape: LatLng[]): number[] {
  const cum: number[] = [0];
  for (let i = 1; i < shape.length; i++) {
    cum.push(cum[i - 1] + haversineMiles(shape[i - 1], shape[i]));
  }
  return cum;
}

/**
 * Stateful position-along-shape lookup. Keeps a moving segment pointer so each
 * frame's lookup is O(1) for a monotonically advancing (or locally jittering)
 * mileage.
 */
export function makePoseAt(shape: LatLng[], cum: number[]) {
  let segIdx = 0;
  return (miles: number): { lat: number; lng: number; rawBearing: number; segIdx: number } => {
    while (segIdx < cum.length - 2 && cum[segIdx + 1] < miles) segIdx++;
    while (segIdx > 0 && cum[segIdx] > miles) segIdx--;
    const a = shape[segIdx];
    const b = shape[Math.min(segIdx + 1, shape.length - 1)];
    const segLen = cum[segIdx + 1] - cum[segIdx] || 1e-9;
    const t = Math.min(1, Math.max(0, (miles - cum[segIdx]) / segLen));
    return {
      lat: a.lat + (b.lat - a.lat) * t,
      lng: a.lng + (b.lng - a.lng) * t,
      rawBearing: bearingDeg(a, b),
      segIdx,
    };
  };
}

export function fmtClock(d: Date): string {
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );
}
