import { ease, lerp, lerpBearing, sm } from './easing';
import { createLasVegasStripPath } from './lasVegasStripPath';
import type { FlyoverShotDefinition } from './types';

const path = createLasVegasStripPath();
const PI = Math.PI;

/** Fixed pivot so rotation does not wobble with polyline micro-kinks. */
const STRIP_ORBIT_PIVOT: [number, number] = path.onStrip(36.1108);
/** Right of northbound travel along the Strip centerline — stable straight cruise. */
const STREET_GLIDE_LATERAL_M = 275 * 0.3048;
const STREET_GLIDE_BEARING_BIAS_DEG = 5;
/** Drone rise: start ~200 ft ahead along the Strip, then ease anchor back as the camera climbs. */
const DRONE_RISE_FORWARD_M = 200 * 0.3048;
const DRONE_RISE_ANCHOR_LAT = 36.112;

export const LAS_VEGAS_FLYOVER_SHOTS: FlyoverShotDefinition[] = [
  {
    id: 'strip-orbit',
    cityId: 'las-vegas',
    name: 'Strip orbit',
    durationMs: 32_000,
    loop: true,
    playback: { cameraEase: 1, bearingEase: 0.1, easeToMs: 48 },
    cam(t) {
      return {
        center: STRIP_ORBIT_PIVOT,
        zoom: 14.92,
        pitch: 49,
        bearing: -38 + 160 * t,
      };
    },
  },
  {
    id: 'landmark-orbit',
    cityId: 'las-vegas',
    name: '360° landmark',
    durationMs: 40_000,
    loop: true,
    cam(t) {
      const cycle = t % 1;
      return {
        center: [-115.1745, 36.1126],
        zoom: 15.65 + 0.3 * Math.sin(PI * cycle),
        pitch: 62,
        bearing: -20 + 360 * t,
      };
    },
  },
  {
    id: 'drone-rise',
    cityId: 'las-vegas',
    name: 'Drone rise',
    durationMs: 22_000,
    cam(t) {
      const e = ease(t);
      const dAnchor = path.dAtLat(DRONE_RISE_ANCHOR_LAT);
      const center = path.smoothAt(dAnchor + DRONE_RISE_FORWARD_M * (1 - e));
      return {
        center,
        zoom: lerp(18.2, 14.6, e),
        pitch: lerp(80, 30, e),
        bearing: lerp(0, -70, e),
      };
    },
  },
  {
    id: 'street-glide',
    cityId: 'las-vegas',
    name: 'Street glide',
    durationMs: 28_000,
    cam(t) {
      const d = lerp(path.dAtLat(36.1), path.dAtLat(36.124), sm(t));
      const center = path.lateralAt(d, STREET_GLIDE_LATERAL_M);
      const along = path.bearingTo(center, path.smoothAt(d + 250));
      return {
        center,
        zoom: 17.6,
        pitch: 80,
        bearing: along + STREET_GLIDE_BEARING_BIAS_DEG,
      };
    },
  },
  {
    id: 'spiral-descent',
    cityId: 'las-vegas',
    name: 'Spiral descent',
    durationMs: 26_000,
    cam(t) {
      const e = ease(t);
      const start: [number, number] = [-115.165, 36.12];
      const end = path.onStrip(36.1095);
      return {
        center: [lerp(start[0], end[0], e), lerp(start[1], end[1], e)],
        zoom: lerp(16.2, 17.4, e),
        pitch: lerp(38, 70, sm(t)),
        bearing: lerpBearing(-90, 120, e),
      };
    },
  },
  {
    id: 'side-tracking',
    cityId: 'las-vegas',
    name: 'Side tracking',
    durationMs: 26_000,
    cam(t) {
      const d = lerp(path.dAtLat(36.102), path.dAtLat(36.122), t);
      const center = path.smoothAt(d);
      const along = path.bearingTo(center, path.smoothAt(d + 200));
      return {
        center,
        zoom: 17,
        pitch: 72,
        bearing: along - 90 + 15 * Math.sin(PI * t),
      };
    },
  },
];