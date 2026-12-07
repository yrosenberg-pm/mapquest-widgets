import type { LayerSpecification, Map } from 'maplibre-gl';

type LayerCategory = 'land' | 'park' | 'water' | 'road' | 'road-major';

export type BasemapPaintSnapshot = {
  layerId: string;
  layerType: string;
  category: LayerCategory | 'background';
  paint: Record<string, unknown>;
};

const snapshotsByMap = new WeakMap<Map, BasemapPaintSnapshot[]>();

function isColorString(v: unknown): v is string {
  return typeof v === 'string' && (/^#[0-9a-f]{3,8}$/i.test(v) || /^rgba?\(/i.test(v));
}

function categorizeLayer(layer: LayerSpecification): BasemapPaintSnapshot['category'] | null {
  if (layer.type === 'background') return 'background';
  if (layer.type === 'symbol' || layer.type === 'fill-extrusion') return null;

  const id = layer.id;
  const sl = 'source-layer' in layer ? layer['source-layer'] : '';

  if (layer.type === 'fill' || layer.type === 'line') {
    if (sl === 'water' || id.startsWith('water-')) return 'water';
    if (/landuse-park|landuse-golf|landuse-pitch|landuse-national|landuse-stadium/i.test(id)) {
      return 'park';
    }
    if (sl === 'landuse' || sl === 'earth' || id.startsWith('landuse') || id === 'land') {
      return 'land';
    }
    if (sl === 'roads' || id.startsWith('road-') || id.startsWith('tunnel-')) {
      if (/motorway|primary/.test(id) && !/ramp|case/.test(id)) return 'road-major';
      if (/road-case-motorway|road-case-primary|road-motorway|road-primary/.test(id)) {
        return 'road-major';
      }
      return 'road';
    }
  }
  return null;
}

function paintKeysForLayer(type: string): string[] {
  if (type === 'background') return ['background-color'];
  if (type === 'fill') return ['fill-color', 'fill-outline-color'];
  if (type === 'line') return ['line-color'];
  return [];
}

function mapColorLiterals(value: unknown, mapColor: (c: string) => string): unknown {
  if (isColorString(value)) return mapColor(value);
  if (!Array.isArray(value)) return value;
  return value.map((item) => mapColorLiterals(item, mapColor));
}

export function hasLight3dBasemapSnapshot(map: Map): boolean {
  return snapshotsByMap.has(map);
}

export function invalidateLight3dBasemapSnapshot(map: Map): void {
  snapshotsByMap.delete(map);
}

export function captureLight3dBasemapPaints(map: Map): void {
  const style = map.getStyle();
  if (!style?.layers) return;

  const snaps: BasemapPaintSnapshot[] = [];
  for (const layer of style.layers) {
    const category = categorizeLayer(layer);
    if (!category) continue;
    const keys = paintKeysForLayer(layer.type);
    const paint: Record<string, unknown> = {};
    for (const key of keys) {
      try {
        const v = map.getPaintProperty(layer.id, key as 'fill-color');
        if (v !== undefined) paint[key] = v;
      } catch {
        /* layer mid-update */
      }
    }
    if (Object.keys(paint).length) {
      snaps.push({ layerId: layer.id, layerType: layer.type, category, paint });
    }
  }
  snapshotsByMap.set(map, snaps);
}

export function restoreLight3dBasemapPaints(map: Map): void {
  const snaps = snapshotsByMap.get(map);
  if (!snaps) return;
  for (const snap of snaps) {
    if (!map.getLayer(snap.layerId)) continue;
    for (const [key, value] of Object.entries(snap.paint)) {
      try {
        map.setPaintProperty(snap.layerId, key as 'fill-color', value as string);
      } catch {
        /* ignore */
      }
    }
  }
}

export type GroundStyleAtHour = {
  landToward: string;
  landMix: number;
  waterToward: string;
  waterMix: number;
  night: boolean;
  nightLand: string;
  nightPark: string;
  nightWater: string;
  nightRoad: string;
  nightRoadMajor: string;
};

export function groundStyleForHour(hour: number): GroundStyleAtHour {
  const h = ((hour % 24) + 24) % 24;
  const dawn = { landMix: 0.35, land: '#F3D9C4', water: '#E7B9A8' };
  const day = { landMix: 0, land: '#F3D9C4', water: '#E7B9A8' };
  const dusk = { landMix: 0.4, land: '#D9A88E', water: '#8F7FA6' };
  const night = {
    landMix: 1,
    land: '#1C2230',
    water: '#0F1828',
    park: '#1E2A26',
    road: '#3A4256',
    roadMajor: '#6B5A3A',
  };

  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const smooth = (t: number) => {
    const x = Math.max(0, Math.min(1, t));
    return x * x * (3 - 2 * x);
  };

  let landMix = 0;
  let waterMix = 0;
  let landToward = day.land;
  let waterToward = day.water;
  let isNight = false;

  if (h >= 6.5 && h < 12) {
    const t = smooth((h - 6.5) / (12 - 6.5));
    landMix = lerp(dawn.landMix, 0, t);
    waterMix = lerp(0.85, 0, t);
    landToward = dawn.land;
    waterToward = dawn.water;
  } else if (h >= 12 && h < 18.5) {
    const t = smooth((h - 12) / (18.5 - 12));
    landMix = lerp(0, dusk.landMix, t);
    waterMix = lerp(0, 0.9, t);
    landToward = dusk.land;
    waterToward = dusk.water;
  } else if (h >= 18.5 && h < 22) {
    const t = smooth((h - 18.5) / (22 - 18.5));
    landMix = lerp(dusk.landMix, 1, t);
    waterMix = lerp(0.9, 1, t);
    landToward = dusk.land;
    waterToward = dusk.water;
    if (t > 0.65) isNight = true;
  } else {
    isNight = true;
    landMix = 1;
    waterMix = 1;
  }

  return {
    landToward,
    landMix,
    waterToward,
    waterMix,
    night: isNight,
    nightLand: night.land,
    nightPark: night.park,
    nightWater: night.water,
    nightRoad: night.road,
    nightRoadMajor: night.roadMajor,
  };
}

function parseRgb(hex: string): [number, number, number] {
  const m = hex.match(/^#([0-9a-f]{6})$/i);
  if (!m) return [200, 200, 200];
  const n = Number.parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixHex(a: string, b: string, t: number): string {
  const [ar, ag, ab] = parseRgb(a.startsWith('#') ? a : '#cccccc');
  const [br, bg, bb] = parseRgb(b.startsWith('#') ? b : '#cccccc');
  const r = Math.round(ar + (br - ar) * t);
  const g = Math.round(ag + (bg - ag) * t);
  const bl = Math.round(ab + (bb - ab) * t);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${bl.toString(16).padStart(2, '0')}`;
}

function firstColorLiteral(expr: unknown): string | null {
  if (isColorString(expr)) return expr;
  if (!Array.isArray(expr)) return null;
  for (const item of expr) {
    const found = firstColorLiteral(item);
    if (found) return found;
  }
  return null;
}

function applyGroundTarget(
  original: unknown,
  targetHex: string,
  mix: number,
  absolute: boolean,
): unknown {
  if (mix <= 0.001 && !absolute) return original;
  const mapper = (c: string) => {
    const base = firstColorLiteral(original) ?? c;
    if (absolute || mix >= 0.999) return targetHex;
    return mixHex(base, targetHex, mix);
  };
  return mapColorLiterals(original, mapper);
}

export function applyLight3dGroundForHour(map: Map, hour: number): void {
  let snaps = snapshotsByMap.get(map);
  if (!snaps?.length) {
    captureLight3dBasemapPaints(map);
    snaps = snapshotsByMap.get(map);
  }
  if (!snaps?.length) return;

  const style = groundStyleForHour(hour);
  const nearDay = hour >= 11.5 && hour <= 12.5;

  if (nearDay && !style.night) {
    restoreLight3dBasemapPaints(map);
    return;
  }

  for (const snap of snaps) {
    if (!map.getLayer(snap.layerId)) continue;

    let target = style.landToward;
    let mix = style.landMix;
    let absolute = false;

    if (style.night) {
      absolute = true;
      if (snap.category === 'water') target = style.nightWater;
      else if (snap.category === 'park') target = style.nightPark;
      else if (snap.category === 'road-major') target = style.nightRoadMajor;
      else if (snap.category === 'road') target = style.nightRoad;
      else target = style.nightLand;
      mix = 1;
    } else if (snap.category === 'water') {
      target = style.waterToward;
      mix = style.waterMix;
    } else if (snap.category === 'park' || snap.category === 'land' || snap.category === 'background') {
      target = style.landToward;
      mix = style.landMix;
    } else if (snap.category === 'road' || snap.category === 'road-major') {
      if (hour >= 18) {
        target = style.landToward;
        mix = style.landMix * 0.5;
      } else continue;
    } else continue;

    for (const [key, original] of Object.entries(snap.paint)) {
      try {
        const next = applyGroundTarget(original, target, mix, absolute);
        map.setPaintProperty(snap.layerId, key as 'fill-color', next as string);
      } catch {
        /* ignore */
      }
    }
  }
}