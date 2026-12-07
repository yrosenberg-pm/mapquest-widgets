import type { Map } from 'maplibre-gl';
import type { MapStyleConfigEntry } from '@/lib/mapStyles/config';
import { applyMapStyleBuildingPass } from '@/lib/mapStyles/buildingExtrusion';

export function runMapStyleRuntimePass(
  map: Map,
  entry: MapStyleConfigEntry,
  poiLabelsVisible: boolean,
): void {
  try {
    applyMapStyleBuildingPass(map, entry, poiLabelsVisible);
  } catch {
    /* style mid-swap */
  }
}

/** One extra pass after tiles/sources settle (Outdoors terrain, Light 3D layers). */
export function onceIdleRuntimeRetry(
  map: Map,
  entry: MapStyleConfigEntry,
  poiLabelsVisible: boolean,
): () => void {
  let cancelled = false;

  const onIdle = () => {
    if (cancelled) return;
    runMapStyleRuntimePass(map, entry, poiLabelsVisible);
    try {
      map.resize();
    } catch {
      /* ignore */
    }
  };

  map.once('idle', onIdle);

  return () => {
    cancelled = true;
  };
}