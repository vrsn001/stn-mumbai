export type GeoPoint = readonly [number, number];

export type GeoKind = 'land' | 'water' | 'park';

export interface GeoFeature {
  readonly id: string;
  readonly name: string;
  readonly kind: GeoKind;
  readonly points: readonly GeoPoint[];
  readonly path?: string;
  readonly fill: string;
}

export interface GeoBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly width: number;
  readonly height: number;
}

export interface GeoLabel {
  readonly id: string;
  readonly lines: readonly string[];
  readonly x: number;
  readonly y: number;
  readonly lineHeightEm: number;
}

export interface GeoBackdropOptions {
  readonly includeLabels?: boolean;
}

export const GEO_SVG_NS = 'http://www.w3.org/2000/svg';

/** Exact bounding box of all stations in `src/data/network.json`. */
export const GEO_NETWORK_BOUNDS: GeoBounds = {
  minX: -125,
  minY: -1198,
  maxX: 1060,
  maxY: 430,
  width: 1185,
  height: 1628,
};

/** Extended backdrop canvas bounds covering wide viewports, pan, and max zoom-out. */
export const GEO_CANVAS_BOUNDS: GeoBounds = {
  minX: -3000,
  minY: -3000,
  maxX: 4000,
  maxY: 2500,
  width: 7000,
  height: 5500,
};

/** Theme-driven CSS variable palette for schematic geographic layers. */
export const GEO_COLORS = {
  land: 'var(--geo-land)',
  water: 'var(--geo-water)',
  park: 'var(--geo-park)',
  label: 'var(--mut)',
} as const;

/**
 * Smooth coastal landmasses aligned to `scripts/schematic-layout.mjs` station coordinates.
 */
export const GEO_LANDMASSES: readonly GeoFeature[] = [
  {
    id: 'salsette',
    name: 'Mumbai Island & Salsette',
    kind: 'land',
    fill: GEO_COLORS.land,
    points: [
      [-18, 458],
      [-26, 360],
      [-58, 250],
      [-54, -90],
      [-156, -305],
      [-126, -650],
      [-45, -782],
      [370, -782],
      [465, -680],
      [445, -135],
      [215, 20],
      [115, 360],
      [35, 458],
    ],
    path: [
      'M -18 446',
      'C -26 420, -24 388, -16 356',
      'C -4 328, -8 296, -36 266',
      'C -56 244, -64 218, -56 176',
      'C -48 122, -58 58, -54 -14',
      'C -50 -62, -48 -78, -28 -96',
      'C -14 -108, -20 -132, -44 -148',
      'C -74 -168, -94 -206, -124 -252',
      'C -152 -294, -162 -320, -144 -364',
      'C -128 -404, -134 -468, -132 -538',
      'C -130 -604, -124 -654, -96 -694',
      'C -70 -732, -50 -764, -22 -778',
      'C 16 -796, 62 -812, 118 -796',
      'C 188 -776, 294 -786, 364 -768',
      'C 424 -752, 464 -714, 468 -652',
      'C 472 -582, 466 -506, 444 -442',
      'C 426 -388, 418 -320, 420 -252',
      'C 422 -192, 448 -144, 428 -114',
      'C 408 -86, 326 -104, 286 -82',
      'C 254 -64, 232 -28, 212 18',
      'C 192 64, 178 122, 146 174',
      'C 118 220, 122 296, 108 356',
      'C 96 404, 58 448, 22 462',
      'C -4 472, -12 462, -18 446 Z',
    ].join(' '),
  },
  {
    id: 'mainland',
    name: 'Northern & Eastern Mainland',
    kind: 'land',
    fill: GEO_COLORS.land,
    points: [
      [-60, -3000],
      [4000, -3000],
      [4000, -400],
      [510, -440],
      [476, -694],
      [374, -796],
      [-48, -792],
    ],
    path: [
      'M -60 -3000',
      'L 4000 -3000',
      'L 4000 -420',
      'L 548 -420',
      'C 514 -434, 496 -462, 492 -504',
      'C 486 -564, 496 -642, 476 -704',
      'C 456 -766, 404 -808, 336 -814',
      'C 262 -820, 184 -814, 126 -834',
      'C 84 -848, 42 -842, 22 -816',
      'C 6 -794, -22 -798, -54 -804',
      'Z',
    ].join(' '),
  },
  {
    id: 'navi-mumbai',
    name: 'Navi Mumbai & Uran',
    kind: 'land',
    fill: GEO_COLORS.land,
    points: [
      [490, -440],
      [510, -220],
      [460, -120],
      [505, 80],
      [420, 200],
      [650, 2500],
      [4000, 2500],
      [4000, -440],
    ],
    path: [
      'M 498 -446',
      'C 486 -406, 514 -370, 512 -320',
      'C 510 -266, 502 -218, 468 -182',
      'C 444 -156, 444 -134, 476 -110',
      'C 506 -88, 508 -56, 532 -36',
      'C 548 -22, 518 -6, 508 24',
      'C 496 60, 502 98, 466 138',
      'C 438 170, 412 194, 426 218',
      'C 444 248, 486 210, 518 164',
      'C 548 120, 566 64, 598 28',
      'C 626 -4, 650 18, 656 76',
      'L 660 2500',
      'L 4000 2500',
      'L 4000 -446 Z',
    ].join(' '),
  },
];

/**
 * Smooth schematic water channels, creeks, bays, and Salsette lakes.
 */
export const GEO_WATER_CHANNELS: readonly GeoFeature[] = [
  {
    id: 'vasai-creek',
    name: 'Vasai Creek',
    kind: 'water',
    fill: GEO_COLORS.water,
    points: [
      [-170, -824],
      [124, -818],
      [374, -804],
      [484, -694],
      [484, -440],
      [458, -440],
      [460, -680],
      [360, -776],
      [-170, -768],
    ],
    path: [
      'M -180 -826',
      'C -96 -812, -26 -794, 22 -816',
      'C 44 -842, 86 -848, 128 -832',
      'C 188 -812, 266 -818, 342 -812',
      'C 408 -806, 462 -762, 482 -698',
      'C 502 -636, 492 -558, 496 -496',
      'C 498 -464, 502 -442, 484 -434',
      'L 450 -442',
      'C 464 -504, 470 -580, 466 -650',
      'C 462 -710, 422 -750, 362 -766',
      'C 292 -784, 186 -774, 116 -794',
      'C 60 -810, 14 -794, -24 -776',
      'C -64 -758, -118 -756, -180 -760 Z',
    ].join(' '),
  },
  {
    id: 'thane-creek',
    name: 'Thane Creek & Mumbai Harbour',
    kind: 'water',
    fill: GEO_COLORS.water,
    points: [
      [492, -444],
      [506, -214],
      [492, 110],
      [438, 224],
      [438, 490],
      [26, 490],
      [114, 360],
      [212, 18],
      [428, -114],
      [444, -444],
    ],
    path: [
      'M 498 -446',
      'C 486 -406, 514 -370, 512 -320',
      'C 510 -266, 502 -218, 468 -182',
      'C 444 -156, 444 -134, 476 -110',
      'C 506 -88, 508 -56, 532 -36',
      'C 548 -22, 518 -6, 508 24',
      'C 496 60, 502 98, 466 138',
      'C 438 170, 412 194, 426 218',
      'L 432 490',
      'L 22 462',
      'C 58 448, 96 404, 108 356',
      'C 122 296, 118 220, 146 174',
      'C 178 122, 192 64, 212 18',
      'C 232 -28, 254 -64, 286 -82',
      'C 326 -104, 408 -86, 428 -114',
      'C 448 -144, 422 -192, 420 -252',
      'C 418 -320, 426 -388, 444 -442 Z',
    ].join(' '),
  },
  {
    id: 'mahim-bay',
    name: 'Mahim Bay',
    kind: 'water',
    fill: GEO_COLORS.water,
    points: [
      [-95, -76],
      [-28, -96],
      [-20, -132],
      [-58, -162],
      [-95, -140],
    ],
    path: 'M -96 -74 C -56 -76, -34 -88, -22 -106 C -14 -118, -24 -138, -56 -156 L -96 -140 Z',
  },
  {
    id: 'back-bay',
    name: 'Back Bay',
    kind: 'water',
    fill: GEO_COLORS.water,
    points: [
      [-86, 356],
      [-16, 356],
      [-12, 290],
      [-56, 246],
      [-86, 246],
    ],
    path: 'M -86 358 L -16 356 C -4 328, -8 296, -36 266 C -52 250, -68 244, -86 246 Z',
  },
  {
    id: 'sgnp-lakes',
    name: 'Tulsi & Vihar Lakes',
    kind: 'water',
    fill: GEO_COLORS.water,
    points: [
      [250, -520],
      [300, -520],
      [300, -455],
      [250, -455],
    ],
    path: [
      'M 236 -564 C 248 -576, 270 -568, 268 -548 C 266 -532, 244 -528, 232 -542 C 226 -550, 228 -558, 236 -564 Z',
      'M 264 -492 C 282 -504, 308 -492, 304 -468 C 300 -448, 270 -442, 256 -458 C 248 -468, 252 -484, 264 -492 Z',
    ].join(' '),
  },
];

/**
 * Protected green-space polygons (Sanjay Gandhi National Park).
 */
export const GEO_PARKS: readonly GeoFeature[] = [
  {
    id: 'sgnp',
    name: 'Sanjay Gandhi National Park',
    kind: 'park',
    fill: GEO_COLORS.park,
    points: [
      [104, -430],
      [340, -424],
      [386, -472],
      [386, -682],
      [346, -724],
      [126, -720],
      [98, -682],
    ],
    path: [
      'M 118 -432',
      'C 178 -418, 266 -414, 332 -424',
      'C 374 -430, 392 -464, 388 -518',
      'C 384 -576, 392 -642, 372 -692',
      'C 356 -726, 306 -732, 242 -726',
      'C 178 -720, 124 -722, 102 -686',
      'C 88 -664, 100 -596, 100 -536',
      'C 100 -484, 96 -438, 118 -432 Z',
    ].join(' '),
  },
];

/** All schematic geographic features in render order (land, parks, channels/lakes). */
export const GEO_FEATURES: readonly GeoFeature[] = [
  ...GEO_LANDMASSES,
  ...GEO_PARKS,
  ...GEO_WATER_CHANNELS,
];

/** Subtle centred schematic label for Sanjay Gandhi National Park. */
export const GEO_PARK_LABEL: GeoLabel = {
  id: 'label-sgnp',
  lines: ['Sanjay Gandhi', 'National Park'],
  x: 226,
  y: -608,
  lineHeightEm: 1.25,
};

/** Formats polygon vertices as an SVG `points` attribute string. */
export function geoPointsAttr(points: readonly GeoPoint[]): string {
  return points.map(([x, y]) => `${x},${y}`).join(' ');
}

/** Formats polygon vertices as a closed SVG `<path>` `d` string. */
export function geoPolygonPath(points: readonly GeoPoint[]): string {
  if (points.length === 0) return '';
  const [first, ...rest] = points;
  const segments = rest.map(([x, y]) => `L${x} ${y}`).join(' ');
  return `M${first[0]} ${first[1]}${segments ? ` ${segments}` : ''} Z`;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function featureClass(kind: GeoKind): string {
  if (kind === 'land') return 'geo-land';
  if (kind === 'water') return 'geo-water';
  return 'geo-park';
}

const GEO_LABEL_STYLE =
  'fill:var(--mut);stroke:none;font-weight:500;font-size:calc(var(--fs-micro) * var(--k, 1));opacity:0.75';

/**
 * Renders the `<g class="g-geo" aria-hidden="true">` SVG markup string for innerHTML injection.
 */
export function renderGeoBackdropMarkup(options: GeoBackdropOptions = {}): string {
  const includeLabels = options.includeLabels ?? true;
  const seaRect = `<rect class="geo-water geo-sea" data-geo="arabian-sea" x="${GEO_CANVAS_BOUNDS.minX}" y="${GEO_CANVAS_BOUNDS.minY}" width="${GEO_CANVAS_BOUNDS.width}" height="${GEO_CANVAS_BOUNDS.height}" fill="${GEO_COLORS.water}"/>`;

  const shapes = GEO_FEATURES.map((feat) =>
    feat.path
      ? `<path class="${featureClass(feat.kind)}" data-geo="${escapeXml(feat.id)}" d="${escapeXml(feat.path)}" fill="${feat.fill}"/>`
      : `<polygon class="${featureClass(feat.kind)}" data-geo="${escapeXml(feat.id)}" points="${geoPointsAttr(feat.points)}" fill="${feat.fill}"/>`,
  ).join('');

  let label = '';
  if (includeLabels) {
    const tspans = GEO_PARK_LABEL.lines
      .map((line, i) =>
        i === 0
          ? `<tspan x="${GEO_PARK_LABEL.x}">${escapeXml(line)}</tspan>`
          : `<tspan x="${GEO_PARK_LABEL.x}" dy="${GEO_PARK_LABEL.lineHeightEm}em">${escapeXml(line)}</tspan>`,
      )
      .join('');
    label = `<text class="geo-label" data-geo="${escapeXml(GEO_PARK_LABEL.id)}" x="${GEO_PARK_LABEL.x}" y="${GEO_PARK_LABEL.y}" text-anchor="middle" style="${GEO_LABEL_STYLE}">${tspans}</text>`;
  }

  return `<g class="g-geo" aria-hidden="true">${seaRect}${shapes}${label}</g>`;
}

/**
 * Builds a `<g class="g-geo" aria-hidden="true">` SVG DOM element using `document.createElementNS`.
 */
export function createGeoBackdropGroup(
  svgNs: string = GEO_SVG_NS,
  options: GeoBackdropOptions = {},
): SVGGElement {
  const includeLabels = options.includeLabels ?? true;
  const g = document.createElementNS(svgNs, 'g') as SVGGElement;
  g.setAttribute('class', 'g-geo');
  g.setAttribute('aria-hidden', 'true');

  const seaRect = document.createElementNS(svgNs, 'rect');
  seaRect.setAttribute('class', 'geo-water geo-sea');
  seaRect.setAttribute('data-geo', 'arabian-sea');
  seaRect.setAttribute('x', String(GEO_CANVAS_BOUNDS.minX));
  seaRect.setAttribute('y', String(GEO_CANVAS_BOUNDS.minY));
  seaRect.setAttribute('width', String(GEO_CANVAS_BOUNDS.width));
  seaRect.setAttribute('height', String(GEO_CANVAS_BOUNDS.height));
  seaRect.setAttribute('fill', GEO_COLORS.water);
  g.appendChild(seaRect);

  for (const feat of GEO_FEATURES) {
    const el = document.createElementNS(svgNs, feat.path ? 'path' : 'polygon');
    el.setAttribute('class', featureClass(feat.kind));
    el.setAttribute('data-geo', feat.id);
    if (feat.path) {
      el.setAttribute('d', feat.path);
    } else {
      el.setAttribute('points', geoPointsAttr(feat.points));
    }
    el.setAttribute('fill', feat.fill);
    g.appendChild(el);
  }

  if (includeLabels) {
    const text = document.createElementNS(svgNs, 'text');
    text.setAttribute('class', 'geo-label');
    text.setAttribute('data-geo', GEO_PARK_LABEL.id);
    text.setAttribute('x', String(GEO_PARK_LABEL.x));
    text.setAttribute('y', String(GEO_PARK_LABEL.y));
    text.setAttribute('text-anchor', 'middle');
    text.setAttribute('style', GEO_LABEL_STYLE);

    GEO_PARK_LABEL.lines.forEach((line, i) => {
      const tspan = document.createElementNS(svgNs, 'tspan');
      tspan.setAttribute('x', String(GEO_PARK_LABEL.x));
      if (i > 0) {
        tspan.setAttribute('dy', `${GEO_PARK_LABEL.lineHeightEm}em`);
      }
      tspan.textContent = line;
      text.appendChild(tspan);
    });
    g.appendChild(text);
  }

  return g;
}
