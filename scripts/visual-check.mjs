/**
 * Visual screenshot smoke script across phone (360x740, 390x844) and laptop (1280x800)
 * viewports, Daylight / Night Coach / AMOLED themes, and all 4 tabs.
 *
 * Usage (requires Playwright installed globally or in devDependencies):
 *   npx vite preview --port 4173 &
 *   node scripts/visual-check.mjs [http://127.0.0.1:4173]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE_URL = process.argv[2] ?? 'http://127.0.0.1:4173';
const OUT_DIR = join(process.cwd(), 'tmp', 'visual');
const VIEWPORTS = [
  { name: '360x740', width: 360, height: 740 },
  { name: '390x844', width: 390, height: 844 },
  { name: '1280x800', width: 1280, height: 800 },
];
const THEMES = ['light', 'dark', 'amoled'];
const TABS = ['here', 'route', 'map', 'lines'];

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.error('Playwright is not installed. Run: npm i -D playwright && npx playwright install chromium');
  process.exit(1);
}

mkdirSync(OUT_DIR, { recursive: true });
const browser = await chromium.launch();

try {
  for (const vp of VIEWPORTS) {
    const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
    for (const theme of THEMES) {
      await page.goto(`${BASE_URL}/#here`, { waitUntil: 'networkidle' });
      await page.evaluate((t) => {
        document.documentElement.dataset.theme = t;
      }, theme);
      for (const tab of TABS) {
        await page.goto(`${BASE_URL}/#${tab}`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(250);
        const file = join(OUT_DIR, `${vp.name}-${theme}-${tab}.png`);
        await page.screenshot({ path: file, fullPage: false });
        console.log(`saved ${file}`);
      }
    }
    await page.close();
  }
} finally {
  await browser.close();
}
