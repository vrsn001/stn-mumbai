import lottie, { type AnimationItem } from 'lottie-web/build/player/lottie_light';

/**
 * Minimal handcrafted offline Lottie clip: pulsing transit beacon ring (zero CDN, pure vector).
 */
const TRANSIT_PULSE_LOTTIE = {
  v: '5.7.4',
  fr: 60,
  ip: 0,
  op: 90,
  w: 64,
  h: 64,
  nm: 'TransitPulse',
  ddd: 0,
  assets: [],
  layers: [
    {
      ddd: 0,
      ind: 1,
      ty: 4,
      nm: 'Ring',
      sr: 1,
      ks: {
        o: {
          a: 1,
          k: [
            { t: 0, s: [65] },
            { t: 75, s: [0] },
            { t: 90, s: [0] },
          ],
        },
        s: {
          a: 1,
          k: [
            { t: 0, s: [45, 45, 100] },
            { t: 75, s: [145, 145, 100] },
            { t: 90, s: [145, 145, 100] },
          ],
        },
        p: { a: 0, k: [32, 32, 0] },
        a: { a: 0, k: [0, 0, 0] },
        r: { a: 0, k: 0 },
      },
      shapes: [
        {
          ty: 'el',
          s: { a: 0, k: [34, 34] },
          p: { a: 0, k: [0, 0] },
          nm: 'Ellipse',
        },
        {
          ty: 'st',
          c: { a: 0, k: [1, 0.831, 0, 1] },
          w: { a: 0, k: 4 },
          o: { a: 0, k: 100 },
          nm: 'Stroke',
        },
      ],
      ip: 0,
      op: 90,
      st: 0,
    },
    {
      ddd: 0,
      ind: 2,
      ty: 4,
      nm: 'Dot',
      sr: 1,
      ks: {
        o: { a: 0, k: 100 },
        s: {
          a: 1,
          k: [
            { t: 0, s: [92, 92, 100] },
            { t: 35, s: [112, 112, 100] },
            { t: 70, s: [92, 92, 100] },
            { t: 90, s: [92, 92, 100] },
          ],
        },
        p: { a: 0, k: [32, 32, 0] },
        a: { a: 0, k: [0, 0, 0] },
        r: { a: 0, k: 0 },
      },
      shapes: [
        {
          ty: 'el',
          s: { a: 0, k: [16, 16] },
          p: { a: 0, k: [0, 0] },
          nm: 'Core',
        },
        {
          ty: 'fl',
          c: { a: 0, k: [1, 0.831, 0, 1] },
          o: { a: 0, k: 100 },
          nm: 'Fill',
        },
      ],
      ip: 0,
      op: 90,
      st: 0,
    },
  ],
};

/**
 * Mounts the offline Lottie transit-pulse clip into a container (respects reduced motion).
 * Returns a destroy callback; safely no-ops in jsdom/environments without SVG support.
 */
export function mountTransitPulseLottie(el: HTMLElement): () => void {
  if (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  ) {
    return () => {};
  }
  let anim: AnimationItem | null = null;
  try {
    anim = lottie.loadAnimation({
      container: el,
      renderer: 'svg',
      loop: true,
      autoplay: true,
      animationData: TRANSIT_PULSE_LOTTIE,
    });
  } catch {
    return () => {};
  }
  return () => {
    try {
      anim?.destroy();
    } catch {
      // Ignore cleanup errors.
    }
  };
}
