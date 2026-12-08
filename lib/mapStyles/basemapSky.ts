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

/** Cool distance haze — pale horizon, not a dark vignette. Matches a pitched dark city view. */
const DARK_BASEMAP_SKY = {
  'sky-color': '#1A2838',
  'horizon-color': '#C3D0DC',
  'fog-color': '#9AADBF',
  'sky-horizon-blend': 0.32,
  'horizon-fog-blend': 0.42,
  'fog-ground-blend': 0.22,
  'atmosphere-blend': 0.6,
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