import { along, bearing, distance, length, lineString } from '@turf/turf';
import type { Feature, LineString, Position } from 'geojson';
import type { ExpressionSpecification, GeoJSONSource, Map as MaplibreMap } from 'maplibre-gl';
import { getDirections } from '@/lib/mapquest';
import { getMapStyleEntry } from '@/lib/mapStyles/config';
import { DYNAMIC_3D_STYLE_ID } from '@/lib/mapStyles/light3dBuildings';
import { getMapStyleNavigatePreset } from '@/lib/mapStyles/mapStyleNavigate';
import { getLight3dHour, nearestLight3dPhase } from '@/lib/mapStyles/timeOfDay';

/** Demo driving speed (~freeway cruise). Tune here. */
export const DYNAMIC_3D_NAVIGATE_SPEED_KMH = 68;

const SPEED_M_S = (DYNAMIC_3D_NAVIGATE_SPEED_KMH * 1000) / 3600;
const RESAMPLE_STEP_M = 5;
/** Bearing smoothing — lookahead along the polyline. */
const BEARING_LOOKAHEAD_M = 22;
const BEARING_LERP = 0.14;
/** Chase camera zoom: closer baseline coast, clear pull-in on bends (buildings stay readable). */
const CHASE_ZOOM_COAST = 16.48;
const CHASE_ZOOM_TURN = 18.42;
const CHASE_ZOOM_DEFAULT = CHASE_ZOOM_COAST;
const TURN_ZOOM_START_DEG = 5;
const TURN_ZOOM_FULL_DEG = 26;
/** Precomputed profile: lookahead + light smoothing — heavy blur was washing out corners. */
const TURN_PROFILE_LOOKAHEAD_M = 95;
const TURN_PROFILE_SMOOTH_M = 28;
const ZOOM_PROFILE_SMOOTH_M = 32;
/** Stretch profile toward coast vs turn so bend zoom reads on the street. */
const ZOOM_PROFILE_CONTRAST = 1.38;
/** Exponential zoom easing (1/s). */
const ZOOM_RESPONSE_PER_S = 2.35;
const CHASE_PITCH = 58;
const CHASE_PADDING_BOTTOM = 72;

const SOURCE_ROUTE = 'dynamic3d-nav-route';
const SOURCE_PUCK = 'dynamic3d-nav-puck';
const LAYER_GLOW = 'dynamic3d-nav-glow';
const LAYER_CASING = 'dynamic3d-nav-casing';
const LAYER_RIBBON = 'dynamic3d-nav-ribbon';
const LAYER_PUCK_ARROW = 'dynamic3d-nav-puck-arrow';
const NAV_ARROW_IMAGE_ID = 'dynamic3d-nav-arrow';
const NAV_ARROW_URL = '/map-styles/nav-location-arrow.png?v=2';
/** Artwork wedge points ~45° clockwise from north in the PNG. */
const NAV_ARROW_HEADING_OFFSET = 45;

const ROUTE_PRIMARY = '#007AFF';
const ROUTE_CASING = '#0051B8';
const ROUTE_UNDRIVEN = 'rgba(120, 135, 158, 0.42)';

const BUILDING_LAYER_ANCHORS = [
  'building-contact-shadow',
  'building-ground-edge',
  'building-storefront',
  'building-3d',
  'building-roof',
  'building-fill',
] as const;

export type Dynamic3dNavigatePhase = 'idle' | 'loading' | 'driving' | 'paused';

export type Dynamic3dRouteNavigateController = {
  getPhase: () => Dynamic3dNavigatePhase;
  start: () => Promise<void>;
  pause: () => void;
  resume: () => void;
  stop: () => void;
  togglePause: () => void;
  destroy: () => void;
};

type SavedCamera = {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
  padding: { top: number; bottom: number; left: number; right: number };
};

function firstBuildingLayerId(map: MaplibreMap): string | undefined {
  for (const id of BUILDING_LAYER_ANCHORS) {
    if (map.getLayer(id)) return id;
  }
  return undefined;
}

export function ensureDynamic3dRouteBelowBuildings(map: MaplibreMap): void {
  const beforeId = firstBuildingLayerId(map);
  if (!beforeId) return;
  for (const id of [LAYER_GLOW, LAYER_CASING, LAYER_RIBBON, LAYER_PUCK_ARROW]) {
    if (!map.getLayer(id)) continue;
    try {
      map.moveLayer(id, beforeId);
    } catch {
      /* ignore */
    }
  }
}

function resampleRoute(coords: Position[]): Position[] {
  if (coords.length < 2) return coords;
  const ls = lineString(coords);
  const totalKm = length(ls, { units: 'kilometers' });
  const totalM = totalKm * 1000;
  if (totalM <= RESAMPLE_STEP_M) return coords;

  const out: Position[] = [];
  for (let d = 0; d <= totalM; d += RESAMPLE_STEP_M) {
    const pt = along(ls, d / 1000, { units: 'kilometers' });
    out.push(pt.geometry.coordinates);
  }
  const last = coords[coords.length - 1];
  const tail = out[out.length - 1];
  if (!tail || tail[0] !== last[0] || tail[1] !== last[1]) out.push(last);
  return out;
}

function turnAngleAt(coords: Position[], index: number): number {
  if (index <= 0 || index >= coords.length - 1) return 0;
  const a = coords[index - 1];
  const b = coords[index];
  const c = coords[index + 1];
  const brg1 = bearing(a, b);
  const brg2 = bearing(b, c);
  let delta = ((brg2 - brg1 + 540) % 360) - 180;
  return Math.abs(delta);
}

function lerpBearing(current: number, target: number, t: number): number {
  const delta = ((target - current + 540) % 360) - 180;
  return (current + delta * t + 360) % 360;
}

function smoothstep01(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

function chaseZoomForTurn(turnDegrees: number): number {
  if (turnDegrees <= TURN_ZOOM_START_DEG) return CHASE_ZOOM_COAST;
  const t = smoothstep01(
    (turnDegrees - TURN_ZOOM_START_DEG) / (TURN_ZOOM_FULL_DEG - TURN_ZOOM_START_DEG),
  );
  return CHASE_ZOOM_COAST + (CHASE_ZOOM_TURN - CHASE_ZOOM_COAST) * t;
}

function profileRadiusForMeters(spanM: number): number {
  return Math.max(1, Math.ceil(spanM / RESAMPLE_STEP_M));
}

/** Box-blur a 1D profile so zoom only eases — no vertex-to-vertex flicker. */
function boxBlurProfile(values: Float32Array, halfWidthSamples: number): Float32Array {
  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) {
    let sum = 0;
    let count = 0;
    const lo = Math.max(0, i - halfWidthSamples);
    const hi = Math.min(values.length - 1, i + halfWidthSamples);
    for (let j = lo; j <= hi; j++) {
      sum += values[j];
      count++;
    }
    out[i] = count > 0 ? sum / count : values[i];
  }
  return out;
}

/** Turn intensity + target zoom sampled along the resampled route (built once per drive). */
function buildChaseZoomProfile(coords: Position[]): Float32Array {
  const n = coords.length;
  if (n < 2) return new Float32Array([CHASE_ZOOM_DEFAULT]);

  const rawTurn = new Float32Array(n);
  for (let i = 0; i < n; i++) rawTurn[i] = turnAngleAt(coords, i);

  const lookahead = profileRadiusForMeters(TURN_PROFILE_LOOKAHEAD_M);
  const forwardMax = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let maxT = 0;
    const end = Math.min(n - 1, i + lookahead);
    for (let j = i; j <= end; j++) maxT = Math.max(maxT, rawTurn[j]);
    forwardMax[i] = maxT;
  }

  const turnSmooth = boxBlurProfile(
    forwardMax,
    profileRadiusForMeters(TURN_PROFILE_SMOOTH_M),
  );

  const zoomRaw = new Float32Array(n);
  for (let i = 0; i < n; i++) zoomRaw[i] = chaseZoomForTurn(turnSmooth[i]);

  const zoomSoft = boxBlurProfile(zoomRaw, profileRadiusForMeters(ZOOM_PROFILE_SMOOTH_M));
  const mid = (CHASE_ZOOM_COAST + CHASE_ZOOM_TURN) / 2;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let z = mid + (zoomSoft[i] - mid) * ZOOM_PROFILE_CONTRAST;
    out[i] = Math.min(CHASE_ZOOM_TURN, Math.max(CHASE_ZOOM_COAST, z));
  }
  return out;
}

function sampleZoomProfile(profile: Float32Array, distanceM: number): number {
  if (profile.length === 0) return CHASE_ZOOM_DEFAULT;
  if (profile.length === 1) return profile[0];
  const f = distanceM / RESAMPLE_STEP_M;
  const i = Math.floor(f);
  if (i >= profile.length - 1) return profile[profile.length - 1];
  const t = f - i;
  return profile[i] + (profile[i + 1] - profile[i]) * t;
}

function isNightForRoute(map: MaplibreMap): boolean {
  try {
    const phase = nearestLight3dPhase(getLight3dHour(map));
    return phase === 'night' || phase === 'dusk';
  } catch {
    return false;
  }
}

function setRouteNightStyles(map: MaplibreMap, night: boolean): void {
  if (!map.getLayer(LAYER_GLOW)) return;
  try {
    map.setPaintProperty(LAYER_GLOW, 'line-opacity', night ? 0.55 : 0.32);
  } catch {
    /* ignore */
  }
}

function buildRibbonGradient(progress: number): ExpressionSpecification {
  const p = Math.max(0, Math.min(1, progress));
  if (p <= 0) {
    return ['interpolate', ['linear'], ['line-progress'], 0, ROUTE_UNDRIVEN, 1, ROUTE_UNDRIVEN];
  }
  if (p >= 1) {
    return ['interpolate', ['linear'], ['line-progress'], 0, ROUTE_PRIMARY, 1, ROUTE_PRIMARY];
  }

  const split = p;
  const leadIn = split > 0.0002 ? split - 0.0001 : 0;
  if (leadIn <= 0) {
    return [
      'interpolate',
      ['linear'],
      ['line-progress'],
      0,
      ROUTE_UNDRIVEN,
      split,
      ROUTE_PRIMARY,
      1,
      ROUTE_PRIMARY,
    ];
  }

  return [
    'interpolate',
    ['linear'],
    ['line-progress'],
    0,
    ROUTE_UNDRIVEN,
    leadIn,
    ROUTE_UNDRIVEN,
    split,
    ROUTE_PRIMARY,
    1,
    ROUTE_PRIMARY,
  ];
}

function updateRibbonGradient(map: MaplibreMap, progress: number): void {
  try {
    map.setPaintProperty(LAYER_RIBBON, 'line-gradient', buildRibbonGradient(progress));
  } catch {
    /* ignore */
  }
}

function ensureNavArrowImage(map: MaplibreMap): Promise<void> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        if (map.hasImage(NAV_ARROW_IMAGE_ID)) {
          map.removeImage(NAV_ARROW_IMAGE_ID);
        }
        map.addImage(NAV_ARROW_IMAGE_ID, img, { pixelRatio: 2 });
        resolve();
      } catch (e) {
        reject(e);
      }
    };
    img.onerror = () => reject(new Error('Failed to load navigation icon'));
    img.src = NAV_ARROW_URL;
  });
}

function removeNavigateLayers(map: MaplibreMap): void {
  for (const id of [
    LAYER_PUCK_ARROW,
    LAYER_RIBBON,
    LAYER_CASING,
    LAYER_GLOW,
  ]) {
    try {
      if (map.getLayer(id)) map.removeLayer(id);
    } catch {
      /* ignore */
    }
  }
  for (const src of [SOURCE_PUCK, SOURCE_ROUTE]) {
    try {
      if (map.getSource(src)) map.removeSource(src);
    } catch {
      /* ignore */
    }
  }
}

function addNavigateLayers(map: MaplibreMap, route: Feature<LineString>): void {
  const beforeId = firstBuildingLayerId(map);

  if (!map.getSource(SOURCE_ROUTE)) {
    map.addSource(SOURCE_ROUTE, { type: 'geojson', lineMetrics: true, data: route });
  } else {
    (map.getSource(SOURCE_ROUTE) as GeoJSONSource).setData(route);
  }

  const start = route.geometry.coordinates[0];
  const initialHeading =
    route.geometry.coordinates.length >= 2
      ? bearing(start, route.geometry.coordinates[1])
      : 0;

  if (!map.getSource(SOURCE_PUCK)) {
    map.addSource(SOURCE_PUCK, {
      type: 'geojson',
      data: {
        type: 'Feature',
        properties: { heading: initialHeading },
        geometry: { type: 'Point', coordinates: start },
      },
    });
  }

  const addLine = (id: string, paint: Record<string, unknown>, layout?: Record<string, unknown>) => {
    if (map.getLayer(id)) return;
    map.addLayer(
      {
        id,
        type: 'line',
        source: SOURCE_ROUTE,
        layout: { 'line-cap': 'round', 'line-join': 'round', ...layout },
        paint,
      },
      beforeId,
    );
  };

  addLine(LAYER_GLOW, {
    'line-color': ROUTE_PRIMARY,
    'line-width': ['interpolate', ['linear'], ['zoom'], 15, 10, 17, 18, 18, 24],
    'line-blur': 6,
    'line-opacity': 0.32,
  });

  addLine(LAYER_CASING, {
    'line-color': ROUTE_CASING,
    'line-width': ['interpolate', ['linear'], ['zoom'], 15, 6, 17, 11, 18, 14],
    'line-opacity': 0.85,
  });

  if (!map.getLayer(LAYER_RIBBON)) {
    map.addLayer(
      {
        id: LAYER_RIBBON,
        type: 'line',
        source: SOURCE_ROUTE,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-width': ['interpolate', ['linear'], ['zoom'], 15, 4, 17, 8, 18, 10],
          'line-gradient': buildRibbonGradient(0),
        },
      },
      beforeId,
    );
  }

  if (!map.getLayer(LAYER_PUCK_ARROW)) {
    map.addLayer(
      {
        id: LAYER_PUCK_ARROW,
        type: 'symbol',
        source: SOURCE_PUCK,
        layout: {
          'icon-image': NAV_ARROW_IMAGE_ID,
          'icon-size': ['interpolate', ['linear'], ['zoom'], 15, 0.17, 17, 0.21, 18, 0.24],
          'icon-rotate': ['-', ['get', 'heading'], NAV_ARROW_HEADING_OFFSET],
          'icon-rotation-alignment': 'map',
          'icon-pitch-alignment': 'map',
          'icon-anchor': 'center',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      },
      beforeId,
    );
  }

  ensureDynamic3dRouteBelowBuildings(map);
  setRouteNightStyles(map, isNightForRoute(map));
  updateRibbonGradient(map, 0);
}

function shapeFromDirectionsLegs(
  legs: { latLngs?: { lat: number; lng: number }[]; maneuvers?: { startPoint?: { lat: number; lng: number } }[] }[],
): Position[] | null {
  const out: Position[] = [];
  const pushUnique = (lng: number, lat: number) => {
    const tail = out[out.length - 1];
    if (tail && tail[0] === lng && tail[1] === lat) return;
    out.push([lng, lat]);
  };

  for (const leg of legs) {
    const pts = leg.latLngs;
    if (Array.isArray(pts) && pts.length >= 2) {
      for (const p of pts) {
        if (Number.isFinite(p.lng) && Number.isFinite(p.lat)) pushUnique(p.lng, p.lat);
      }
      continue;
    }
    const maneuvers = leg.maneuvers;
    if (!Array.isArray(maneuvers)) continue;
    for (const m of maneuvers) {
      const sp = m.startPoint;
      if (sp && Number.isFinite(sp.lng) && Number.isFinite(sp.lat)) pushUnique(sp.lng, sp.lat);
    }
  }

  return out.length >= 2 ? out : null;
}

export function createDynamic3dRouteNavigate(
  map: MaplibreMap,
  options: {
    styleId?: string;
    onPhaseChange?: (phase: Dynamic3dNavigatePhase) => void;
    onPlaybackActiveChange?: (active: boolean) => void;
    onError?: (message: string) => void;
  } = {},
): Dynamic3dRouteNavigateController {
  const styleId = options.styleId ?? DYNAMIC_3D_STYLE_ID;
  let phase: Dynamic3dNavigatePhase = 'idle';
  let destroyed = false;
  let raf = 0;
  let lastTs = 0;
  let distanceM = 0;
  let totalM = 1;
  let coords: Position[] = [];
  let smoothBearing = 0;
  let smoothZoom = CHASE_ZOOM_DEFAULT;
  let chaseZoomProfile: Float32Array = new Float32Array([CHASE_ZOOM_DEFAULT]);
  let savedCamera: SavedCamera | null = null;

  const setPhase = (p: Dynamic3dNavigatePhase) => {
    phase = p;
    options.onPhaseChange?.(p);
    options.onPlaybackActiveChange?.(p === 'driving');
  };

  const saveCamera = () => {
    const c = map.getCenter();
    const pad = map.getPadding();
    savedCamera = {
      center: [c.lng, c.lat],
      zoom: map.getZoom(),
      pitch: map.getPitch(),
      bearing: map.getBearing(),
      padding: {
        top: pad.top ?? 0,
        bottom: pad.bottom ?? 0,
        left: pad.left ?? 0,
        right: pad.right ?? 0,
      },
    };
  };

  const setPuck = (pos: Position, heading: number) => {
    const src = map.getSource(SOURCE_PUCK) as GeoJSONSource | undefined;
    src?.setData({
      type: 'Feature',
      properties: { heading },
      geometry: { type: 'Point', coordinates: pos },
    });
  };

  const positionAtDistance = (d: number): { pos: Position; index: number } => {
    if (coords.length < 2) return { pos: coords[0] ?? [0, 0], index: 0 };
    let acc = 0;
    for (let i = 1; i < coords.length; i++) {
      const seg = distance(coords[i - 1], coords[i], { units: 'meters' });
      if (acc + seg >= d) {
        const t = seg > 0 ? (d - acc) / seg : 0;
        const lng = coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * t;
        const lat = coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * t;
        return { pos: [lng, lat], index: i };
      }
      acc += seg;
    }
    return { pos: coords[coords.length - 1], index: coords.length - 1 };
  };

  const frame = (ts: number) => {
    if (destroyed || phase !== 'driving') return;
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;

    const { index } = positionAtDistance(distanceM);
    const turn = turnAngleAt(coords, index);
    let speed = SPEED_M_S;
    if (turn > 28) speed *= 0.55 + 0.45 * Math.max(0, 1 - (turn - 28) / 50);

    distanceM += speed * dt;
    if (distanceM >= totalM) {
      distanceM = totalM;
      cancelAnimationFrame(raf);
      raf = 0;
      stopInternal(true);
      return;
    }

    const { pos } = positionAtDistance(distanceM);
    const bearingLook = positionAtDistance(Math.min(totalM, distanceM + BEARING_LOOKAHEAD_M)).pos;
    const targetBearing = bearing(pos, bearingLook);
    smoothBearing = lerpBearing(smoothBearing, targetBearing, BEARING_LERP);

    const targetZoom = sampleZoomProfile(chaseZoomProfile, distanceM);
    const zoomAlpha = 1 - Math.exp(-ZOOM_RESPONSE_PER_S * dt);
    smoothZoom += (targetZoom - smoothZoom) * zoomAlpha;

    setPuck(pos, smoothBearing);
    updateRibbonGradient(map, distanceM / totalM);
    setRouteNightStyles(map, isNightForRoute(map));

    map.jumpTo({
      center: [pos[0], pos[1]],
      zoom: smoothZoom,
      pitch: CHASE_PITCH,
      bearing: smoothBearing,
      padding: { top: 0, bottom: CHASE_PADDING_BOTTOM, left: 0, right: 0 },
    });

    raf = requestAnimationFrame(frame);
  };

  const stopInternal = (completed: boolean) => {
    cancelAnimationFrame(raf);
    raf = 0;
    lastTs = 0;

    removeNavigateLayers(map);

    const showcase = getMapStyleEntry(styleId)?.showcase;
    const restore = savedCamera;
    if (restore) {
      map.easeTo({
        center: restore.center,
        zoom: restore.zoom,
        pitch: restore.pitch,
        bearing: restore.bearing,
        padding: restore.padding,
        duration: completed ? 1400 : 900,
        essential: false,
      });
    } else if (showcase) {
      map.easeTo({
        center: [showcase.lng, showcase.lat],
        zoom: showcase.zoom,
        pitch: showcase.pitch ?? 55,
        bearing: showcase.bearing ?? 24,
        duration: 1400,
        essential: false,
      });
    }

    savedCamera = null;
    setPhase('idle');
    options.onPlaybackActiveChange?.(false);
  };

  const loadRoute = async (): Promise<Position[]> => {
    const { from, to } = getMapStyleNavigatePreset(styleId);
    const result = await getDirections(from, to, 'fastest');
    let pts = result?.shapePoints?.map((p) => [p.lng, p.lat] as Position);
    if ((!pts || pts.length < 2) && result?.legs?.length) {
      pts = shapeFromDirectionsLegs(result.legs) ?? undefined;
    }
    if (!pts || pts.length < 2) {
      throw new Error('Could not load the demo route. Check your MapQuest API key.');
    }
    return resampleRoute(pts);
  };

  const start = async () => {
    if (destroyed || phase === 'loading' || phase === 'driving') return;
    setPhase('loading');
    try {
      saveCamera();

      coords = await loadRoute();
      if (destroyed) return;

      totalM = 0;
      for (let i = 1; i < coords.length; i++) {
        totalM += distance(coords[i - 1], coords[i], { units: 'meters' });
      }
      if (totalM < 1) {
        throw new Error('Demo route has no drivable distance.');
      }

      distanceM = 0;
      chaseZoomProfile = buildChaseZoomProfile(coords);
      const ls = lineString(coords);
      await ensureNavArrowImage(map);
      if (destroyed) return;
      addNavigateLayers(map, ls);
      const startPos = coords[0];
      const look = coords[Math.min(3, coords.length - 1)];
      smoothBearing = bearing(startPos, look);
      smoothZoom = sampleZoomProfile(chaseZoomProfile, 0);
      setPuck(startPos, smoothBearing);
      updateRibbonGradient(map, 0);

      map.jumpTo({
        center: [startPos[0], startPos[1]],
        zoom: smoothZoom,
        pitch: CHASE_PITCH,
        bearing: smoothBearing,
        padding: { top: 0, bottom: CHASE_PADDING_BOTTOM, left: 0, right: 0 },
      });

      if (destroyed) return;

      setPhase('driving');
      lastTs = 0;
      raf = requestAnimationFrame(frame);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Could not start route simulation.';
      if (process.env.NODE_ENV === 'development') {
        // eslint-disable-next-line no-console -- dev diagnosis
        console.warn('[Dynamic 3D Navigate]', message, err);
      }
      options.onError?.(message);
      setPhase('idle');
      removeNavigateLayers(map);
      savedCamera = null;
      options.onPlaybackActiveChange?.(false);
    }
  };

  const pause = () => {
    if (phase !== 'driving') return;
    cancelAnimationFrame(raf);
    raf = 0;
    lastTs = 0;
    setPhase('paused');
    options.onPlaybackActiveChange?.(false);
  };

  const resume = () => {
    if (phase !== 'paused') return;
    setPhase('driving');
    options.onPlaybackActiveChange?.(true);
    lastTs = 0;
    raf = requestAnimationFrame(frame);
  };

  const stop = () => {
    if (phase === 'idle') return;
    cancelAnimationFrame(raf);
    raf = 0;
    stopInternal(false);
  };

  const destroy = () => {
    destroyed = true;
    cancelAnimationFrame(raf);
    raf = 0;
    removeNavigateLayers(map);
    setPhase('idle');
    options.onPlaybackActiveChange?.(false);
  };

  return {
    getPhase: () => phase,
    start,
    pause,
    resume,
    stop,
    togglePause: () => {
      if (phase === 'driving') pause();
      else if (phase === 'paused') resume();
    },
    destroy,
  };
}