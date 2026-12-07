import type { GeoJSONSource, Map as MaplibreMap } from 'maplibre-gl';

export const MQ_MAP_PIN_SOURCE_ID = 'mq-map-pins';
export const MQ_MAP_PIN_LAYER_ID = 'mq-map-pins-symbol';

/** Matches `waypointIconDataUri` SVG width/height (36px). */
export const MAP_ANCHORED_WAYPOINT_ICON_PX = 36;

export type MapAnchoredMarkerInput = {
  key: string;
  lat: number;
  lng: number;
  iconUrl: string;
  iconOpacity?: number;
  sortKey?: number;
  /** Display scale relative to the rasterized icon (1 = native SVG size). */
  iconScale?: number;
};

const imageLoadCache = new Map<string, Promise<string>>();

function hashIconUrl(url: string): string {
  let h = 0;
  for (let i = 0; i < url.length; i += 1) {
    h = (Math.imul(31, h) + url.charCodeAt(i)) | 0;
  }
  return `mq-pin-${Math.abs(h).toString(36)}`;
}

function ensurePinImage(map: MaplibreMap, iconUrl: string): Promise<string> {
  const imageId = hashIconUrl(iconUrl);
  if (map.hasImage(imageId)) return Promise.resolve(imageId);

  const cached = imageLoadCache.get(imageId);
  if (cached) return cached;

  const load = new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        if (!map.hasImage(imageId)) {
          map.addImage(imageId, img, { pixelRatio: 2 });
        }
        resolve(imageId);
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error('Failed to load marker icon'));
    img.src = iconUrl;
  });

  imageLoadCache.set(imageId, load);
  return load;
}

function ensurePinLayer(map: MaplibreMap) {
  if (!map.getSource(MQ_MAP_PIN_SOURCE_ID)) {
    map.addSource(MQ_MAP_PIN_SOURCE_ID, {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });
  }
  if (!map.getLayer(MQ_MAP_PIN_LAYER_ID)) {
    map.addLayer({
      id: MQ_MAP_PIN_LAYER_ID,
      type: 'symbol',
      source: MQ_MAP_PIN_SOURCE_ID,
      layout: {
        'icon-image': ['get', 'icon'],
        'icon-size': ['coalesce', ['get', 'iconScale'], 1],
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        'icon-anchor': 'center',
        'symbol-sort-key': ['get', 'sortKey'],
      },
      paint: {
        'icon-opacity': ['get', 'opacity'],
      },
    });
  }
}

/** Pins as symbol layers — stay glued to the map at every zoom (unlike HTML markers under CSS scale). */
export async function syncMapAnchoredMarkers(
  map: MaplibreMap,
  markers: MapAnchoredMarkerInput[],
): Promise<void> {
  ensurePinLayer(map);
  try {
    map.setLayoutProperty(MQ_MAP_PIN_LAYER_ID, 'icon-size', ['coalesce', ['get', 'iconScale'], 1]);
  } catch {
    /* layer may not exist yet */
  }

  const features: GeoJSON.Feature[] = [];
  for (const m of markers) {
    const icon = await ensurePinImage(map, m.iconUrl);
    features.push({
      type: 'Feature',
      id: m.key,
      geometry: { type: 'Point', coordinates: [m.lng, m.lat] },
      properties: {
        mqKey: m.key,
        icon,
        opacity: typeof m.iconOpacity === 'number' ? m.iconOpacity : 1,
        sortKey: typeof m.sortKey === 'number' ? m.sortKey : 500,
        iconScale: typeof m.iconScale === 'number' && m.iconScale > 0 ? m.iconScale : 1,
      },
    });
  }

  const source = map.getSource(MQ_MAP_PIN_SOURCE_ID) as GeoJSONSource | undefined;
  source?.setData({ type: 'FeatureCollection', features });

  try {
    if (map.getLayer(MQ_MAP_PIN_LAYER_ID)) {
      map.moveLayer(MQ_MAP_PIN_LAYER_ID);
    }
  } catch {
    /* layer order best-effort */
  }
}

export function clearMapAnchoredMarkers(map: MaplibreMap) {
  try {
    if (map.getLayer(MQ_MAP_PIN_LAYER_ID)) map.removeLayer(MQ_MAP_PIN_LAYER_ID);
  } catch {
    /* ignore */
  }
  try {
    if (map.getSource(MQ_MAP_PIN_SOURCE_ID)) map.removeSource(MQ_MAP_PIN_SOURCE_ID);
  } catch {
    /* ignore */
  }
}