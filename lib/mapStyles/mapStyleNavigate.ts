import { GRAPHITE_STYLE_ID } from '@/lib/mapStyles/graphiteBuildings';

export { GRAPHITE_STYLE_ID };

/** Keep in sync with `light3dBuildings` — not imported to avoid a cycle with route navigate. */
const DYNAMIC_3D_STYLE_ID = 'dynamic-3d';

export const MAP_STYLE_NAVIGATE_ENABLED_IDS = new Set<string>([
  DYNAMIC_3D_STYLE_ID,
  GRAPHITE_STYLE_ID,
]);

export type MapStyleNavigatePreset = {
  from: string;
  to: string;
  /** Short label for tooltips / docs */
  label: string;
};

const VEGAS_I15_STRIP: MapStyleNavigatePreset = {
  /** Anchors on I-15 northbound beside the Strip (Tropicana → Sahara). */
  from: '36.0992,-115.1634',
  to: '36.1418,-115.1546',
  label: 'I-15 — freeway beside the Las Vegas Strip',
};

export const MAP_STYLE_NAVIGATE_PRESETS: Record<string, MapStyleNavigatePreset> = {
  [DYNAMIC_3D_STYLE_ID]: VEGAS_I15_STRIP,
  [GRAPHITE_STYLE_ID]: VEGAS_I15_STRIP,
};

export function isMapStyleNavigateEnabled(styleId: string): boolean {
  return MAP_STYLE_NAVIGATE_ENABLED_IDS.has(styleId);
}

export function getMapStyleNavigatePreset(styleId: string): MapStyleNavigatePreset {
  return (
    MAP_STYLE_NAVIGATE_PRESETS[styleId] ?? MAP_STYLE_NAVIGATE_PRESETS[DYNAMIC_3D_STYLE_ID]
  );
}