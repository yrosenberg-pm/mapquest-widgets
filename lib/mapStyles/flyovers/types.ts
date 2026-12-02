export type LngLat = [number, number];

export type FlyoverCamera = {
  center: LngLat;
  zoom: number;
  pitch: number;
  bearing: number;
};

export type FlyoverCityId = 'las-vegas';

export type FlyoverShotPlayback = {
  /** Per-frame ease toward scripted camera (0–1). Lower = smoother. */
  cameraEase?: number;
  /** Bearing-only ease; defaults to `cameraEase`. */
  bearingEase?: number;
  /** When set, use `easeTo` each frame instead of `jumpTo` (smoother orbit). */
  easeToMs?: number;
};

export type FlyoverShotDefinition = {
  id: string;
  cityId: FlyoverCityId;
  name: string;
  durationMs: number;
  /** When true, one `durationMs` cycle repeats until the user stops playback. */
  loop?: boolean;
  /** Progress 0–1 per cycle, or unbounded cycle count when `loop` is true. */
  cam: (t: number) => FlyoverCamera;
  playback?: FlyoverShotPlayback;
};

export const FLYOVER_OPENING_VIEW: FlyoverCamera = {
  center: [-115.17433, 36.1146],
  zoom: 14.08,
  pitch: 0,
  bearing: 0,
};

export const FLYOVER_HOLD_MS = 1500;
export const FLYOVER_APPROACH_MS = 5000;