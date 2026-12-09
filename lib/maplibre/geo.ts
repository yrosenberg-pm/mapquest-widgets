import type { FitBoundsOptions, LngLatBoundsLike, Map } from 'maplibre-gl';

export type LatLng = { lat: number; lng: number };
export type LatLngTuple = [number, number];

export function latLngsToLineString(coords: LatLngTuple[]): GeoJSON.Position[] {
  return coords.map(([lat, lng]) => [lng, lat]);
}

export function latLngBoundsToMapLibre(bounds: {
  north: number;
  south: number;
  east: number;
  west: number;
}): LngLatBoundsLike {
  return [
    [bounds.west, bounds.south],
    [bounds.east, bounds.north],
  ];
}

export function coordsToBounds(coords: LatLngTuple[]): LngLatBoundsLike {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [lat, lng] of coords) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    west = Math.min(west, lng);
    south = Math.min(south, lat);
    east = Math.max(east, lng);
    north = Math.max(north, lat);
  }
  return [
    [west, south],
    [east, north],
  ];
}

function isFiniteCoord(lng: number, lat: number): boolean {
  return (
    Number.isFinite(lng) &&
    Number.isFinite(lat) &&
    lng >= -180 &&
    lng <= 180 &&
    lat >= -90 &&
    lat <= 90
  );
}

/** True when bounds are a valid southwest/northeast pair (not empty / Infinity). */
export function isValidLngLatBounds(bounds: LngLatBoundsLike): boolean {
  if (!Array.isArray(bounds) || bounds.length !== 2) return false;
  const sw = bounds[0];
  const ne = bounds[1];
  if (!Array.isArray(sw) || !Array.isArray(ne) || sw.length < 2 || ne.length < 2) return false;
  const [west, south] = sw;
  const [east, north] = ne;
  return isFiniteCoord(west, south) && isFiniteCoord(east, north) && west <= east && south <= north;
}

export type SafeFitBoundsOpts = {
  padding?: FitBoundsOptions['padding'];
  maxZoom?: number;
  duration?: number;
};

/** fitBounds wrapper — omits undefined maxZoom/duration (undefined maxZoom → NaN in MapLibre). */
export function safeFitBounds(map: Map, bounds: LngLatBoundsLike, opts: SafeFitBoundsOpts = {}): boolean {
  if (!isValidLngLatBounds(bounds)) return false;

  const options: FitBoundsOptions = {};
  if (opts.padding != null) options.padding = opts.padding;
  if (Number.isFinite(opts.maxZoom)) options.maxZoom = opts.maxZoom;
  if (Number.isFinite(opts.duration)) options.duration = opts.duration;

  try {
    map.fitBounds(bounds, options);
    return true;
  } catch {
    return false;
  }
}

export function containerPointToLatLng(
  map: Map,
  x: number,
  y: number,
): { lat: number; lng: number } {
  const ll = map.unproject([x, y]);
  return { lat: ll.lat, lng: ll.lng };
}

export function haversineMi(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 3959;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Trim a polyline to a fraction of its path length (0–1). Coords are [lat, lng]. */
/**
 * MapQuest `legIndexes` are usually indexes into decoded lat/lng pairs.
 * Some responses use indexes into the flat `[lat, lng, lat, lng, …]` array instead.
 */
function legIndexesAsPointIndexes(legIndexes: number[], pointCount: number): number[] {
  if (pointCount < 2 || legIndexes.length === 0) return legIndexes;
  const maxIdx = legIndexes.reduce((max, n) => (n > max ? n : max), 0);
  if (maxIdx >= pointCount) return legIndexes.map((n) => Math.floor(n / 2));
  return legIndexes;
}

function projectStopsOntoPolyline(polyline: LatLng[], stops: LatLng[]): number[] {
  const indexes: number[] = [];
  let cursor = 0;
  for (let s = 0; s < stops.length; s++) {
    const isLast = s === stops.length - 1;
    let best = isLast ? polyline.length - 1 : cursor;
    let bestD = Infinity;
    let away = 0;
    for (let i = cursor; i < polyline.length; i++) {
      const d = haversineMi(polyline[i].lat, polyline[i].lng, stops[s].lat, stops[s].lng);
      if (d < bestD - 1e-6) {
        bestD = d;
        best = i;
        away = 0;
      } else if (!isLast) {
        away++;
        // Stop once the line has reached this stop and started moving away.
        if (bestD < 0.25 && away > 15 && i > best + 8) break;
      }
    }
    if (isLast) {
      const end = polyline.length - 1;
      const endD = haversineMi(polyline[end].lat, polyline[end].lng, stops[s].lat, stops[s].lng);
      if (endD <= bestD + 0.05) best = end;
    }
    indexes.push(best);
    cursor = best;
  }
  return indexes;
}

/** Swap one stop-to-stop portion of a route shape for a newly calculated path. */
export function replacePolylineSegment(
  polyline: LatLng[],
  stops: LatLng[],
  segmentIndex: number,
  replacement: LatLng[],
): LatLng[] {
  if (replacement.length < 2) return polyline;
  if (polyline.length < 2 || stops.length < 2 || segmentIndex < 0 || segmentIndex >= stops.length - 1) {
    return replacement;
  }
  const indexes = projectStopsOntoPolyline(polyline, stops);
  const start = indexes[segmentIndex];
  const end = indexes[segmentIndex + 1];
  return [...polyline.slice(0, start), ...replacement, ...polyline.slice(end + 1)];
}

/**
 * Replace the colored pieces that cover one stop-to-stop portion and keep the
 * colors on the rest of the route.
 */
export function spliceColoredRouteSegments<T extends { coords: LatLng[] }>(
  segments: T[],
  polyline: LatLng[],
  stops: LatLng[],
  segmentIndex: number,
  replacement: T[],
): T[] {
  if (replacement.length === 0) return segments;
  if (
    segments.length === 0 ||
    polyline.length < 2 ||
    stops.length < 2 ||
    segmentIndex < 0 ||
    segmentIndex >= stops.length - 1
  ) {
    return replacement;
  }

  const flat: { seg: number; local: number }[] = [];
  segments.forEach((seg, segIndex) => {
    seg.coords.forEach((pt, local) => {
      if (local === 0 && flat.length > 0) {
        const prev = flat[flat.length - 1];
        const prevPt = segments[prev.seg].coords[prev.local];
        if (prevPt.lat === pt.lat && prevPt.lng === pt.lng) return;
      }
      flat.push({ seg: segIndex, local });
    });
  });
  if (flat.length < 2) return replacement;

  const flatPoints = flat.map((p) => segments[p.seg].coords[p.local]);
  const aligned = flat.length === polyline.length ? polyline : flatPoints;
  const indexes = projectStopsOntoPolyline(aligned, stops);
  const start = indexes[segmentIndex];
  const end = indexes[segmentIndex + 1];
  if (end < start) return replacement;

  const take = (from: number, to: number): T[] => {
    const out: T[] = [];
    let current: T | null = null;
    let currentSeg = -1;
    for (let i = from; i < to; i++) {
      const piece = flat[i];
      if (!piece) continue;
      const pt = segments[piece.seg].coords[piece.local];
      if (!current || currentSeg !== piece.seg) {
        current = { ...segments[piece.seg], coords: [pt] };
        currentSeg = piece.seg;
        out.push(current);
      } else {
        current.coords.push(pt);
      }
    }
    return out.filter((s) => s.coords.length >= 2);
  };

  return [...take(0, start + 1), ...replacement, ...take(end, flat.length)];
}

/** Portion of a route shape that runs from stops[segmentIndex] to the next stop. */
export function slicePolylineBetweenStops(
  polyline: LatLng[],
  stops: LatLng[],
  segmentIndex: number,
): LatLng[] {
  if (polyline.length < 2 || stops.length < 2) return [];
  if (segmentIndex < 0 || segmentIndex >= stops.length - 1) return [];

  const indexes = projectStopsOntoPolyline(polyline, stops);
  const start = indexes[segmentIndex];
  const end = indexes[segmentIndex + 1];
  const from = stops[segmentIndex];
  const to = stops[segmentIndex + 1];
  const mid = end >= start ? polyline.slice(start, end + 1) : [];
  const out: LatLng[] = [from, ...mid, to];
  return out.filter(
    (p, i) => i === 0 || p.lat !== out[i - 1].lat || p.lng !== out[i - 1].lng,
  );
}

/** Slice a decoded route shape to one leg using MapQuest `legIndexes` (shape point indices). */
export function slicePolylineByLegIndex(
  polyline: LatLng[],
  legIndexes: number[],
  legIndex: number,
  legCount: number,
): LatLng[] {
  if (polyline.length < 2 || legCount < 1 || legIndex < 0 || legIndex >= legCount) return [];
  if (legIndexes.length < 1) return [];

  const indexes = legIndexesAsPointIndexes(legIndexes, polyline.length);
  const start = Math.max(0, Math.min(polyline.length - 1, indexes[legIndex] ?? 0));
  const end =
    legIndex === legCount - 1
      ? polyline.length - 1
      : Math.max(
          start + 1,
          Math.min(polyline.length - 1, indexes[legIndex + 1] ?? polyline.length - 1),
        );

  if (end <= start) return [];
  return polyline.slice(start, end + 1);
}

export function trimPolylineByFraction(latLngs: LatLngTuple[], fraction: number): LatLngTuple[] {
  if (latLngs.length === 0) return [];
  if (fraction <= 0) return [latLngs[0]];
  if (fraction >= 1) return latLngs;
  if (latLngs.length < 2) return latLngs;

  const segLens: number[] = [];
  let total = 0;
  for (let i = 1; i < latLngs.length; i++) {
    const d = haversineMi(latLngs[i - 1][0], latLngs[i - 1][1], latLngs[i][0], latLngs[i][1]);
    segLens.push(d);
    total += d;
  }
  if (total <= 0) return latLngs.slice(0, 2);

  const target = total * fraction;
  let acc = 0;
  const out: LatLngTuple[] = [latLngs[0]];
  for (let i = 0; i < segLens.length; i++) {
    const seg = segLens[i];
    if (acc + seg >= target) {
      const t = (target - acc) / seg;
      const [lat0, lng0] = latLngs[i];
      const [lat1, lng1] = latLngs[i + 1];
      out.push([lat0 + (lat1 - lat0) * t, lng0 + (lng1 - lng0) * t]);
      return out;
    }
    acc += seg;
    out.push(latLngs[i + 1]);
  }
  return latLngs;
}

export function computeLinearProgressWithPause(
  elapsedMs: number,
  durationMs: number,
  pauseAtLinear: number,
  pauseMs: number,
): number {
  const pauseStart = durationMs * pauseAtLinear;
  let effective = elapsedMs;
  if (elapsedMs > pauseStart) {
    effective = pauseStart + Math.max(0, elapsedMs - pauseStart - pauseMs);
  }
  return Math.min(1, effective / durationMs);
}
