import { bearing, destination, distance, point } from '@turf/turf';
import type { Feature, LineString } from 'geojson';
import { LAS_VEGAS_STRIP_COORDINATES } from './lasVegasStripCoordinates.generated';

export const LAS_VEGAS_STRIP_GEOJSON: Feature<LineString> = {
  type: 'Feature',
  properties: { name: 'S Las Vegas Blvd centerline' },
  geometry: {
    type: 'LineString',
    coordinates: LAS_VEGAS_STRIP_COORDINATES,
  },
};

const SMOOTH_OFFSETS_M = Array.from({ length: 13 }, (_, i) => -120 + i * 20);

export type LasVegasStripPath = {
  at: (meters: number) => [number, number];
  smoothAt: (meters: number) => [number, number];
  /** Perpendicular offset from smoothed centerline (positive = right of travel direction). */
  lateralAt: (meters: number, lateralM: number) => [number, number];
  bearingTo: (a: [number, number], b: [number, number]) => number;
  dAtLat: (lat: number) => number;
  onStrip: (lat: number) => [number, number];
  totalLengthM: number;
};

export function createLasVegasStripPath(): LasVegasStripPath {
  const coords = LAS_VEGAS_STRIP_COORDINATES;
  const cumul: number[] = [0];
  for (let i = 1; i < coords.length; i++) {
    const d = distance(point(coords[i - 1]), point(coords[i]), { units: 'meters' });
    cumul.push(cumul[i - 1] + d);
  }
  const totalLengthM = cumul[cumul.length - 1] ?? 0;

  const at = (meters: number): [number, number] => {
    const d = Math.max(0, Math.min(totalLengthM, meters));
    let i = 0;
    while (i < cumul.length - 1 && cumul[i + 1] < d) i++;
    if (i >= coords.length - 1) return coords[coords.length - 1] as [number, number];
    const segLen = cumul[i + 1] - cumul[i];
    const t = segLen > 0 ? (d - cumul[i]) / segLen : 0;
    const [lng0, lat0] = coords[i];
    const [lng1, lat1] = coords[i + 1];
    return [lng0 + (lng1 - lng0) * t, lat0 + (lat1 - lat0) * t];
  };

  const smoothAt = (meters: number): [number, number] => {
    let lng = 0;
    let lat = 0;
    let n = 0;
    for (const o of SMOOTH_OFFSETS_M) {
      const [x, y] = at(meters + o);
      lng += x;
      lat += y;
      n++;
    }
    return [lng / n, lat / n];
  };

  const bearingTo = (a: [number, number], b: [number, number]): number => bearing(point(a), point(b));

  const lateralAt = (meters: number, lateralM: number): [number, number] => {
    const here = smoothAt(meters);
    const ahead = smoothAt(meters + 35);
    const brg = bearingTo(here, ahead);
    const dest = destination(point(here), Math.abs(lateralM), lateralM >= 0 ? brg + 90 : brg - 90, {
      units: 'meters',
    });
    return dest.geometry.coordinates as [number, number];
  };

  const dAtLat = (targetLat: number): number => {
    let bestIdx = 0;
    let bestDelta = Number.POSITIVE_INFINITY;
    for (let i = 0; i < coords.length; i++) {
      const delta = Math.abs(coords[i][1] - targetLat);
      if (delta < bestDelta) {
        bestDelta = delta;
        bestIdx = i;
      }
    }
    return cumul[bestIdx] ?? 0;
  };

  const onStrip = (lat: number): [number, number] => smoothAt(dAtLat(lat));

  return { at, smoothAt, lateralAt, bearingTo, dAtLat, onStrip, totalLengthM };
}

/** Sample centers along the path to warm tiles before a shot (meters). */
export function lasVegasStripPreloadSamples(path: LasVegasStripPath, count = 12): [number, number][] {
  const samples: [number, number][] = [];
  const step = path.totalLengthM / Math.max(1, count - 1);
  for (let i = 0; i < count; i++) {
    samples.push(path.smoothAt(step * i));
  }
  return samples;
}