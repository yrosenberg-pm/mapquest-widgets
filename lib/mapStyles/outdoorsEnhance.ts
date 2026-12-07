import type { ExpressionSpecification, LayerSpecification, Map } from 'maplibre-gl';
import { hereDemRasterDemTileTemplate, HERE_DEM_TILE_MAX_ZOOM } from '@/lib/hereMapTiles';

export const OUTDOORS_STYLE_ID = 'outdoors';

const TERRAIN_SOURCE_ID = 'outdoors-terrain-dem';
const TERRAIN_HILLSHADE_LAYER_ID = 'outdoors-terrain-hillshade';
const TERRAIN_EXAGGERATION = 1.4;

/** Hide vector polygon hillshade when GPU terrain is active (avoids flat double-shading). */
const VECTOR_HILLSHADE_HIDDEN: ExpressionSpecification = [
  'interpolate',
  ['linear'],
  ['zoom'],
  0,
  0,
  24,
  0,
];

const HILLSHADE_SHADOW_OPACITY: ExpressionSpecification = [
  'interpolate',
  ['linear'],
  ['zoom'],
  5,
  0.14,
  9,
  0.24,
  11,
  0.21,
  13,
  0.17,
  16,
  0.09,
  18,
  0.04,
];

const HILLSHADE_HIGHLIGHT_OPACITY: ExpressionSpecification = [
  'interpolate',
  ['linear'],
  ['zoom'],
  5,
  0.3,
  10,
  0.44,
  13,
  0.34,
  16,
  0.2,
  18,
  0.1,
];

const CONTOUR_MAJOR_OPACITY: ExpressionSpecification = [
  'interpolate',
  ['linear'],
  ['zoom'],
  10,
  0,
  10.8,
  0.42,
  14,
  0.58,
  18,
  0.65,
];

const CONTOUR_MINOR_OPACITY: ExpressionSpecification = [
  'interpolate',
  ['linear'],
  ['zoom'],
  13,
  0,
  13.4,
  0.38,
  16,
  0.52,
  18,
  0.58,
];

function isDev() {
  return process.env.NODE_ENV === 'development';
}

function findFirstRoadLayerId(map: Map): string | undefined {
  const layers = map.getStyle()?.layers ?? [];
  for (const layer of layers) {
    if (layer.id === TERRAIN_HILLSHADE_LAYER_ID) continue;
    const sourceLayer = 'source-layer' in layer ? layer['source-layer'] : undefined;
    const source = 'source' in layer ? layer.source : undefined;
    if (source === 'omv' && sourceLayer === 'roads') {
      return layer.id;
    }
  }
  return undefined;
}

function removeOutdoorsTerrain(map: Map) {
  try {
    if (map.getLayer(TERRAIN_HILLSHADE_LAYER_ID)) map.removeLayer(TERRAIN_HILLSHADE_LAYER_ID);
  } catch {
    /* ignore */
  }
  try {
    if (map.getSource(TERRAIN_SOURCE_ID)) map.removeSource(TERRAIN_SOURCE_ID);
  } catch {
    /* ignore */
  }
  try {
    map.setTerrain(null);
  } catch {
    /* ignore */
  }
}

function applyOutdoorsTerrain(map: Map): boolean {
  const demTiles = hereDemRasterDemTileTemplate();
  if (!demTiles.startsWith('http') && typeof window === 'undefined') {
    return false;
  }

  removeOutdoorsTerrain(map);

  try {
    map.addSource(TERRAIN_SOURCE_ID, {
      type: 'raster-dem',
      tiles: [demTiles],
      tileSize: 256,
      maxzoom: HERE_DEM_TILE_MAX_ZOOM,
      minzoom: 0,
    });
  } catch (e) {
    if (isDev()) console.warn('[Outdoors] DEM source failed', e);
    return false;
  }

  const beforeId = findFirstRoadLayerId(map);
  const hillshadeLayer: LayerSpecification = {
    id: TERRAIN_HILLSHADE_LAYER_ID,
    type: 'hillshade',
    source: TERRAIN_SOURCE_ID,
    layout: { visibility: 'visible' },
    paint: {
      'hillshade-illumination-direction': 315,
      'hillshade-exaggeration': 0.4,
      'hillshade-shadow-color': '#473f38',
      'hillshade-highlight-color': '#fffef8',
      'hillshade-accent-color': '#5c5248',
    },
  };

  try {
    map.addLayer(hillshadeLayer, beforeId);
    map.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration: TERRAIN_EXAGGERATION });
  } catch (e) {
    if (isDev()) console.warn('[Outdoors] terrain/hillshade failed', e);
    removeOutdoorsTerrain(map);
    return false;
  }

  return true;
}

/**
 * Outdoors: vector cartography + HERE DEM 3D terrain (when server has HERE_API_KEY).
 */
export function applyOutdoorsEnhancements(map: Map): boolean {
  if (!map.getSource('omv')) return false;

  const terrainOn = applyOutdoorsTerrain(map);

  try {
    map.setSky({
      'sky-color': '#6BA3C7',
      'horizon-color': '#E6DFD0',
      'fog-color': '#E8E2D6',
      'sky-horizon-blend': 0.45,
      'horizon-fog-blend': 0.55,
      'fog-ground-blend': 0.65,
      'atmosphere-blend': 0.12,
    });
  } catch {
    /* ignore */
  }

  try {
    map.setLight({
      anchor: 'map',
      color: '#FFFAF0',
      intensity: 0.42,
      position: [1.2, 205, 48],
    });
  } catch {
    /* ignore */
  }

  try {
    if (map.getLayer('hillshade-shadow')) {
      map.setPaintProperty('hillshade-shadow', 'fill-color', '#3D3830');
      map.setPaintProperty(
        'hillshade-shadow',
        'fill-opacity',
        terrainOn ? VECTOR_HILLSHADE_HIDDEN : HILLSHADE_SHADOW_OPACITY,
      );
    }
    if (map.getLayer('hillshade-highlight')) {
      map.setPaintProperty(
        'hillshade-highlight',
        'fill-opacity',
        terrainOn ? VECTOR_HILLSHADE_HIDDEN : HILLSHADE_HIGHLIGHT_OPACITY,
      );
    }
    if (map.getLayer('contour-major')) {
      map.setPaintProperty('contour-major', 'line-color', '#8A6642');
      map.setPaintProperty('contour-major', 'line-opacity', CONTOUR_MAJOR_OPACITY);
    }
    if (map.getLayer('contour-minor')) {
      map.setPaintProperty('contour-minor', 'line-color', '#B8956E');
      map.setPaintProperty('contour-minor', 'line-opacity', CONTOUR_MINOR_OPACITY);
    }
  } catch {
    /* layer mid-update */
  }

  if (!terrainOn && isDev()) {
    console.warn(
      '[Outdoors] 3D terrain unavailable — set HERE_API_KEY on the server (see /api/here/map-tile).',
    );
  }

  return true;
}

export function isOutdoorsStyleId(styleId: string): boolean {
  return styleId === OUTDOORS_STYLE_ID;
}