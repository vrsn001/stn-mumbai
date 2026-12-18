export type GeoPoint = readonly [number, number];

export type GeoKind = 'land' | 'water' | 'park';

export interface GeoFeature {
  readonly id: string;
  readonly name: string;
  readonly kind: GeoKind;
  readonly points: readonly GeoPoint[];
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
 * Octilinear schematic landmass polygons aligned to `scripts/schematic-layout.mjs`.
 */
export const GEO_LANDMASSES: readonly GeoFeature[] = [
  {
    id: 'salsette',
    name: 'Mumbai Island & Salsette',
    kind: 'land',
    fill: GEO_COLORS.land,
    points: [
      [-22, 456],
      [-22, 342],
      [-14, 334],
      [-14, 290],
      [-54, 250],
      [-54, -76],
      [-46, -84],
      [-46, -106],
      [-22, -130],
      [-46, -154],
      [-46, -190],
      [-154, -298],
      [-154, -308],
      [-122, -340],
      [-122, -650],
      [-40, -732],
      [-40, -780],
      [28, -780],
      [42, -794],
      [42, -822],
      [78, -822],
      [118, -782],
      [368, -782],
      [466, -684],
      [466, -450],
      [432, -416],
      [432, -372],
      [414, -354],
      [414, -172],
      [444, -142],
      [444, -108],
      [436, -100],
      [286, -100],
      [286, -40],
      [218, -40],
      [218, 20],
      [178, 60],
      [178, 138],
      [116, 200],
      [116, 378],
      [38, 456],
    ],
  },
  {
    id: 'mainland',
    name: 'Northern & Eastern Mainland',
    kind: 'land',
    fill: GEO_COLORS.land,
    points: [
      [-48, -3000],
      [4000, -3000],
      [4000, -400],
      [550, -400],
      [510, -440],
      [476, -440],
      [476, -694],
      [374, -796],
      [124, -796],
      [86, -834],
      [32, -834],
      [32, -804],
      [20, -792],
      [-48, -792],
    ],
  },
  {
    id: 'navi-mumbai',
    name: 'Navi Mumbai & Uran',
    kind: 'land',
    fill: GEO_COLORS.land,
    points: [
      [476, -450],
      [476, -422],
      [466, -412],
      [500, -378],
      [500, -222],
      [438, -160],
      [438, -142],
      [470, -110],
      [498, -110],
      [498, -36],
      [536, -36],
      [536, -20],
      [498, -20],
      [498, 92],
      [414, 176],
      [414, 206],
      [444, 206],
      [556, 94],
      [556, 36],
      [604, -12],
      [652, 36],
      [652, 2500],
      [4000, 2500],
      [4000, -450],
    ],
  },
];

/**
 * Named octilinear water channels, creeks, and bays separating Salsette from the mainland and Navi Mumbai.
 */
export const GEO_WATER_CHANNELS: readonly GeoFeature[] = [
  {
    id: 'vasai-creek',
    name: 'Vasai Creek',
    kind: 'water',
    fill: GEO_COLORS.water,
    points: [
      [-160, -824],
      [-128, -792],
      [20, -792],
      [32, -804],
      [32, -834],
      [86, -834],
      [124, -796],
      [374, -796],
      [476, -694],
      [476, -450],
      [466, -450],
      [466, -684],
      [368, -782],
      [118, -782],
      [78, -822],
      [42, -822],
      [42, -794],
      [28, -780],
      [-136, -780],
      [-160, -756],
    ],
  },
  {
    id: 'thane-creek',
    name: 'Thane Creek & Mumbai Harbour',
    kind: 'water',
    fill: GEO_COLORS.water,
    points: [
      [476, -450],
      [476, -422],
      [466, -412],
      [500, -378],
      [500, -222],
      [438, -160],
      [438, -142],
      [470, -110],
      [498, -110],
      [498, -36],
      [536, -36],
      [536, -20],
      [498, -20],
      [498, 92],
      [414, 176],
      [414, 206],
      [444, 206],
      [444, 480],
      [38, 480],
      [38, 456],
      [116, 378],
      [116, 200],
      [178, 138],
      [178, 60],
      [218, 20],
      [218, -40],
      [286, -40],
      [286, -100],
      [436, -100],
      [444, -108],
      [444, -142],
      [414, -172],
      [414, -354],
      [432, -372],
      [432, -416],
      [466, -450],
    ],
  },
  {
    id: 'mahim-bay',
    name: 'Mahim Bay',
    kind: 'water',
    fill: GEO_COLORS.water,
    points: [
      [-90, -76],
      [-54, -76],
      [-46, -84],
      [-46, -106],
      [-22, -130],
      [-46, -154],
      [-46, -184],
      [-90, -140],
    ],
  },
  {
    id: 'back-bay',
    name: 'Back Bay',
    kind: 'water',
    fill: GEO_COLORS.water,
    points: [
      [-80, 342],
      [-22, 342],
      [-14, 334],
      [-14, 290],
      [-54, 250],
      [-80, 250],
    ],
  },
];

/**
 * Schematic protected green-space polygons (Sanjay Gandhi National Park).
 */
export const GEO_PARKS: readonly GeoFeature[] = [
  {
    id: 'sgnp',
    name: 'Sanjay Gandhi National Park',
    kind: 'park',
    fill: GEO_COLORS.park,
    points: [
      [96, -420],
      [344, -420],
      [386, -462],
      [386, -684],
      [350, -720],
      [126, -720],
      [96, -690],
    ],
  },
];

/** All schematic geographic polygon features in render order (land, channels, parks). */
export const GEO_FEATURES: readonly GeoFeature[] = [
  ...GEO_LANDMASSES,
  ...GEO_WATER_CHANNELS,
  ...GEO_PARKS,
];

/** Subtle centred schematic label for Sanjay Gandhi National Park. */
export const GEO_PARK_LABEL: GeoLabel = {
  id: 'label-sgnp',
  lines: ['Sanjay Gandhi', 'National Park'],
  x: 241,
  y: -578,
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

  const polygons = GEO_FEATURES.map(
    (feat) =>
      `<polygon class="${featureClass(feat.kind)}" data-geo="${escapeXml(feat.id)}" points="${geoPointsAttr(feat.points)}" fill="${feat.fill}"/>`,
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

  return `<g class="g-geo" aria-hidden="true">${seaRect}${polygons}${label}</g>`;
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
    const poly = document.createElementNS(svgNs, 'polygon');
    poly.setAttribute('class', featureClass(feat.kind));
    poly.setAttribute('data-geo', feat.id);
    poly.setAttribute('points', geoPointsAttr(feat.points));
    poly.setAttribute('fill', feat.fill);
    g.appendChild(poly);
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
