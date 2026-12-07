import type { ExpressionSpecification, LayerSpecification, Map } from 'maplibre-gl';

export const LIGHT_3D_STYLE_ID = 'light-3d';

const LAND_HALO = '#F4F0EA';
const LIGHT_ANCHOR = 'map' as const;

const LIGHT3D_PREFIX = 'light3d-';

const LIGHT3D_LAYER_IDS = [
  `${LIGHT3D_PREFIX}footprint`,
  `${LIGHT3D_PREFIX}shadow`,
  `${LIGHT3D_PREFIX}storefront`,
  `${LIGHT3D_PREFIX}walls`,
  `${LIGHT3D_PREFIX}roof`,
] as const;

const H: ExpressionSpecification = ['coalesce', ['get', 'height'], 6];
const MH: ExpressionSpecification = ['coalesce', ['get', 'min_height'], 0];
const BUILDING_FILTER: ExpressionSpecification = ['==', ['geometry-type'], 'Polygon'];

function rise(value: ExpressionSpecification): ExpressionSpecification {
  return ['interpolate', ['linear'], ['zoom'], 14, 0, 14.6, value];
}

/** Full structural height above min_height. */
const STRUCT_H: ExpressionSpecification = ['-', H, MH];

const STOREFRONT_TOP: ExpressionSpecification = [
  '+',
  MH,
  ['min', 4, ['max', 0, STRUCT_H]],
];

const ROOF_BASE: ExpressionSpecification = ['-', H, 0.5];

const mod11: ExpressionSpecification = ['%', ['to-number', H], 11];
const mod100: ExpressionSpecification = ['%', ['to-number', H], 100];
const mod5: ExpressionSpecification = ['%', ['to-number', H], 5];
const mod7: ExpressionSpecification = ['%', ['to-number', H], 7];

const towerWallColor: ExpressionSpecification = [
  'match',
  mod11,
  0,
  '#93A3B0',
  1,
  '#6F777E',
  2,
  '#96A0A8',
  3,
  '#82909C',
  4,
  '#A9B6C0',
  5,
  '#BDBCB9',
  6,
  '#C8BFAF',
  7,
  '#757A7E',
  8,
  '#93A3B0',
  9,
  '#6F777E',
  '#96A0A8',
];

const stoneColors: ExpressionSpecification = [
  'match',
  mod5,
  0,
  '#C8BFAF',
  1,
  '#BEAD95',
  2,
  '#BDAB96',
  3,
  '#D5D0C5',
  '#E2DED8',
];

const concreteColors: ExpressionSpecification = [
  'match',
  mod5,
  0,
  '#BDBCB9',
  1,
  '#CACAC7',
  2,
  '#B0AFAB',
  3,
  '#C2C1BE',
  '#BDBCB9',
];

const glassColors: ExpressionSpecification = [
  'match',
  mod5,
  0,
  '#93A3B0',
  1,
  '#6F777E',
  2,
  '#96A0A8',
  3,
  '#82909C',
  '#A9B6C0',
];

const mod3: ExpressionSpecification = ['%', ['to-number', H], 3];

const brickColors: ExpressionSpecification = [
  'match',
  mod3,
  0,
  '#9A7563',
  1,
  '#8D6E5F',
  '#9A7563',
];

/** ±3.5% lightness neighbor separation (stable from height hash). */
const lightnessJitter: ExpressionSpecification = [
  '-',
  ['%', ['to-number', ['*', H, 97]], 3],
  1,
];

const darkColors: ExpressionSpecification = [
  'match',
  mod3,
  0,
  '#867769',
  1,
  '#757A7E',
  '#867769',
];

const lowMidWallColor: ExpressionSpecification = [
  'case',
  ['<', mod100, 25],
  stoneColors,
  ['<', mod100, 50],
  concreteColors,
  ['<', mod100, 75],
  ['case', ['>=', H, 15], glassColors, concreteColors],
  ['<', mod100, 90],
  ['case', ['>=', H, 12], brickColors, concreteColors],
  darkColors,
];

const baseWallColor: ExpressionSpecification = [
  'case',
  ['!', ['has', 'height']],
  '#BEBBB6',
  ['>=', H, 80],
  towerWallColor,
  lowMidWallColor,
];

const wallColor: ExpressionSpecification = [
  'case',
  ['==', lightnessJitter, -1],
  [
    'case',
    ['!', ['has', 'height']],
    '#B5B2AD',
    ['>=', H, 80],
    towerWallColor,
    lowMidWallColor,
  ],
  ['==', lightnessJitter, 1],
  [
    'case',
    ['!', ['has', 'height']],
    '#C7C4BF',
    ['>=', H, 80],
    towerWallColor,
    lowMidWallColor,
  ],
  baseWallColor,
];

/** ~28% darker storefront band (paired neutrals). */
const storefrontWallColor: ExpressionSpecification = [
  'case',
  ['!', ['has', 'height']],
  '#8F8C87',
  ['>=', H, 80],
  [
    'match',
    mod11,
    0,
    '#6A7680',
    1,
    '#51565B',
    2,
    '#6D757C',
    3,
    '#5E6974',
    4,
    '#7A8490',
    5,
    '#878683',
    6,
    '#8F8678',
    7,
    '#53575A',
    '#6D757C',
  ],
  [
    'case',
    ['<', mod100, 25],
    [
      'match',
      mod5,
      0,
      '#8F8678',
      1,
      '#857C68',
      2,
      '#867864',
      3,
      '#959088',
      '#9E9A94',
    ],
    ['<', mod100, 50],
    [
      'match',
      mod5,
      0,
      '#878683',
      1,
      '#90908D',
      2,
      '#7C7B78',
      3,
      '#8A8986',
      '#878683',
    ],
    ['<', mod100, 75],
    [
      'case',
      ['>=', H, 15],
      [
        'match',
        mod5,
        0,
        '#6A7680',
        1,
        '#51565B',
        2,
        '#6D757C',
        3,
        '#5E6974',
        '#7A8490',
      ],
      [
        'match',
        mod5,
        0,
        '#878683',
        1,
        '#90908D',
        2,
        '#7C7B78',
        3,
        '#8A8986',
        '#878683',
      ],
    ],
    ['<', mod100, 90],
    [
      'case',
      ['>=', H, 12],
      [
        'match',
        mod3,
        0,
        '#6F5447',
        1,
        '#655045',
        '#6F5447',
      ],
      [
        'match',
        mod5,
        0,
        '#878683',
        1,
        '#90908D',
        2,
        '#7C7B78',
        3,
        '#8A8986',
        '#878683',
      ],
    ],
    [
      'match',
      mod3,
      0,
      '#5F5349',
      1,
      '#53575A',
      '#5F5349',
    ],
  ],
];

const roofColor: ExpressionSpecification = [
  'case',
  ['>=', H, 100],
  ['match', mod7, 0, '#D4D4D3', 1, '#BABAB9', 2, '#D4D4D3', '#BABAB9'],
  ['<', H, 40],
  [
    'case',
    ['<', ['%', ['to-number', H], 25], 1],
    '#9DA693',
    [
      'case',
      ['<', H, 60],
      ['match', mod5, 0, '#8B8B8B', 1, '#BABAB9', 2, '#D4D4D3', 3, '#8B8B8B', '#BABAB9'],
      ['match', mod5, 0, '#D4D4D3', 1, '#BABAB9', 2, '#D4D4D3', '#BABAB9'],
    ],
  ],
  [
    'case',
    ['<', H, 60],
    ['match', mod5, 0, '#8B8B8B', 1, '#BABAB9', 2, '#D4D4D3', 3, '#8B8B8B', '#BABAB9'],
    ['match', mod5, 0, '#D4D4D3', 1, '#BABAB9', 2, '#D4D4D3', '#BABAB9'],
  ],
];

function findInsertBeforeLayerId(map: Map): string | undefined {
  const layers = map.getStyle()?.layers;
  if (!layers?.length) return undefined;

  let seenRoad = false;
  for (const layer of layers) {
    if (layer.id.startsWith(LIGHT3D_PREFIX)) continue;
    const source = 'source' in layer ? layer.source : undefined;
    const sourceLayer = 'source-layer' in layer ? layer['source-layer'] : undefined;
    if (source === 'omv' && sourceLayer === 'roads' && layer.type !== 'symbol') {
      seenRoad = true;
    }
    if (!seenRoad) continue;
    if (
      layer.type === 'symbol' &&
      (/label|place-label|poi-label|oneway-label/i.test(layer.id) ||
        layer.id.startsWith('place-label'))
    ) {
      return layer.id;
    }
  }

  for (const fallback of ['label-road-service', 'label-ferry', 'oneway-labels-sm', 'poi-label']) {
    if (map.getLayer(fallback)) return fallback;
  }
  return undefined;
}

function removeLight3dLayers(map: Map) {
  for (const id of LIGHT3D_LAYER_IDS) {
    try {
      if (map.getLayer(id)) map.removeLayer(id);
    } catch {
      /* ignore */
    }
  }
}

function hideFlatBuildingLayers(map: Map) {
  const layers = map.getStyle()?.layers ?? [];
  for (const layer of layers) {
    if (layer.id.startsWith(LIGHT3D_PREFIX)) continue;
    const layerSource = 'source' in layer ? layer.source : undefined;
    const sourceLayer = 'source-layer' in layer ? layer['source-layer'] : undefined;
    if (layerSource !== 'omv' || sourceLayer !== 'buildings') continue;

    try {
      if (layer.type === 'fill' || layer.type === 'line') {
        const minZ = 'minzoom' in layer && typeof layer.minzoom === 'number' ? layer.minzoom : 0;
        map.setLayerZoomRange(layer.id, minZ, 14.6);
      }
      if (layer.type === 'fill-extrusion') {
        map.setLayoutProperty(layer.id, 'visibility', 'none');
      }
    } catch {
      /* layer mid-update */
    }
  }
}

function configureLight(map: Map) {
  try {
    map.setLight({
      anchor: LIGHT_ANCHOR,
      color: '#FFFAF3',
      intensity: 0.32,
      position: [1.5, 210, 30],
    });
  } catch {
    /* ignore */
  }
}

const ROAD_LABEL_IDS = [
  'label-road-service',
  'label-road-street-tertiary',
  'label-road-street-secondary',
  'label-road-residential',
] as const;

const POI_LABEL_PREFIX = 'poi-label';

function configureLabels(map: Map) {
  const layers = map.getStyle()?.layers ?? [];
  for (const layer of layers) {
    if (layer.type !== 'symbol') continue;
    try {
      if (layer.id === 'label-road-service') {
        map.setLayerZoomRange(layer.id, 17, 24);
      } else if (
        layer.id === 'label-road-street-tertiary' ||
        layer.id === 'label-road-street-secondary' ||
        layer.id === 'label-road-residential'
      ) {
        map.setLayerZoomRange(layer.id, 16, 24);
      }

      const isRoadLabel = layer.id.startsWith('label-road');
      const isPoiLabel = layer.id.startsWith(POI_LABEL_PREFIX);
      if (isRoadLabel || isPoiLabel) {
        map.setPaintProperty(layer.id, 'text-halo-width', 1.5);
        map.setPaintProperty(layer.id, 'text-halo-color', LAND_HALO);
      }
    } catch {
      /* ignore */
    }
  }

  for (const id of ROAD_LABEL_IDS) {
    if (!map.getLayer(id)) continue;
    try {
      if (id === 'label-road-service') map.setLayerZoomRange(id, 17, 24);
      else map.setLayerZoomRange(id, 16, 24);
    } catch {
      /* ignore */
    }
  }
}

function addLight3dLayers(map: Map, beforeId?: string) {
  const extrusionSource = {
    source: 'omv',
    'source-layer': 'buildings',
    minzoom: 14,
    filter: BUILDING_FILTER,
  } as const;

  const footprint: LayerSpecification = {
    id: `${LIGHT3D_PREFIX}footprint`,
    type: 'fill',
    source: 'omv',
    'source-layer': 'buildings',
    minzoom: 14,
    filter: BUILDING_FILTER,
    paint: {
      'fill-color': '#DDDAD4',
      'fill-opacity': 1,
    },
  };

  const shadow: LayerSpecification = {
    id: `${LIGHT3D_PREFIX}shadow`,
    type: 'line',
    source: 'omv',
    'source-layer': 'buildings',
    minzoom: 14,
    filter: BUILDING_FILTER,
    paint: {
      'line-color': 'rgba(45, 42, 38, 0.22)',
      'line-width': ['interpolate', ['linear'], ['zoom'], 14, 0.5, 16, 1.5],
      'line-blur': 2.5,
      'line-translate': [2, 3],
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 14.55, 0.85],
    },
  };

  const storefront: LayerSpecification = {
    id: `${LIGHT3D_PREFIX}storefront`,
    type: 'fill-extrusion',
    ...extrusionSource,
    paint: {
      'fill-extrusion-color': storefrontWallColor,
      'fill-extrusion-base': rise(MH),
      'fill-extrusion-height': rise(STOREFRONT_TOP),
      'fill-extrusion-opacity': 1,
      'fill-extrusion-vertical-gradient': true,
    },
  };

  const walls: LayerSpecification = {
    id: `${LIGHT3D_PREFIX}walls`,
    type: 'fill-extrusion',
    ...extrusionSource,
    paint: {
      'fill-extrusion-color': wallColor,
      'fill-extrusion-base': rise(STOREFRONT_TOP),
      'fill-extrusion-height': rise(ROOF_BASE),
      'fill-extrusion-opacity': 1,
      'fill-extrusion-vertical-gradient': true,
    },
  };

  const roof: LayerSpecification = {
    id: `${LIGHT3D_PREFIX}roof`,
    type: 'fill-extrusion',
    ...extrusionSource,
    paint: {
      'fill-extrusion-color': roofColor,
      'fill-extrusion-base': rise(ROOF_BASE),
      'fill-extrusion-height': rise(H),
      'fill-extrusion-opacity': 1,
      'fill-extrusion-vertical-gradient': false,
    },
  };

  const specs = [footprint, shadow, storefront, walls, roof];
  for (const spec of specs) {
    map.addLayer(spec, beforeId);
  }
}

/**
 * Adds realistic 3D buildings on top of the hosted MapQuest Light style.
 * Safe to call on every `style.load` when Light 3D is active (idempotent).
 */
export function applyLight3dBuildings(map: Map): void {
  if (!map.getSource('omv')) return;

  removeLight3dLayers(map);
  hideFlatBuildingLayers(map);
  const beforeId = findInsertBeforeLayerId(map);
  addLight3dLayers(map, beforeId);
  configureLight(map);
  configureLabels(map);
}

export function isLight3dStyleId(styleId: string): boolean {
  return styleId === LIGHT_3D_STYLE_ID;
}