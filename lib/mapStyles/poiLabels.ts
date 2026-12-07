import type { Map } from 'maplibre-gl';

const POI_LABEL_LAYER_RE = /^poi-label-/;

export function isPoiLabelLayerId(layerId: string): boolean {
  return POI_LABEL_LAYER_RE.test(layerId);
}

/** Maputnik debug layers — keep off in the product UI. */
const HIDDEN_LABEL_LAYER_IDS = new Set(['test-poi-label-all', 'test-places-label-all']);

function forEachPoiLabelLayer(map: Map, fn: (layerId: string) => void) {
  const layers = map.getStyle()?.layers ?? [];
  for (const layer of layers) {
    if (!isPoiLabelLayerId(layer.id)) continue;
    fn(layer.id);
  }
}

export function setPoiLabelsVisible(map: Map, visible: boolean): void {
  const visibility = visible ? 'visible' : 'none';
  forEachPoiLabelLayer(map, (id) => {
    try {
      map.setLayoutProperty(id, 'visibility', visibility);
    } catch {
      /* style updating */
    }
  });
  for (const id of HIDDEN_LABEL_LAYER_IDS) {
    if (!map.getLayer(id)) continue;
    try {
      map.setLayoutProperty(id, 'visibility', 'none');
    } catch {
      /* ignore */
    }
  }
}

/** Readable labels when the camera is pitched (viewport-aligned text + halos). */
export function enhancePoiLabelLegibility(map: Map, lightBasemap: boolean): void {
  forEachPoiLabelLayer(map, (id) => {
    try {
      if (map.getLayoutProperty(id, 'visibility') === 'none') return;

      map.setLayoutProperty(id, 'text-pitch-alignment', 'viewport');
      map.setLayoutProperty(id, 'text-rotation-alignment', 'viewport');
      map.setLayoutProperty(id, 'text-optional', true);

      map.setPaintProperty(id, 'text-halo-width', 2);
      map.setPaintProperty(id, 'text-halo-color', lightBasemap ? '#F6F3EB' : '#1A1D22');
      map.setPaintProperty(id, 'text-color', lightBasemap ? '#2F383F' : '#E8EAED');
    } catch {
      /* layer mid-update */
    }
  });
}

export function applyMapStylePoiLabels(map: Map, lightBasemap: boolean, visible: boolean): void {
  setPoiLabelsVisible(map, visible);
  if (visible) {
    enhancePoiLabelLegibility(map, lightBasemap);
  }
}