import type { Map } from 'maplibre-gl';

/** Daytime sky for pitched views on light MapQuest basemaps (hosted Light, Light 3D). */
const LIGHT_BASEMAP_SKY = {
  'sky-color': '#C7DCF0',
  'horizon-color': '#E8EFF5',
  'fog-color': '#EEF1F0',
  'sky-horizon-blend': 0.6,
  'horizon-fog-blend': 0.8,
  'fog-ground-blend': 0.55,
  'atmosphere-blend': 0.15,
} as const;

const DARK_BASEMAP_SKY = {
  'sky-color': '#1a2433',
  'horizon-color': '#2d3544',
  'fog-color': '#252b38',
  'sky-horizon-blend': 0.5,
  'horizon-fog-blend': 0.6,
  'fog-ground-blend': 0.5,
  'atmosphere-blend': 0.2,
} as const;

export function applyLightBasemapSky(map: Map): void {
  try {
    map.setSky(LIGHT_BASEMAP_SKY);
  } catch {
    /* ignore */
  }
}

export function applyDarkBasemapSky(map: Map): void {
  try {
    map.setSky(DARK_BASEMAP_SKY);
  } catch {
    /* ignore */
  }
}