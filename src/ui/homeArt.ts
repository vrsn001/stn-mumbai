/** Line drawings for the home screen. They take their colours from the theme, so they suit every mode. */

/** Mumbai skyline: Sea Link, CSMT, the Gateway and a few towers. 400 x 110, standing on y = 110. */
const SKYLINE = `
  <g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">
    <path d="M0 92h128M34 110V38l4-8 4 8v72M88 110V38l4-8 4 8v72"/>
    <path d="M38 36 6 92M38 48 14 92M38 62 22 92M38 36l24 56M38 48l18 44M38 62l12 30M92 36 68 92M92 48 74 92M92 62 80 92M92 36l32 56M92 48l24 44M92 62l16 30"/>
    <path d="M138 110V62h14v48M142 70h6M142 80h6M142 90h6M156 110V46h16v64M161 54h6M161 64h6M161 74h6M161 84h6M161 94h6"/>
    <path d="M182 110V78h84v32M216 78V60h16v18M214 60c0-11 5-16 10-18 5 2 10 7 10 18zM224 42v-9M182 78v-8l5-7 5 7v8M256 78v-8l5-7 5 7v8"/>
    <path d="M190 110V94a5 5 0 0 1 10 0v16M206 110V94a5 5 0 0 1 10 0v16M232 110V94a5 5 0 0 1 10 0v16M248 110V94a5 5 0 0 1 10 0v16"/>
    <circle cx="224" cy="70" r="4"/>
    <path d="M280 110V52l9-7 9 7v58M285 62h8M285 72h8M285 82h8M285 92h8"/>
    <path d="M310 110V76h50v34M306 76h58M314 76v-9h6v9M350 76v-9h6v9M325 76c0-8 4-11 10-13 6 2 10 5 10 13M326 110V96a9 9 0 0 1 18 0v14M314 110V98a3 3 0 0 1 6 0v12M350 110V98a3 3 0 0 1 6 0v12"/>
    <path d="M374 110V66h18v44M379 74h8M379 84h8M379 94h8"/>
  </g>`;

/** One local train coach pair with its cab at the left. 170 x 44. */
const TRAIN = `
  <path class="art-body" d="M20 2h146a4 4 0 0 1 4 4v28H4V22C4 10 10 2 20 2z"/>
  <path class="art-band" d="M4 25h166v5H4z"/>
  <path class="art-glass" d="M20 8h8v12H8c1-7 5-12 12-12zM36 8h12v12H36zM74 8h12v12H74zM92 8h12v12H92zM130 8h12v12h-12zM148 8h12v12h-12z"/>
  <path class="art-door" d="M54 8h14v26H54zM110 8h14v26h-14z"/>
  <g class="art-wheel"><circle cx="24" cy="38" r="5"/><circle cx="40" cy="38" r="5"/><circle cx="130" cy="38" r="5"/><circle cx="146" cy="38" r="5"/></g>`;

export const heroArt = `
  <svg class="hero-skyline" viewBox="0 0 400 110" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">${SKYLINE}</svg>
  <span class="hero-track" aria-hidden="true"></span>
  <svg class="hero-train" viewBox="0 0 170 44" width="170" height="44" aria-hidden="true">${TRAIN}</svg>`;

export const footerArt = `<svg class="foot-skyline" viewBox="0 0 400 110" aria-hidden="true">${SKYLINE}</svg>`;

const tileArt = (body: string): string =>
  `<svg class="tile-art" viewBox="0 0 56 56" width="56" height="56" aria-hidden="true">${body}</svg>`;

export const TILE_ART = {
  nearby: tileArt(`
    <path class="art-soft" d="m6 38 14-6 16 6 14-6v14l-14 6-16-6-14 6z"/>
    <path class="art-line" d="M20 32v14M36 38v14"/>
    <path class="art-body" d="M28 4c8 0 14 6 14 14 0 9-14 22-14 22S14 27 14 18C14 10 20 4 28 4z"/>
    <circle class="art-band" cx="28" cy="18" r="6"/>`),
  tips: tileArt(`
    <path class="art-line" d="M16 34v18M40 34v18"/>
    <rect class="art-body" x="4" y="8" width="48" height="28" rx="6"/>
    <path class="art-band" d="M11 15h16v5H11zM11 24h10v5H11z"/>
    <path class="art-glass" d="M32 15h13v5H32zM26 24h19v5H26z"/>`),
  tools: tileArt(`
    <path class="art-line" d="M8 14c-3 4-4 8-4 12M48 14c3 4 4 8 4 12"/>
    <path class="art-body" d="M28 6c9 0 14 7 14 15v11l5 8H9l5-8V21c0-8 5-15 14-15z"/>
    <path class="art-band" d="M14 28h28v5H14zM22 43h12a6 6 0 0 1-12 0z"/>`),
  help: tileArt(`
    <path class="art-body" d="M28 4 48 11v15c0 13-9 22-20 26C17 48 8 39 8 26V11z"/>
    <path class="art-band" d="M24 16h8v8h8v8h-8v8h-8v-8h-8v-8h8z"/>`),
} as const;
