/**
 * MapQuest Traffic v2 Flow (GeoJSON) + route ribbon colored from live flow geometry.
 */

import { pointToLineDistance, lineString } from '@turf/turf';
import { getApiKey } from './mapquest';
import {
  buildTrafficRouteSegments,
  type RouteLeg,
  type TrafficRouteSegment,
} from './truckRouteTrafficSegments';

const FLOW_PATH = 'traffic/v2/flow';
const DEGREES_PER_PIXEL_PER_SCALE = 1 / (72 * 5_700_000);
const AREA_LIMIT_DEG = 0.98;
const AREA_MARGIN_DEG = 0.03;
const MAX_FLOW_TILES = 24;
const MAX_CONCURRENT_FLOW = 6;
const ROUTE_FLOW_CONCURRENT = 10;
const MATCH_MAX_METERS = 55;
/** Max shape vertices used for traffic coloring (fullShape can return 5k+). */
const ROUTE_RIBBON_MAX_SHAPE_POINTS = 400;
const ROUTE_RIBBON_MAX_MATCH_EDGES = 1800;
const ROUTE_EDGE_CELL_DEG = 0.018;
const FLOW_TILE_CACHE_MS = 45_000;

const flowTileCache = new Map<string, { ts: number; edges: FlowEdge[] }>();

/** Official MapQuest traffic layer palette (MapQuest.js defaults). */
export const MQ_TRAFFIC_FLOW_COLORS: Record<string, string> = {
  green: '#1ca747',
  yellow: '#feeb41',
  red: '#df0021',
  black: '#0c0000',
  unknown: '#94a3b8',
};

/** Readable on dark vector basemaps (widget overlay). */
export const MQ_TRAFFIC_FLOW_DISPLAY_COLORS: Record<string, string> = {
  green: '#34d399',
  yellow: '#f0d030',
  red: '#ef4444',
  black: '#451a1a',
  unknown: '#94a3b8',
};

const FLOW_SEVERITY_DRAW_ORDER = ['green', 'yellow', 'red', 'black'] as const;
export type FlowSeverity = (typeof FLOW_SEVERITY_DRAW_ORDER)[number];

const MAP_SCALE_BY_ZOOM: Array<{ zoom: number; scale: number }> = [
  { zoom: 11, scale: 216_671 },
  { zoom: 12, scale: 108_335 },
  { zoom: 13, scale: 54_167 },
  { zoom: 14, scale: 27_083 },
  { zoom: 15, scale: 13_541 },
  { zoom: 16, scale: 6_770 },
  { zoom: 17, scale: 3_385 },
  { zoom: 18, scale: 1_692 },
];

export type LatLng = { lat: number; lng: number };

type FlowTile = {
  centerLat: number;
  centerLng: number;
  south: number;
  north: number;
  west: number;
  east: number;
  mapWidth: number;
  mapHeight: number;
  mapScale: number;
};

type FlowEdge = {
  severity: FlowSeverity;
  color: string;
  coords: [number, number][]; // [lng, lat]
  south: number;
  north: number;
  west: number;
  east: number;
};

function proxyUrl(params: URLSearchParams): string {
  const qs = params.toString();
  const key = getApiKey();
  return key ? `/api/mapquest?${qs}&apiKey=${encodeURIComponent(key)}` : `/api/mapquest?${qs}`;
}

function coverageDegrees(sidePixels: number, mapScale: number): number {
  return sidePixels * mapScale * DEGREES_PER_PIXEL_PER_SCALE;
}

/** Pick mapScale + pixel side so the flow request covers the tile bbox (≤ ~1°). */
function flowViewForSpan(spanDeg: number): { mapWidth: number; mapHeight: number; mapScale: number } {
  const need = Math.max(spanDeg + AREA_MARGIN_DEG, 0.05);
  for (let side = 400; side <= 1600; side += 200) {
    for (const { scale } of MAP_SCALE_BY_ZOOM) {
      const cov = coverageDegrees(side, scale);
      if (cov >= need && cov <= AREA_LIMIT_DEG) {
        return { mapWidth: side, mapHeight: side, mapScale: scale };
      }
    }
  }
  const scale = MAP_SCALE_BY_ZOOM[1]!.scale;
  const side = 1600;
  return { mapWidth: side, mapHeight: side, mapScale: scale };
}

/** Uniform decimation — ribbon does not need sub‑10m vertices for traffic coloring. */
function decimateRouteShape(points: LatLng[], maxPoints = ROUTE_RIBBON_MAX_SHAPE_POINTS): LatLng[] {
  if (points.length <= maxPoints) return points;
  const out: LatLng[] = [points[0]!];
  const inner = maxPoints - 2;
  const step = (points.length - 1) / (inner + 1);
  for (let i = 1; i <= inner; i++) {
    out.push(points[Math.min(points.length - 1, Math.round(i * step))]!);
  }
  out.push(points[points.length - 1]!);
  return out;
}

function capEdgesForRouteRibbon(edges: FlowEdge[]): FlowEdge[] {
  if (edges.length <= ROUTE_RIBBON_MAX_MATCH_EDGES) return edges;
  const bySeverity: Record<FlowSeverity, FlowEdge[]> = {
    green: [],
    yellow: [],
    red: [],
    black: [],
  };
  for (const e of edges) bySeverity[e.severity]?.push(e);

  const keepBlack = Math.min(bySeverity.black.length, 40);
  const keepRed = Math.min(bySeverity.red.length, 120);
  const keepYellow = Math.min(bySeverity.yellow.length, 200);
  const reserved = keepBlack + keepRed + keepYellow;
  const greenBudget = Math.max(0, ROUTE_RIBBON_MAX_MATCH_EDGES - reserved);

  return [
    ...sampleEdges(bySeverity.black, keepBlack),
    ...sampleEdges(bySeverity.red, keepRed),
    ...sampleEdges(bySeverity.yellow, keepYellow),
    ...sampleEdges(bySeverity.green, greenBudget),
  ];
}

function edgeSpatialIndex(edges: FlowEdge[]): Map<string, FlowEdge[]> {
  const grid = new Map<string, FlowEdge[]>();
  const pad = 0.025;
  for (const e of edges) {
    const r0 = Math.floor((e.south - pad) / ROUTE_EDGE_CELL_DEG);
    const r1 = Math.floor((e.north + pad) / ROUTE_EDGE_CELL_DEG);
    const c0 = Math.floor((e.west - pad) / ROUTE_EDGE_CELL_DEG);
    const c1 = Math.floor((e.east + pad) / ROUTE_EDGE_CELL_DEG);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const key = `${r}:${c}`;
        const arr = grid.get(key);
        if (arr) arr.push(e);
        else grid.set(key, [e]);
      }
    }
  }
  return grid;
}

function edgesNearPoint(lat: number, lng: number, grid: Map<string, FlowEdge[]>): FlowEdge[] {
  const r = Math.floor(lat / ROUTE_EDGE_CELL_DEG);
  const c = Math.floor(lng / ROUTE_EDGE_CELL_DEG);
  const out: FlowEdge[] = [];
  const seen = new Set<FlowEdge>();
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      for (const e of grid.get(`${r + dr}:${c + dc}`) ?? []) {
        if (!seen.has(e)) {
          seen.add(e);
          out.push(e);
        }
      }
    }
  }
  return out;
}

function bboxOfPoints(points: LatLng[]) {
  let south = Infinity;
  let north = -Infinity;
  let west = Infinity;
  let east = -Infinity;
  for (const p of points) {
    south = Math.min(south, p.lat);
    north = Math.max(north, p.lat);
    west = Math.min(west, p.lng);
    east = Math.max(east, p.lng);
  }
  return { south, north, west, east };
}

/** Split a long route into tiles that each fit MapQuest flow area limits. */
export function planFlowTilesForRoute(points: LatLng[]): FlowTile[] {
  if (points.length < 2) return [];

  const tiles: FlowTile[] = [];
  let chunk: LatLng[] = [points[0]!];

  const flush = () => {
    if (chunk.length < 2) return;
    const bb = bboxOfPoints(chunk);
    const latSpan = bb.north - bb.south;
    const lngSpan = bb.east - bb.west;
    const span = Math.max(latSpan, lngSpan, 0.05);
    const view = flowViewForSpan(span);
    tiles.push({
      centerLat: (bb.south + bb.north) / 2,
      centerLng: (bb.west + bb.east) / 2,
      ...bb,
      ...view,
    });
    chunk = [chunk[chunk.length - 1]!];
  };

  for (let i = 1; i < points.length; i++) {
    const p = points[i]!;
    const trial = [...chunk, p];
    const bb = bboxOfPoints(trial);
    const latSpan = bb.north - bb.south;
    const lngSpan = bb.east - bb.west;
    if (Math.max(latSpan, lngSpan) > AREA_LIMIT_DEG - AREA_MARGIN_DEG && chunk.length >= 2) {
      flush();
      chunk = [chunk[chunk.length - 1]!, p];
    } else {
      chunk = trial;
    }
  }
  if (chunk.length >= 2) flush();

  return tiles.slice(0, MAX_FLOW_TILES);
}

/** Viewport tiles for MapQuest flow overlay (area map). */
export function planFlowTilesForBounds(bounds: {
  north: number;
  south: number;
  east: number;
  west: number;
}): FlowTile[] {
  const latSpan = Math.max(bounds.north - bounds.south, 0.02);
  const lngSpan = Math.max(bounds.east - bounds.west, 0.02);
  const limit = AREA_LIMIT_DEG - AREA_MARGIN_DEG;

  if (Math.max(latSpan, lngSpan) <= limit) {
    const view = flowViewForSpan(Math.max(latSpan, lngSpan));
    return [
      {
        centerLat: (bounds.south + bounds.north) / 2,
        centerLng: (bounds.west + bounds.east) / 2,
        south: bounds.south,
        north: bounds.north,
        west: bounds.west,
        east: bounds.east,
        ...view,
      },
    ];
  }

  const nLat = Math.min(6, Math.max(1, Math.ceil(latSpan / limit)));
  const nLng = Math.min(6, Math.max(1, Math.ceil(lngSpan / limit)));
  const tiles: FlowTile[] = [];
  for (let i = 0; i < nLat; i++) {
    for (let j = 0; j < nLng; j++) {
      const south = bounds.south + (latSpan * i) / nLat;
      const north = bounds.south + (latSpan * (i + 1)) / nLat;
      const west = bounds.west + (lngSpan * j) / nLng;
      const east = bounds.west + (lngSpan * (j + 1)) / nLng;
      const span = Math.max(north - south, east - west, 0.02);
      const view = flowViewForSpan(span);
      tiles.push({
        centerLat: (south + north) / 2,
        centerLng: (west + east) / 2,
        south,
        north,
        west,
        east,
        ...view,
      });
    }
  }
  return tiles.slice(0, MAX_FLOW_TILES);
}

function normalizeFlowSeverity(level: unknown): FlowSeverity {
  const key = String(level ?? 'green').toLowerCase();
  if (key === 'yellow' || key === 'red' || key === 'black' || key === 'green') return key;
  return 'green';
}

function trafficColor(level: unknown): string {
  const key = normalizeFlowSeverity(level);
  return MQ_TRAFFIC_FLOW_DISPLAY_COLORS[key] ?? MQ_TRAFFIC_FLOW_DISPLAY_COLORS.green!;
}

function explodeFlowFeature(feature: any): FlowEdge[] {
  const geom = feature?.geometry;
  const severity = normalizeFlowSeverity(feature?.properties?.traffic);
  const color = trafficColor(severity);
  if (!geom) return [];

  const lineGroups: [number, number][][] = [];
  if (geom.type === 'LineString' && Array.isArray(geom.coordinates)) {
    lineGroups.push(geom.coordinates);
  } else if (geom.type === 'MultiLineString' && Array.isArray(geom.coordinates)) {
    for (const line of geom.coordinates) {
      if (Array.isArray(line)) lineGroups.push(line);
    }
  }

  const out: FlowEdge[] = [];
  for (const coords of lineGroups) {
    if (!Array.isArray(coords) || coords.length < 2) continue;
    let south = Infinity;
    let north = -Infinity;
    let west = Infinity;
    let east = -Infinity;
    for (const c of coords) {
      const lng = Number(c[0]);
      const lat = Number(c[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      south = Math.min(south, lat);
      north = Math.max(north, lat);
      west = Math.min(west, lng);
      east = Math.max(east, lng);
    }
    out.push({ severity, color, coords: coords as [number, number][], south, north, west, east });
  }
  return out;
}

/** Uniform sample without blowing the line budget on the huge green MultiLineString bucket. */
function sampleEdges(edges: FlowEdge[], budget: number): FlowEdge[] {
  if (budget <= 0 || edges.length === 0) return [];
  if (edges.length <= budget) return edges;
  const out: FlowEdge[] = [];
  const step = edges.length / budget;
  for (let i = 0; i < budget; i++) {
    out.push(edges[Math.min(edges.length - 1, Math.floor(i * step))]!);
  }
  return out;
}

function flowLinesFromEdges(
  edges: FlowEdge[],
  max: number,
): Array<{ coords: { lat: number; lng: number }[]; color: string }> {
  if (edges.length === 0 || max <= 0) return [];

  const bySeverity: Record<FlowSeverity, FlowEdge[]> = {
    green: [],
    yellow: [],
    red: [],
    black: [],
  };
  for (const e of edges) {
    bySeverity[e.severity]?.push(e);
  }

  const minTier = { black: 25, red: 80, yellow: 120, green: 0 };
  const reserved =
    Math.min(bySeverity.black.length, minTier.black) +
    Math.min(bySeverity.red.length, minTier.red) +
    Math.min(bySeverity.yellow.length, minTier.yellow);
  const greenBudget = Math.max(0, max - reserved);

  const picked = [
    ...sampleEdges(bySeverity.black, Math.min(bySeverity.black.length, minTier.black)),
    ...sampleEdges(bySeverity.red, Math.min(bySeverity.red.length, minTier.red)),
    ...sampleEdges(bySeverity.yellow, Math.min(bySeverity.yellow.length, minTier.yellow)),
    ...sampleEdges(bySeverity.green, greenBudget),
  ];

  const lines: Array<{ coords: { lat: number; lng: number }[]; color: string; severity: FlowSeverity }> = [];
  for (const e of picked) {
    const coords = e.coords
      .map(([lng, lat]) => ({ lat: Number(lat), lng: Number(lng) }))
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
    if (coords.length >= 2) lines.push({ coords, color: e.color, severity: e.severity });
  }

  lines.sort((a, b) => FLOW_SEVERITY_DRAW_ORDER.indexOf(a.severity) - FLOW_SEVERITY_DRAW_ORDER.indexOf(b.severity));
  return lines.map(({ coords, color }) => ({ coords, color }));
}

function flowTileCacheKey(tile: FlowTile): string {
  return [tile.centerLat, tile.centerLng, tile.mapWidth, tile.mapHeight, tile.mapScale].join('|');
}

async function fetchFlowTile(tile: FlowTile, signal?: AbortSignal): Promise<FlowEdge[]> {
  const cacheKey = flowTileCacheKey(tile);
  const cached = flowTileCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < FLOW_TILE_CACHE_MS) {
    return cached.edges;
  }

  const params = new URLSearchParams({
    endpoint: 'trafficflow',
    mapLat: String(tile.centerLat),
    mapLng: String(tile.centerLng),
    mapWidth: String(tile.mapWidth),
    mapHeight: String(tile.mapHeight),
    mapScale: String(tile.mapScale),
  });

  const res = await fetch(proxyUrl(params), { signal });
  if (!res.ok) return [];
  const data = await res.json();
  if (data?.error) return [];
  const features: any[] = Array.isArray(data?.features) ? data.features : [];
  const edges = features.flatMap(explodeFlowFeature);
  flowTileCache.set(cacheKey, { ts: Date.now(), edges });
  return edges;
}

async function mapPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]!);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return out;
}

function pointInExpandedBox(p: LatLng, box: FlowTile, padDeg: number): boolean {
  return (
    p.lat >= box.south - padDeg &&
    p.lat <= box.north + padDeg &&
    p.lng >= box.west - padDeg &&
    p.lng <= box.east + padDeg
  );
}

function colorForRoutePoint(lng: number, lat: number, edges: FlowEdge[]): string | null {
  let best: string | null = null;
  let bestD = MATCH_MAX_METERS + 1;

  for (const edge of edges) {
    if (lat < edge.south - 0.02 || lat > edge.north + 0.02 || lng < edge.west - 0.02 || lng > edge.east + 0.02) {
      continue;
    }
    try {
      const ls = lineString(edge.coords);
      const dM = pointToLineDistance([lng, lat], ls, { units: 'meters' });
      if (dM < bestD) {
        bestD = dM;
        best = edge.color;
      }
    } catch {
      /* skip malformed */
    }
  }
  return bestD <= MATCH_MAX_METERS ? best : null;
}

/** Route ribbon uses the official MapQuest traffic palette (not the brighter display greens). */
function canonicalRibbonTrafficColor(color: string): string {
  const c = color.toLowerCase();
  const keys = ['green', 'yellow', 'red', 'black', 'unknown'] as const;
  for (const key of keys) {
    const official = MQ_TRAFFIC_FLOW_COLORS[key]!.toLowerCase();
    const display = MQ_TRAFFIC_FLOW_DISPLAY_COLORS[key]!.toLowerCase();
    if (c === official || c === display) return MQ_TRAFFIC_FLOW_COLORS[key]!;
  }
  return color;
}

function mergeColoredRuns(
  points: LatLng[],
  colors: (string | null)[],
): TrafficRouteSegment[] {
  const fallback = MQ_TRAFFIC_FLOW_COLORS.green!;
  const segments: TrafficRouteSegment[] = [];
  let runColor = fallback;
  let runCoords: LatLng[] = [];

  const pushRun = () => {
    if (runCoords.length < 2) return;
    segments.push({
      coords: [...runCoords],
      color: runColor,
      weight: 6,
      opacity: 0.95,
    });
  };

  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const c = colors[i] ?? null;
    const resolved = c != null ? canonicalRibbonTrafficColor(c) : null;
    const nextColor = resolved ?? (runCoords.length > 0 ? runColor : fallback);

    if (runCoords.length === 0) {
      runColor = nextColor;
      runCoords.push(p);
      continue;
    }

    if (nextColor !== runColor) {
      runCoords.push(p);
      pushRun();
      runColor = nextColor;
      runCoords = [p];
    } else {
      runCoords.push(p);
    }
  }
  pushRun();
  return segments;
}

/** Map maneuver/leg traffic tiers → official MapQuest ribbon colors (mobile-style, no flow overlay). */
function toOfficialRibbonColor(color: string): string {
  const c = color.toLowerCase();
  if (c === '#22c55e' || c === '#84cc16') return MQ_TRAFFIC_FLOW_COLORS.green!;
  if (c === '#eab308') return MQ_TRAFFIC_FLOW_COLORS.yellow!;
  if (c === '#f97316' || c === '#ef4444') return MQ_TRAFFIC_FLOW_COLORS.red!;
  if (c === '#2563eb') return MQ_TRAFFIC_FLOW_COLORS.unknown!;
  return canonicalRibbonTrafficColor(color);
}

/**
 * Traffic-colored route segments from the **directions** response (same request as the path).
 * This matches mobile: no second Traffic Flow tile fetch.
 */
export function buildOfficialTrafficSegmentsFromDirectionsResult(input: {
  shapePoints?: { lat: number; lng: number }[];
  maneuverIndexes?: number[];
  legIndexes?: number[];
  legs?: RouteLeg[];
  timeSeconds?: number;
  realTimeSeconds?: number;
}): TrafficRouteSegment[] {
  if (!input.shapePoints || input.shapePoints.length < 2) return [];

  const flat: number[] = [];
  for (const p of input.shapePoints) flat.push(p.lat, p.lng);

  const segments = buildTrafficRouteSegments({
    shape: {
      shapePoints: flat,
      maneuverIndexes: input.maneuverIndexes,
      legIndexes: input.legIndexes,
    },
    legs: input.legs,
    time: input.timeSeconds,
    realTime: input.realTimeSeconds,
  });
  if (segments.length === 0) {
    return [
      {
        coords: input.shapePoints,
        color: MQ_TRAFFIC_FLOW_COLORS.green!,
        weight: 6,
        opacity: 0.95,
      },
    ];
  }

  return segments.map((s) => ({
    ...s,
    color: toOfficialRibbonColor(s.color),
    weight: s.weight ?? 6,
    opacity: s.opacity ?? 0.95,
  }));
}

/** Raw `route` object from MapQuest directions JSON (map fetch, etc.). */
export function buildOfficialTrafficSegmentsFromMapQuestRoute(route: {
  shape?: { shapePoints?: number[]; maneuverIndexes?: number[]; legIndexes?: number[] };
  legs?: RouteLeg[];
  time?: number;
  realTime?: number;
}): TrafficRouteSegment[] {
  const flat = route.shape?.shapePoints;
  if (!Array.isArray(flat) || flat.length < 4) return [];
  const shapePoints: LatLng[] = [];
  for (let i = 0; i < flat.length - 1; i += 2) {
    const lat = Number(flat[i]);
    const lng = Number(flat[i + 1]);
    if (Number.isFinite(lat) && Number.isFinite(lng)) shapePoints.push({ lat, lng });
  }
  return buildOfficialTrafficSegmentsFromDirectionsResult({
    shapePoints,
    maneuverIndexes: route.shape?.maneuverIndexes,
    legIndexes: route.shape?.legIndexes,
    legs: route.legs,
    timeSeconds: Number.isFinite(Number(route.time)) ? Number(route.time) : undefined,
    realTimeSeconds: Number.isFinite(Number(route.realTime)) ? Number(route.realTime) : undefined,
  });
}

/** Road-network flow polylines for a map viewport (Live Traffic area overlay, etc.). */
export async function fetchMapQuestFlowPolylinesForBounds(
  bounds: { north: number; south: number; east: number; west: number },
  opts?: { signal?: AbortSignal; maxLines?: number },
): Promise<Array<{ coords: { lat: number; lng: number }[]; color: string }>> {
  const tiles = planFlowTilesForBounds(bounds);
  if (tiles.length === 0) return [];
  const tileResults = await mapPool(tiles, MAX_CONCURRENT_FLOW, (tile) =>
    fetchFlowTile(tile, opts?.signal),
  );
  const max = opts?.maxLines ?? 1500;
  const allEdges = tileResults.flat();
  return flowLinesFromEdges(allEdges, max);
}

/**
 * Fallback only: color route from Traffic v2 Flow tiles (slower; directions-based is preferred).
 */
export async function buildRouteTrafficRibbonFromMapQuestFlow(
  shapePoints: LatLng[],
  opts?: { signal?: AbortSignal },
): Promise<TrafficRouteSegment[]> {
  if (shapePoints.length < 2) return [];

  const ribbonShape = decimateRouteShape(shapePoints);
  const bounds = bboxOfPoints(ribbonShape);
  const tiles = planFlowTilesForBounds(bounds);
  if (tiles.length === 0) return [];

  const tileResults = await mapPool(tiles, ROUTE_FLOW_CONCURRENT, (tile) =>
    fetchFlowTile(tile, opts?.signal),
  );
  const allEdges = capEdgesForRouteRibbon(tileResults.flat());
  if (allEdges.length === 0) return [];

  const edgeIndex = edgeSpatialIndex(allEdges);
  const colors: (string | null)[] = [];
  for (const p of ribbonShape) {
    const nearby = edgesNearPoint(p.lat, p.lng, edgeIndex);
    colors.push(colorForRoutePoint(p.lng, p.lat, nearby.length > 0 ? nearby : allEdges));
  }

  const merged = mergeColoredRuns(ribbonShape, colors);
  return merged.length > 0 ? merged : [];
}