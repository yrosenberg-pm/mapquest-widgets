import type { LayerSpecification, Map } from 'maplibre-gl';

/** Hide street labels at and above this pitch so they do not sit on 3D extrusions. */
export const PITCH_HIDE_ROAD_LABELS_DEG = 20;

const hiddenRoadLabelsByMap = new WeakMap<Map, Set<string>>();

function isStreetNameLabelLayer(layer: LayerSpecification): boolean {
  if (layer.type !== 'symbol') return false;
  const id = layer.id;

  if (/^place-label-/.test(id)) return false;
  if (/^poi-label-/.test(id)) return false;
  if (/^water-/.test(id)) return false;
  if (/^admin-border-label/.test(id)) return false;

  const sourceLayer = 'source-layer' in layer ? layer['source-layer'] : undefined;
  if (sourceLayer === 'roads' || sourceLayer === 'road_labels') return true;

  if (/^label-road/.test(id)) return true;
  if (/^oneway-labels/.test(id)) return true;
  if (/^shield-/.test(id)) return true;
  if (id === 'label-ferry') return true;

  return false;
}

function forEachStreetNameLabelLayer(map: Map, fn: (layerId: string) => void): void {
  const layers = map.getStyle()?.layers;
  if (!layers?.length) return;
  for (const layer of layers) {
    if (!isStreetNameLabelLayer(layer)) continue;
    fn(layer.id);
  }
}

export function resetPitchedRoadLabelState(map: Map): void {
  hiddenRoadLabelsByMap.delete(map);
}

/** Show or hide road/street symbol layers based on current camera pitch. */
export function syncRoadLabelsForPitch(map: Map, pitchDeg = map.getPitch()): void {
  if (!map.getStyle()) return;

  const pitched = pitchDeg >= PITCH_HIDE_ROAD_LABELS_DEG;
  const hidden = hiddenRoadLabelsByMap.get(map);

  if (!pitched) {
    if (!hidden?.size) return;
    for (const id of hidden) {
      if (!map.getLayer(id)) continue;
      try {
        map.setLayoutProperty(id, 'visibility', 'visible');
      } catch {
        /* style mid-swap */
      }
    }
    hiddenRoadLabelsByMap.delete(map);
    return;
  }

  const tracking = hidden ?? new Set<string>();
  forEachStreetNameLabelLayer(map, (id) => {
    try {
      if (map.getLayoutProperty(id, 'visibility') === 'none') return;
      tracking.add(id);
      map.setLayoutProperty(id, 'visibility', 'none');
    } catch {
      /* layer mid-update */
    }
  });
  if (tracking.size) hiddenRoadLabelsByMap.set(map, tracking);
}

export function attachPitchedRoadLabelSync(map: Map): () => void {
  const sync = () => syncRoadLabelsForPitch(map);

  const onStyleLoad = () => {
    resetPitchedRoadLabelState(map);
    window.requestAnimationFrame(sync);
  };

  map.on('pitch', sync);
  map.on('pitchend', sync);
  map.on('moveend', sync);
  map.on('style.load', onStyleLoad);
  sync();

  return () => {
    map.off('pitch', sync);
    map.off('pitchend', sync);
    map.off('moveend', sync);
    map.off('style.load', onStyleLoad);
    resetPitchedRoadLabelState(map);
  };
}