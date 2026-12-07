import type { ExpressionSpecification, Map } from 'maplibre-gl';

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

/** Spread variety when many footprints share the same height. */
const hash11: ExpressionSpecification = [
  '%',
  ['+', ['*', ['to-number', H], 73], ['*', ['to-number', MH], 19]],
  11,
];
const hash100: ExpressionSpecification = [
  '%',
  ['+', ['*', ['to-number', H], 17], ['*', ['to-number', MH], 41]],
  100,
];
const hash5: ExpressionSpecification = [
  '%',
  ['+', ['*', ['to-number', H], 29], ['*', ['to-number', MH], 7]],
  5,
];
const hash7: ExpressionSpecification = [
  '%',
  ['+', ['*', ['to-number', H], 11], ['*', ['to-number', MH], 53]],
  7,
];
const hash3: ExpressionSpecification = [
  '%',
  ['+', ['*', ['to-number', H], 37], ['*', ['to-number', MH], 13]],
  3,
];

/** Skyline — mix curtain wall, stone, precast, brick, and metal panel. */
const towerWallColor: ExpressionSpecification = [
  'match',
  hash11,
  0,
  '#8FA8BD',
  1,
  '#E8E6E1',
  2,
  '#7A95AE',
  3,
  '#C4A882',
  4,
  '#A9BFD4',
  5,
  '#B8A898',
  6,
  '#6B8F71',
  7,
  '#8B7355',
  8,
  '#92A8BE',
  9,
  '#D5CFC4',
  '#5C6B78',
];

const stoneColors: ExpressionSpecification = [
  'match',
  hash5,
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
  hash5,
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
  hash5,
  0,
  '#7A9BB8',
  1,
  '#6A8F9A',
  2,
  '#88A3BC',
  3,
  '#6E8FA8',
  '#8BA4B5',
];

const brickColors: ExpressionSpecification = [
  'match',
  hash3,
  0,
  '#9A7563',
  1,
  '#8D6E5F',
  '#A46452',
];

const warmStuccoColors: ExpressionSpecification = [
  'match',
  hash5,
  0,
  '#E8DCC8',
  1,
  '#DFCDB5',
  2,
  '#E2C4A6',
  3,
  '#D6B896',
  '#E5D5BE',
];

const creamLimestoneColors: ExpressionSpecification = [
  'match',
  hash5,
  0,
  '#F2EDE4',
  1,
  '#E9E4DA',
  2,
  '#DDD8CF',
  3,
  '#EDE6DC',
  '#E4DDD2',
];

const terracottaColors: ExpressionSpecification = [
  'match',
  hash3,
  0,
  '#C4826E',
  1,
  '#B8735A',
  '#A9624F',
];

/** ±3.5% lightness neighbor separation (stable from height hash). */
const lightnessJitter: ExpressionSpecification = [
  '-',
  ['%', ['to-number', ['*', H, 97]], 3],
  1,
];

const earthToneColors: ExpressionSpecification = [
  'match',
  hash3,
  0,
  '#867769',
  1,
  '#7A6A5C',
  '#6E6358',
];

const lowMidWallColor: ExpressionSpecification = [
  'case',
  ['<', hash100, 16],
  stoneColors,
  ['<', hash100, 32],
  brickColors,
  ['<', hash100, 48],
  warmStuccoColors,
  ['<', hash100, 60],
  creamLimestoneColors,
  ['<', hash100, 68],
  ['case', ['all', ['>=', H, 28], ['<', hash5, 2]], glassColors, terracottaColors],
  ['<', hash100, 80],
  ['case', ['>=', H, 18], concreteColors, brickColors],
  ['<', hash100, 92],
  terracottaColors,
  earthToneColors,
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
    hash11,
    0,
    '#6A7680',
    1,
    '#7A756C',
    2,
    '#6D757C',
    3,
    '#6E5E4E',
    4,
    '#7A8490',
    5,
    '#878683',
    6,
    '#5A6B5C',
    7,
    '#6A6258',
    '#6D757C',
  ],
  [
    'case',
    ['<', hash100, 16],
    [
      'match',
      hash5,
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
    ['<', hash100, 32],
    [
      'match',
      hash3,
      0,
      '#6F5447',
      1,
      '#655045',
      '#6F5447',
    ],
    ['<', hash100, 48],
    [
      'match',
      hash5,
      0,
      '#A69478',
      1,
      '#9A8A70',
      2,
      '#9B8468',
      3,
      '#8F8170',
      '#948878',
    ],
    ['<', hash100, 60],
    [
      'match',
      hash5,
      0,
      '#8A8378',
      1,
      '#848078',
      2,
      '#7E7A72',
      3,
      '#898580',
      '#848078',
    ],
    ['<', hash100, 68],
    [
      'case',
      ['all', ['>=', H, 28], ['<', hash5, 2]],
      [
        'match',
        hash5,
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
        hash3,
        0,
        '#8A5E4E',
        1,
        '#7A5548',
        '#8A5E4E',
      ],
    ],
    ['<', hash100, 80],
    [
      'match',
      hash5,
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
    ['<', hash100, 92],
    [
      'match',
      hash3,
      0,
      '#7A5548',
      1,
      '#6F5447',
      '#6F5447',
    ],
    [
      'match',
      hash3,
      0,
      '#5F5349',
      1,
      '#535750',
      '#5F5349',
    ],
  ],
];

const roofColor: ExpressionSpecification = [
  'case',
  ['>=', H, 100],
  ['match', hash7, 0, '#D4D4D3', 1, '#BABAB9', 2, '#C9B896', '#D4D4D3'],
  ['<', H, 40],
  [
    'case',
    ['<', hash100, 8],
    '#9DA693',
    [
      'case',
      ['<', H, 60],
      ['match', hash5, 0, '#8B8B8B', 1, '#BABAB9', 2, '#C4B89A', 3, '#8B8B8B', '#BABAB9'],
      ['match', hash5, 0, '#D4D4D3', 1, '#BABAB9', 2, '#D8CEBC', '#D4D4D3'],
    ],
  ],
  [
    'case',
    ['<', H, 60],
    ['match', hash5, 0, '#8B8B8B', 1, '#BABAB9', 2, '#C4B89A', 3, '#8B8B8B', '#BABAB9'],
    ['match', hash5, 0, '#D4D4D3', 1, '#BABAB9', 2, '#D8CEBC', '#D4D4D3'],
  ],
];

export const DYNAMIC_3D_BUILDING_WALL_COLOR = wallColor;
export const DYNAMIC_3D_BUILDING_STOREFRONT_COLOR = storefrontWallColor;
export const DYNAMIC_3D_BUILDING_ROOF_COLOR = roofColor;

/** Varied tower / storefront / roof colors (stable hash from building height). */
export function applyDynamic3dBuildingPaints(map: Map): void {
  if (!map.getLayer('building-3d')) return;
  try {
    map.setPaintProperty('building-3d', 'fill-extrusion-color', wallColor);
    map.setPaintProperty('building-storefront', 'fill-extrusion-color', storefrontWallColor);
    map.setPaintProperty('building-roof', 'fill-extrusion-color', roofColor);
    if (map.getLayer('building-contact-shadow')) {
      map.setPaintProperty('building-contact-shadow', 'line-color', 'rgba(40,35,30,0.22)');
    }
  } catch {
    /* style updating */
  }
}
