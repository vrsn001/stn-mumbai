#!/usr/bin/env node
/**
 * Compiles BLRTransit / croyla/mumbai-gtfs bus schedules (BEST, TMT, NMMT, KDMT, VVMT)
 * into a compact offline-first `public/bus-schedules.json`.
 *
 * Streams `stop_times.txt` (183 MB raw) line-by-line via `node:readline` and keeps
 * only origin departures (`stop_sequence === '1'`). Deletes extracted `stop_times.txt`
 * after compiling to keep scratch disk usage minimal.
 *
 * Usage:
 *   node scripts/build-bus-schedules.mjs [zipPath] [extractDir]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import zlib from 'node:zlib';

const DEFAULT_ZIP =
  'C:\\Users\\HP\\.gemini\\antigravity\\brain\\cd884c5e-e02c-433b-b9b8-2a7f3a4b4640\\scratch\\gtfs\\bus-compat.zip';
const DEFAULT_EXTRACT =
  'C:\\Users\\HP\\.gemini\\antigravity\\brain\\cd884c5e-e02c-433b-b9b8-2a7f3a4b4640\\scratch\\gtfs\\bus-extract';

const zipPath = process.argv[2] ?? DEFAULT_ZIP;
const extractDir = process.argv[3] ?? DEFAULT_EXTRACT;

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT_PATH = path.join(ROOT, 'public', 'bus-schedules.json');
const AGENCIES = ['BEST', 'TMT', 'NMMT', 'KDMT', 'VVMT'];
const AGENCY_SET = new Set(AGENCIES);
const NEEDED_FILES = ['feed_info.txt', 'routes.txt', 'trips.txt', 'stop_times.txt'];

if (!fs.existsSync(zipPath)) {
  console.error(`GTFS zip not found: ${zipPath}`);
  process.exit(1);
}

/** Fast RFC-4180 CSV line splitter with fast-path for unquoted lines. */
function parseCsvLine(line) {
  if (line.indexOf('"') === -1) return line.split(',');
  const out = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(field);
      field = '';
    } else {
      field += ch;
    }
  }
  out.push(field);
  return out;
}

function headerMap(line) {
  const cols = parseCsvLine(line.replace(/^\uFEFF/, ''));
  const map = new Map();
  for (let i = 0; i < cols.length; i += 1) map.set(cols[i].trim(), i);
  return map;
}

function extractNeededFiles() {
  fs.mkdirSync(extractDir, { recursive: true });
  const needed = NEEDED_FILES.map((f) => `'${f}'`).join(',');
  const escZip = zipPath.replace(/'/g, "''");
  const escDir = extractDir.replace(/'/g, "''");
  const psScript = [
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    `$zip = [System.IO.Compression.ZipFile]::OpenRead('${escZip}')`,
    'try {',
    `  foreach ($name in @(${needed})) {`,
    '    $entry = $zip.GetEntry($name)',
    `    if ($entry) { [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path '${escDir}' $name), $true) }`,
    '  }',
    '} finally { $zip.Dispose() }',
  ].join('; ');
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
    stdio: 'inherit',
  });
}

function parseMinutes(hhmmss) {
  const c1 = hhmmss.indexOf(':');
  if (c1 === -1) return -1;
  const c2 = hhmmss.indexOf(':', c1 + 1);
  const h = Number(hhmmss.slice(0, c1));
  const m = Number(c2 === -1 ? hhmmss.slice(c1 + 1) : hhmmss.slice(c1 + 1, c2));
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || m < 0 || m > 59) return -1;
  return h * 60 + m;
}

function formatClock(totalMin) {
  const wrapped = ((totalMin % 1440) + 1440) % 1440;
  const hh = String(Math.floor(wrapped / 60)).padStart(2, '0');
  const mm = String(wrapped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function formatIsoDate(yyyymmdd, fallback) {
  if (!yyyymmdd || yyyymmdd.length !== 8) return fallback;
  return `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
}

function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value));
}

function median(values) {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function collectGaps(sortedMins) {
  const gaps = [];
  for (let i = 1; i < sortedMins.length; i += 1) {
    const gap = sortedMins[i] - sortedMins[i - 1];
    if (gap > 0) gaps.push(gap);
  }
  return gaps;
}

function computeStats(rawMinutesSet) {
  const sorted = Array.from(rawMinutesSet).sort((a, b) => a - b);
  if (sorted.length === 0) return null;

  const first = formatClock(sorted[0]);
  const last = formatClock(sorted[sorted.length - 1]);
  const trips = Math.round(sorted.length);

  // Peak windows: 08:00–11:00 (480..660) and 17:00–21:00 (1020..1260).
  // Compute gaps within each contiguous window so inter-window jumps don't skew medians.
  const amPeak = [];
  const pmPeak = [];
  const earlyOff = [];
  const middayOff = [];
  const lateOff = [];

  for (const m of sorted) {
    const tod = m % 1440;
    if (tod >= 480 && tod <= 660) amPeak.push(tod);
    else if (tod >= 1020 && tod <= 1260) pmPeak.push(tod);
    else if (tod < 480) earlyOff.push(tod);
    else if (tod < 1020) middayOff.push(tod);
    else lateOff.push(tod);
  }

  const peakTrips = amPeak.length + pmPeak.length;
  const offPeakTrips = earlyOff.length + middayOff.length + lateOff.length;

  const peakGaps = [...collectGaps(amPeak), ...collectGaps(pmPeak)];
  const offPeakGaps = [
    ...collectGaps(earlyOff),
    ...collectGaps(middayOff),
    ...collectGaps(lateOff),
  ];

  const peakMin = peakTrips >= 2 && peakGaps.length > 0 ? clamp(Math.round(median(peakGaps)), 2, 120) : 0;
  const offPeakMin =
    offPeakTrips >= 2 && offPeakGaps.length > 0 ? clamp(Math.round(median(offPeakGaps)), 2, 180) : 0;

  return [first, last, peakMin, offPeakMin, trips];
}

async function readFeedInfo() {
  const fp = path.join(extractDir, 'feed_info.txt');
  if (!fs.existsSync(fp)) return { asOf: '2026-11-20', validUntil: '2027-05-19' };
  const lines = fs
    .readFileSync(fp, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.length > 0);
  if (lines.length < 2) return { asOf: '2026-11-20', validUntil: '2027-05-19' };
  const h = headerMap(lines[0]);
  const cols = parseCsvLine(lines[1]);
  return {
    asOf: formatIsoDate(cols[h.get('feed_start_date')]?.trim(), '2026-11-20'),
    validUntil: formatIsoDate(cols[h.get('feed_end_date')]?.trim(), '2027-05-19'),
  };
}

async function readRoutes() {
  const routeKeyById = new Map();
  const fp = path.join(extractDir, 'routes.txt');
  const rl = readline.createInterface({
    input: fs.createReadStream(fp, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  let h = null;
  let routeIdIdx = -1;
  let agencyIdx = -1;
  let shortNameIdx = -1;
  for await (const line of rl) {
    if (!line) continue;
    if (!h) {
      h = headerMap(line);
      routeIdIdx = h.get('route_id') ?? -1;
      agencyIdx = h.get('agency_id') ?? -1;
      shortNameIdx = h.get('route_short_name') ?? -1;
      continue;
    }
    const cols = parseCsvLine(line);
    const routeId = cols[routeIdIdx]?.trim();
    const agency = cols[agencyIdx]?.trim().toUpperCase();
    const shortName = cols[shortNameIdx]?.trim().toUpperCase();
    if (!routeId || !agency || !shortName || !AGENCY_SET.has(agency)) continue;
    routeKeyById.set(routeId, `${agency}\0${shortName}`);
  }
  return routeKeyById;
}

async function readTrips(routeKeyById) {
  const tripKeyById = new Map();
  const fp = path.join(extractDir, 'trips.txt');
  const rl = readline.createInterface({
    input: fs.createReadStream(fp, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  let h = null;
  let routeIdIdx = -1;
  let tripIdIdx = -1;
  for await (const line of rl) {
    if (!line) continue;
    if (!h) {
      h = headerMap(line);
      routeIdIdx = h.get('route_id') ?? -1;
      tripIdIdx = h.get('trip_id') ?? -1;
      continue;
    }
    const cols = parseCsvLine(line);
    const key = routeKeyById.get(cols[routeIdIdx]?.trim());
    if (!key) continue;
    const tripId = cols[tripIdIdx]?.trim();
    if (tripId) tripKeyById.set(tripId, key);
  }
  return tripKeyById;
}

async function streamStopTimes(tripKeyById) {
  const depByRouteKey = new Map();
  const fp = path.join(extractDir, 'stop_times.txt');
  const rl = readline.createInterface({
    input: fs.createReadStream(fp, { encoding: 'utf8', highWaterMark: 256 * 1024 }),
    crlfDelay: Infinity,
  });
  let h = null;
  let tripIdIdx = -1;
  let depIdx = -1;
  let arrIdx = -1;
  let seqIdx = -1;
  let rowsSeen = 0;
  let originsKept = 0;
  let over24h = 0;

  for await (const line of rl) {
    if (!line) continue;
    if (!h) {
      h = headerMap(line);
      tripIdIdx = h.get('trip_id') ?? -1;
      depIdx = h.get('departure_time') ?? -1;
      arrIdx = h.get('arrival_time') ?? -1;
      seqIdx = h.get('stop_sequence') ?? -1;
      continue;
    }
    rowsSeen += 1;
    const cols = parseCsvLine(line);
    if (cols[seqIdx]?.trim() !== '1') continue;
    const key = tripKeyById.get(cols[tripIdIdx]?.trim());
    if (!key) continue;
    const timeStr = (cols[depIdx] || cols[arrIdx] || '').trim();
    const depMin = parseMinutes(timeStr);
    if (depMin < 0) continue;
    if (depMin >= 1440) over24h += 1;
    let set = depByRouteKey.get(key);
    if (!set) {
      set = new Set();
      depByRouteKey.set(key, set);
    }
    set.add(depMin);
    originsKept += 1;
  }

  return { depByRouteKey, rowsSeen, originsKept, over24h };
}

async function main() {
  const t0 = Date.now();
  const stopTimesPath = path.join(extractDir, 'stop_times.txt');
  try {
    console.log(`Extracting GTFS files from ${zipPath}...`);
    extractNeededFiles();

    const feedInfo = await readFeedInfo();
    const routeKeyById = await readRoutes();
    console.log(`Matched route_ids across 5 agencies: ${routeKeyById.size}`);

    const tripKeyById = await readTrips(routeKeyById);
    console.log(`Matched trip_ids: ${tripKeyById.size}`);

    console.log('Streaming stop_times.txt (stop_sequence === "1")...');
    const { depByRouteKey, rowsSeen, originsKept, over24h } = await streamStopTimes(tripKeyById);
    console.log(`Streamed ${rowsSeen} rows -> kept ${originsKept} origin departures (over 24h: ${over24h})`);

    const routesOut = {};
    for (const agency of AGENCIES) routesOut[agency] = {};

    const keys = Array.from(depByRouteKey.keys()).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    for (const key of keys) {
      const sep = key.indexOf('\0');
      const agency = key.slice(0, sep);
      const shortName = key.slice(sep + 1);
      const stats = computeStats(depByRouteKey.get(key));
      if (stats) routesOut[agency][shortName] = stats;
    }

    const payload = {
      asOf: feedInfo.asOf,
      validUntil: feedInfo.validUntil,
      source: 'BLRTransit / croyla/mumbai-gtfs (MIT-0)',
      agencies: AGENCIES,
      routes: routesOut,
    };

    const json = JSON.stringify(payload);
    fs.writeFileSync(OUT_PATH, json, 'utf8');
    const gz = zlib.gzipSync(Buffer.from(json), { level: 9 });

    console.log(`\nWrote ${OUT_PATH}`);
    for (const agency of AGENCIES) {
      console.log(`  ${agency}: ${Object.keys(routesOut[agency]).length} routes`);
    }
    console.log(`Raw size: ${(Buffer.byteLength(json, 'utf8') / 1024).toFixed(1)} KB | Gzipped: ${(gz.length / 1024).toFixed(1)} KB`);
    console.log(`Done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } finally {
    if (fs.existsSync(stopTimesPath)) {
      fs.rmSync(stopTimesPath, { force: true });
      console.log(`Cleaned up ${stopTimesPath}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
