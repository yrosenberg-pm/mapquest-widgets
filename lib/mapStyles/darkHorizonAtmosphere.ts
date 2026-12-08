/** Horizon haze ramps in with pitch. Flat maps stay untouched. */
export const HORIZON_HAZE_START_PITCH = 14;
export const HORIZON_HAZE_FULL_PITCH = 58;

export function horizonAtmosphereStrength(pitchDeg: number): number {
  const p = Math.max(0, pitchDeg);
  if (p <= HORIZON_HAZE_START_PITCH) return 0;
  const t = Math.min(
    1,
    (p - HORIZON_HAZE_START_PITCH) / (HORIZON_HAZE_FULL_PITCH - HORIZON_HAZE_START_PITCH),
  );
  return t * t * (3 - 2 * t);
}