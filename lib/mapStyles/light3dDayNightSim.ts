import type { Map } from 'maplibre-gl';
import {
  formatLight3dClock,
  LIGHT3D_DAY_NIGHT_SIM_DURATION_MS,
  LIGHT3D_PAINT_INTERVAL_MS,
  LIGHT3D_PHASES,
  LIGHT3D_SIM_FROM_HOUR,
  LIGHT3D_SIM_TO_HOUR,
  nearestLight3dPhase,
  setLight3dHour,
} from '@/lib/mapStyles/light3dTimeOfDay';

export type Light3dDayNightSimCallbacks = {
  onFrame: (hour: number, clockLabel: string, phaseId: ReturnType<typeof nearestLight3dPhase>) => void;
  onComplete: () => void;
};

export function startLight3dDayNightSimulation(
  map: Map,
  callbacks: Light3dDayNightSimCallbacks,
): () => void {
  let cancelled = false;
  const start = performance.now();
  let lastPaint = 0;

  const stop = () => {
    cancelled = true;
  };

  const tick = (now: number) => {
    if (cancelled) return;

    const elapsed = now - start;
    const u = Math.min(1, elapsed / LIGHT3D_DAY_NIGHT_SIM_DURATION_MS);
    const hour = LIGHT3D_SIM_FROM_HOUR + (LIGHT3D_SIM_TO_HOUR - LIGHT3D_SIM_FROM_HOUR) * u;

    if (now - lastPaint >= LIGHT3D_PAINT_INTERVAL_MS) {
      setLight3dHour(map, hour);
      lastPaint = now;
      callbacks.onFrame(hour, formatLight3dClock(hour), nearestLight3dPhase(hour));
    }

    if (u < 1) {
      requestAnimationFrame(tick);
    } else {
      const dawnHour = LIGHT3D_PHASES.dawn.hour;
      setLight3dHour(map, dawnHour);
      callbacks.onFrame(dawnHour, formatLight3dClock(dawnHour), nearestLight3dPhase(dawnHour));
      callbacks.onComplete();
    }
  };

  requestAnimationFrame(tick);
  return stop;
}