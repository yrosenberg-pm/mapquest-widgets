import type { ExpressionSpecification, LayerSpecification, Map } from 'maplibre-gl';
import {
  MAP_STYLE_BUILDING_3D_FULL_ZOOM,
  MAP_STYLE_BUILDING_3D_MIN_ZOOM,
} from '@/lib/mapStyles/config';
import { applyDynamic3dBuildingPaints } from '@/lib/mapStyles/dynamic3dBuildingPaints';
import { reapplyLight3dTimeOfDay } from '@/lib/mapStyles/timeOfDay';
import { syncRoadLabelsForPitch } from '@/lib/mapStyles/pitchedRoadLabels';
import light3dBuildingsSpec from '@/public/styles/light-3d-buildings.json';

export const DYNAMIC_3D_STYLE_ID = 'dynamic-3d';
/** @deprecated use DYNAMIC_3D_STYLE_ID */
export const LIGHT_3D_STYLE_ID = DYNAMIC_3D_STYLE_ID;

/** Present only on injected Light 3D stacks — not on Outdoors' in-style `building-3d`. */
export const LIGHT_3D_MARKER_LAYER_ID = 'building-contact-shadow';

const LIGHT3D_JSON_LAYER_IDS = light3dBuildingsSpec.layers.map((layer) => layer.id);

const LEGACY_LIGHT3D_PREFIX = 'light3d-';

const FLAT_BUILDING_LAYER_IDS = ['building-fill', 'building_outline'] as const;

/** Hide hosted flat footprints once extrusions take over (no flat↔3D cliff at z14). */
const FLAT_BUILDING_ZOOM_CEILING = MAP_STYLE_BUILDING_3D_MIN_ZOOM;

/** Fraction of structural height visible at min zoom (city overview massing). */
const DYNAMIC_3D_ZOOM_HEIGHT_FLOOR = 0.48;
const DYNAMIC_3D_EXTRUSION_FULL_ZOOM = Math.max(
  MAP_STYLE_BUILDING_3D_MIN_ZOOM + 2.2,
  MAP_STYLE_BUILDING_3D_FULL_ZOOM - 1,
);

function isOmvBuildingLayer(layer: LayerSpecification): boolean {
  const source = 'source' in layer ? layer.source : undefined;
  const sourceLayer = 'source-layer' in layer ? layer['source-layer'] : undefined;
  return source === 'omv' && sourceLayer === 'buildings';
}

function removeForeign3dBuildingLayers(map: Map) {
  const layers = map.getStyle()?.layers ?? [];
  for (const layer of layers) {
    const id = layer.id;
    if (id.startsWith(LEGACY_LIGHT3D_PREFIX)) {
      try {
        if (map.getLayer(id)) map.removeLayer(id);
      } catch {
        /* ignore */
      }
      continue;
    }
    if (layer.type !== 'fill-extrusion' || !isOmvBuildingLayer(layer)) continue;
    if (LIGHT3D_JSON_LAYER_IDS.includes(id)) continue;
    try {
      if (map.getLayer(id)) map.removeLayer(id);
    } catch {
      /* ignore */
    }
  }
}

function hideFlatBuildingFootprints(map: Map) {
  for (const id of FLAT_BUILDING_LAYER_IDS) {
    if (!map.getLayer(id)) continue;
    try {
      const layer = map.getStyle()?.layers?.find((l) => l.id === id);
      const minZ =
        layer && 'minzoom' in layer && typeof layer.minzoom === 'number' ? layer.minzoom : 0;
      map.setLayerZoomRange(id, minZ, FLAT_BUILDING_ZOOM_CEILING);
    } catch {
      /* ignore */
    }
  }
}

/** Above all road layers, below the first symbol (label) layer. */
function findInsertBeforeLayerId(map: Map): string | undefined {
  const layers = map.getStyle()?.layers;
  if (!layers?.length) return undefined;

  let seenRoad = false;
  for (const layer of layers) {
    if (LIGHT3D_JSON_LAYER_IDS.includes(layer.id) || layer.id.startsWith(LEGACY_LIGHT3D_PREFIX)) {
      continue;
    }
    if (isOmvRoadLayer(layer) && layer.type !== 'symbol') {
      seenRoad = true;
    }
    if (!seenRoad) continue;
    if (layer.type === 'symbol') {
      return layer.id;
    }
  }

  for (const fallback of ['label-road-service', 'label-ferry', 'oneway-labels-sm', 'poi-label']) {
    if (map.getLayer(fallback)) return fallback;
  }
  return undefined;
}

function isOmvRoadLayer(layer: LayerSpecification): boolean {
  const source = 'source' in layer ? layer.source : undefined;
  const sourceLayer = 'source-layer' in layer ? layer['source-layer'] : undefined;
  return source === 'omv' && sourceLayer === 'roads';
}

function removeJsonBuildingLayers(map: Map) {
  for (const id of LIGHT3D_JSON_LAYER_IDS) {
    try {
      if (map.getLayer(id)) map.removeLayer(id);
    } catch {
      /* ignore */
    }
  }
}

function isZoomHeightExpression(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value[0] === 'interpolate' &&
    Array.isArray(value[2]) &&
    value[2][0] === 'zoom'
  );
}

function scaleExtrusionWithZoom(
  map: Map,
  layerId: string,
  property: 'fill-extrusion-height' | 'fill-extrusion-base',
) {
  const raw = map.getPaintProperty(layerId, property);
  if (raw == null || isZoomHeightExpression(raw)) return;

  const full = raw as ExpressionSpecification;

  map.setPaintProperty(layerId, property, [
    'interpolate',
    ['linear'],
    ['zoom'],
    MAP_STYLE_BUILDING_3D_MIN_ZOOM,
    ['*', DYNAMIC_3D_ZOOM_HEIGHT_FLOOR, full],
    DYNAMIC_3D_EXTRUSION_FULL_ZOOM,
    full,
  ] as ExpressionSpecification);
}

function enhanceDynamic3dBuildingZoom(map: Map) {
  for (const id of LIGHT3D_JSON_LAYER_IDS) {
    const layer = map.getStyle()?.layers?.find((l) => l.id === id);
    if (!layer || layer.type !== 'fill-extrusion') {
      if (layer?.type === 'line' && map.getLayer(id)) {
        try {
          map.setLayerZoomRange(id, MAP_STYLE_BUILDING_3D_MIN_ZOOM + 0.5, 24);
        } catch {
          /* ignore */
        }
      }
      continue;
    }
    try {
      map.setLayerZoomRange(id, MAP_STYLE_BUILDING_3D_MIN_ZOOM, 24);
      scaleExtrusionWithZoom(map, id, 'fill-extrusion-height');
      scaleExtrusionWithZoom(map, id, 'fill-extrusion-base');
      map.setPaintProperty(id, 'fill-extrusion-opacity', [
        'interpolate',
        ['linear'],
        ['zoom'],
        MAP_STYLE_BUILDING_3D_MIN_ZOOM,
        0.72,
        DYNAMIC_3D_EXTRUSION_FULL_ZOOM,
        1,
      ]);
    } catch {
      /* style updating */
    }
  }
}

function addJsonBuildingLayers(map: Map, beforeId?: string) {
  for (const layer of light3dBuildingsSpec.layers) {
    try {
      map.addLayer(layer as LayerSpecification, beforeId);
    } catch (e) {
      if (process.env.NODE_ENV === 'development') {
        // eslint-disable-next-line no-console -- dev diagnosis
        console.warn('[Light 3D] failed to add layer', layer.id, e);
      }
    }
  }
}

export function hasLight3dRuntimeStack(map: Map): boolean {
  return Boolean(map.getLayer(LIGHT_3D_MARKER_LAYER_ID));
}


/**
 * Adds 3D buildings on top of the hosted MapQuest Light style using light-3d-buildings.json.
 * Safe to call on every `style.load` when Light 3D is active (idempotent).
 */
export function teardownLight3dBuildings(map: Map): void {
  removeJsonBuildingLayers(map);
  for (const id of FLAT_BUILDING_LAYER_IDS) {
    if (!map.getLayer(id)) continue;
    try {
      const layer = map.getStyle()?.layers?.find((l) => l.id === id);
      const minZ =
        layer && 'minzoom' in layer && typeof layer.minzoom === 'number' ? layer.minzoom : 0;
      map.setLayerZoomRange(id, minZ, 24);
    } catch {
      /* ignore */
    }
  }
}

export function applyLight3dBuildings(map: Map): boolean {
  if (!map.getSource('omv')) return false;

  try {
    removeJsonBuildingLayers(map);
    removeForeign3dBuildingLayers(map);
    hideFlatBuildingFootprints(map);

    const beforeId = findInsertBeforeLayerId(map);
    addJsonBuildingLayers(map, beforeId);
    enhanceDynamic3dBuildingZoom(map);
    const paintBuildings = () => {
      enhanceDynamic3dBuildingZoom(map);
      applyDynamic3dBuildingPaints(map);
    };
    paintBuildings();
    map.once('idle', paintBuildings);
    reapplyLight3dTimeOfDay(map);
    return hasLight3dRuntimeStack(map) && Boolean(map.getLayer('building-3d'));
  } catch (e) {
    if (process.env.NODE_ENV === 'development') {
      // eslint-disable-next-line no-console -- dev diagnosis
      console.warn('[Light 3D] apply failed', e);
    }
    return false;
  }
}

const light3dRetryCleanup = new WeakMap<Map, () => void>();

function stopLight3dRetry(map: Map) {
  light3dRetryCleanup.get(map)?.();
  light3dRetryCleanup.delete(map);
}

/** Keep trying until `omv` is ready (Light ↔ Light 3D does not fire `style.load`). */
export function ensureLight3dBuildings(map: Map): void {
  stopLight3dRetry(map);

  let cancelled = false;
  const detach = () => {
    if (cancelled) return;
    cancelled = true;
    map.off('sourcedata', onSourceData);
    light3dRetryCleanup.delete(map);
  };

  const attempt = () => {
    if (cancelled) return false;
    const ok = applyLight3dBuildings(map);
    if (ok) {
      syncRoadLabelsForPitch(map);
      detach();
    }
    return ok;
  };

  if (attempt()) return;

  const onSourceData = (e: { sourceId?: string; isSourceLoaded?: boolean }) => {
    if (cancelled || e.sourceId !== 'omv') return;
    if (e.isSourceLoaded === false) return;
    attempt();
  };

  map.on('sourcedata', onSourceData);
  map.once('idle', () => attempt());

  light3dRetryCleanup.set(map, () => {
    cancelled = true;
    map.off('sourcedata', onSourceData);
    light3dRetryCleanup.delete(map);
  });
}

export function cancelLight3dRetry(map: Map): void {
  stopLight3dRetry(map);
}

export function isLight3dStyleId(styleId: string): boolean {
  return styleId === DYNAMIC_3D_STYLE_ID;
}