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
  minY: -1102,
  maxX: 1016,
  maxY: 430,
  width: 1141,
  height: 1532,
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
 * Smooth coastal landmasses aligned to `src/data/network.json` station coordinates.
 */
export const GEO_LANDMASSES: readonly GeoFeature[] = [
  {
    id: 'salsette',
    name: 'Mumbai Island & Salsette',
    kind: 'land',
    fill: GEO_COLORS.land,
    points: [
      [10, 456],
      [-22, 424],
      [-16, 292],
      [-58, 220],
      [-52, -95],
      [-22, -128],
      [-152, -285],
      [-124, -648],
      [-20, -780],
      [360, -772],
      [465, -680],
      [465, -450],
      [444, -108],
      [208, 20],
      [114, 358],
    ],
    path: [
      'M 10 456',
      'C -12 456, -22 444, -22 424',
      'C -22 404, -20 384, -18 366',
      'C -14 342, -14 316, -16 292',
      'C -18 268, -32 262, -48 252',
      'C -60 244, -60 218, -54 190',
      'C -48 162, -52 120, -54 80',
      'C -56 42, -54 0, -52 -42',
      'C -50 -72, -52 -96, -42 -102',
      'C -26 -110, -20 -122, -24 -134',
      'C -28 -144, -44 -152, -56 -170',
      'C -74 -198, -94 -226, -124 -256',
      'C -148 -280, -156 -298, -140 -330',
      'C -126 -358, -128 -420, -128 -490',
      'C -128 -558, -128 -614, -118 -648',
      'C -106 -684, -84 -708, -58 -734',
      'C -38 -754, -28 -774, -12 -780',
      'C 8 -784, 34 -784, 68 -782',
      'C 146 -778, 286 -784, 360 -772',
      'C 412 -764, 452 -734, 462 -680',
      'C 470 -622, 466 -534, 466 -466',
      'C 466 -446, 458 -432, 444 -416',
      'C 424 -392, 396 -336, 392 -272',
      'C 388 -216, 404 -180, 418 -156',
      'C 432 -134, 450 -126, 444 -108',
      'C 436 -84, 340 -80, 292 -52',
      'C 268 -38, 230 -18, 208 20',
      'C 190 52, 184 126, 154 172',
      'C 124 216, 118 290, 114 358',
      'C 110 404, 72 452, 10 456 Z',
    ].join(' '),
  },
  {
    id: 'mainland',
    name: 'Northern & Eastern Mainland',
    kind: 'land',
    fill: GEO_COLORS.land,
    points: [
      [-160, -3000],
      [4000, -3000],
      [4000, 200],
      [814, 200],
      [800, -350],
      [730, -428],
      [476, -432],
      [484, -670],
      [355, -804],
      [-16, -794],
      [-124, -848],
      [-134, -1118],
    ],
    path: [
      'M -420 -3000',
      'L 4000 -3000',
      'L 4000 200',
      'L 814 200',
      'C 812 100, 810 -60, 812 -195',
      'C 814 -270, 818 -320, 800 -350',
      'C 782 -380, 756 -410, 730 -428',
      'C 660 -430, 550 -430, 476 -432',
      'C 476 -490, 492 -580, 484 -670',
      'C 476 -740, 430 -794, 355 -804',
      'C 270 -816, 160 -814, 70 -806',
      'C 26 -798, 8 -790, -16 -792',
      'C -54 -798, -96 -814, -124 -848',
      'C -146 -876, -138 -924, -120 -968',
      'C -104 -1008, -110 -1066, -136 -1122',
      'C -162 -1178, -210 -1260, -252 -1420',
      'C -300 -1610, -356 -2080, -420 -3000 Z',
    ].join(' '),
  },
  {
    id: 'navi-mumbai',
    name: 'Navi Mumbai & Uran',
    kind: 'land',
    fill: GEO_COLORS.land,
    points: [
      [476, -432],
      [500, -218],
      [434, -156],
      [502, -46],
      [520, 188],
      [554, 226],
      [588, 10],
      [768, -12],
      [672, 230],
      [672, 2500],
      [4000, 2500],
      [4000, 200],
      [814, 200],
      [800, -350],
      [730, -428],
    ],
    path: [
      'M 476 -432',
      'C 466 -418, 470 -398, 494 -375',
      'C 506 -362, 504 -280, 500 -218',
      'C 484 -182, 436 -172, 432 -156',
      'C 428 -144, 442 -130, 476 -122',
      'C 498 -116, 502 -84, 502 -46',
      'C 502 -28, 518 -14, 520 18',
      'C 522 68, 520 132, 520 188',
      'C 520 216, 536 226, 554 226',
      'C 574 226, 586 212, 586 184',
      'C 586 124, 584 56, 588 10',
      'C 590 -10, 616 -14, 668 -14',
      'C 716 -14, 756 -8, 768 -12',
      'C 774 -14, 742 18, 712 58',
      'C 684 96, 672 154, 670 230',
      'C 668 320, 686 430, 718 590',
      'C 758 790, 802 1260, 850 2500',
      'L 4000 2500',
      'L 4000 200',
      'L 814 200',
      'C 812 100, 810 -60, 812 -195',
      'C 814 -270, 818 -320, 800 -350',
      'C 782 -380, 756 -410, 730 -428',
      'C 660 -430, 550 -430, 476 -432 Z',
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
      [-150, -828],
      [70, -806],
      [355, -804],
      [484, -670],
      [476, -432],
      [465, -446],
      [462, -680],
      [360, -772],
      [-150, -764],
    ],
    path: [
      'M -150 -828',
      'C -124 -814, -84 -800, -54 -798',
      'C -32 -795, -24 -793, -16 -792',
      'C 8 -790, 26 -798, 70 -806',
      'C 160 -814, 270 -816, 355 -804',
      'C 430 -794, 476 -740, 484 -670',
      'C 492 -580, 476 -490, 476 -432',
      'L 465 -446',
      'C 466 -534, 470 -622, 462 -680',
      'C 452 -734, 412 -764, 360 -772',
      'C 286 -784, 146 -778, 68 -782',
      'C 34 -784, 8 -784, -12 -780',
      'C -42 -774, -90 -768, -150 -764 Z',
    ].join(' '),
  },
  {
    id: 'thane-creek',
    name: 'Thane Creek & Mumbai Harbour',
    kind: 'water',
    fill: GEO_COLORS.water,
    points: [
      [476, -432],
      [500, -218],
      [502, -46],
      [520, 188],
      [490, 490],
      [10, 490],
      [114, 358],
      [208, 20],
      [444, -108],
      [465, -446],
    ],
    path: [
      'M 476 -432',
      'C 466 -418, 470 -398, 494 -375',
      'C 506 -362, 504 -280, 500 -218',
      'C 484 -182, 436 -172, 432 -156',
      'C 428 -144, 442 -130, 476 -122',
      'C 498 -116, 502 -84, 502 -46',
      'C 502 -28, 518 -14, 520 18',
      'C 522 68, 520 132, 520 188',
      'C 520 216, 512 240, 500 280',
      'L 490 490',
      'L 10 490',
      'L 10 456',
      'C 72 452, 110 404, 114 358',
      'C 118 290, 124 216, 154 172',
      'C 184 126, 190 52, 208 20',
      'C 230 -18, 268 -38, 292 -52',
      'C 340 -80, 436 -84, 444 -108',
      'C 450 -126, 432 -134, 418 -156',
      'C 404 -180, 388 -216, 392 -272',
      'C 396 -336, 424 -392, 444 -416',
      'C 458 -432, 466 -446, 465 -446 Z',
    ].join(' '),
  },
  {
    id: 'mahim-bay',
    name: 'Mahim Bay',
    kind: 'water',
    fill: GEO_COLORS.water,
    points: [
      [-96, -96],
      [-42, -102],
      [-22, -124],
      [-68, -156],
      [-96, -140],
    ],
    path: 'M -96 -96 C -68 -96, -50 -98, -42 -102 C -26 -110, -20 -122, -24 -134 C -28 -144, -44 -150, -68 -156 L -96 -140 Z',
  },
  {
    id: 'back-bay',
    name: 'Back Bay',
    kind: 'water',
    fill: GEO_COLORS.water,
    points: [
      [-86, 364],
      [-18, 366],
      [-16, 292],
      [-48, 252],
      [-86, 248],
    ],
    path: 'M -86 364 L -18 366 C -14 342, -14 316, -16 292 C -18 268, -32 262, -48 252 C -62 246, -74 246, -86 248 Z',
  },
  {
    id: 'sgnp-lakes',
    name: 'Tulsi & Vihar Lakes',
    kind: 'water',
    fill: GEO_COLORS.water,
    points: [
      [236, -562],
      [304, -562],
      [304, -456],
      [236, -456],
    ],
    path: [
      'M 236 -562 C 248 -574, 270 -566, 268 -546 C 266 -530, 244 -526, 232 -540 C 226 -548, 228 -556, 236 -562 Z',
      'M 264 -490 C 282 -502, 308 -490, 304 -466 C 300 -446, 270 -440, 256 -456 C 248 -466, 252 -482, 264 -490 Z',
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
      [118, -422],
      [332, -418],
      [388, -514],
      [372, -690],
      [242, -724],
      [102, -684],
      [100, -534],
    ],
    path: [
      'M 118 -422',
      'C 178 -412, 266 -410, 332 -418',
      'C 374 -424, 392 -458, 388 -514',
      'C 384 -574, 392 -642, 372 -690',
      'C 356 -724, 306 -730, 242 -724',
      'C 178 -718, 124 -720, 102 -684',
      'C 88 -662, 100 -594, 100 -534',
      'C 100 -482, 96 -428, 118 -422 Z',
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
  x: 236,
  y: -608,
  lineHeightEm: 1.25,
};

/** Subtle cartographic labels for Mumbai waterways and bays (rendered below rail lines). */
export const GEO_WATER_LABELS: readonly GeoLabel[] = [
  { id: 'label-arabian-sea', lines: ['Arabian Sea'], x: -175, y: 120, lineHeightEm: 1.2 },
  { id: 'label-vasai-creek', lines: ['Vasai Creek'], x: 205, y: -790, lineHeightEm: 1.2 },
  { id: 'label-thane-creek', lines: ['Thane', 'Creek'], x: 446, y: -268, lineHeightEm: 1.2 },
  { id: 'label-mumbai-harbour', lines: ['Mumbai', 'Harbour'], x: 315, y: 242, lineHeightEm: 1.2 },
  { id: 'label-mahim-bay', lines: ['Mahim Bay'], x: -108, y: -116, lineHeightEm: 1.2 },
  { id: 'label-back-bay', lines: ['Back Bay'], x: -86, y: 316, lineHeightEm: 1.2 },
];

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
  'fill:var(--mut);stroke:none;font-weight:600;font-size:15px;opacity:0.68';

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
    const renderLabel = (item: GeoLabel, cls: string): string => {
      const tspans = item.lines
        .map((line, i) =>
          i === 0
            ? `<tspan x="${item.x}">${escapeXml(line)}</tspan>`
            : `<tspan x="${item.x}" dy="${item.lineHeightEm}em">${escapeXml(line)}</tspan>`,
        )
        .join('');
      return `<text class="${cls}" data-geo="${escapeXml(item.id)}" x="${item.x}" y="${item.y}" text-anchor="middle" style="${GEO_LABEL_STYLE}">${tspans}</text>`;
    };
    label =
      renderLabel(GEO_PARK_LABEL, 'geo-label') +
      GEO_WATER_LABELS.map((w) => renderLabel(w, 'geo-label geo-water-label')).join('');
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
