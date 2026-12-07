import type { Map as MaplibreMap } from 'maplibre-gl';

/** WebGL canvas attributes — antialiasing cannot be changed after the map is created. */
export const MAP_WIDGET_CANVAS_CONTEXT = {
  antialias: true,
} as const;

/**
 * MapLibre v6 uses `canvasContextAttributes`; v4 used top-level `antialias`.
 * Pass both so Map Styles widget maps request MSAA at creation.
 */
export const MAP_WIDGET_MAP_ANTIALIAS = {
  antialias: true,
  canvasContextAttributes: MAP_WIDGET_CANVAS_CONTEXT,
} as const;

export function logMapAntialiasDev(map: MaplibreMap): void {
  if (process.env.NODE_ENV === 'production') return;
  try {
    const gl = map.painter?.context?.gl;
    if (!gl) return;
    // eslint-disable-next-line no-console -- dev verification per Light 3D spec
    console.log('antialias:', gl.getContextAttributes()?.antialias);
  } catch {
    /* map not fully initialized */
  }
}