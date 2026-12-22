/**
 * Visual screenshot smoke script across phone (360x740, 390x844) and laptop (1280x800)
 * viewports, Daylight / Night Coach / AMOLED themes, and all 4 tabs.
 *
 * Uses `playwright-core` with your locally installed Chrome/Edge (zero browser download).
 * Usage:
 *   npx vite preview --port 4173
 *   node scripts/visual-check.mjs [http://127.0.0.1:4173]
 */
import { existsSync, mkdirSync } from 'node:fs';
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

const BROWSER_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
];

let chromium;
try {
  ({ chromium } = await import('playwright-core'));
} catch {
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    console.error('Install playwright-core first: npm i -D playwright-core');
    process.exit(1);
  }
}

const executablePath = BROWSER_CANDIDATES.find((p) => existsSync(p));
mkdirSync(OUT_DIR, { recursive: true });
const browser = await chromium.launch(executablePath ? { executablePath, headless: true } : { headless: true });

try {
  for (const vp of VIEWPORTS) {
    const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
    for (const theme of THEMES) {
      await page.goto(`${BASE_URL}/#here`, { waitUntil: 'networkidle' });
      await page.evaluate((t) => {
        document.documentElement.dataset.theme = t;
        localStorage.setItem('stn-splash-seen', '1');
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
