#!/usr/bin/env node
/**
 * Compiles official Mumbai Metro token fares from GTFS (reclaim.city / MMOPL /
 * MMMOCL / MMRCL / CIDCO) into a compact offline-first `public/metro-fares.json`.
 *
 * Usage:
 *   node scripts/build-metro-fares.mjs <path-to-extracted-gtfs-dir>
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const gtfsDir = process.argv[2];
if (!gtfsDir || !fs.existsSync(gtfsDir)) {
  console.error('Usage: node scripts/build-metro-fares.mjs <gtfs-dir>');
  process.exit(1);
}

const ROOT = path.resolve(import.meta.dirname, '..');
const NETWORK_PATH = path.join(ROOT, 'src', 'data', 'network.json');
const OUT_PATH = path.join(ROOT, 'public', 'metro-fares.json');

/** Minimal RFC-4180 CSV parser handling quoted fields with commas/quotes. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.length > 1 || row[0] !== '') rows.push(row);
  }
  const [header, ...body] = rows;
  if (!header) return [];
  header[0] = header[0].replace(/^\uFEFF/, '');
  return body.map((cols) => {
    const obj = {};
    for (let i = 0; i < header.length; i++) obj[header[i]] = cols[i] ?? '';
    return obj;
  });
}

function readGtfs(name) {
  const fp = path.join(gtfsDir, name);
  if (!fs.existsSync(fp)) return [];
  return parseCsv(fs.readFileSync(fp, 'utf8'));
}

function norm(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/@(mmopl|mmmocl|mmrcl|cidco)$/i, '')
    .replace(/[^a-z0-9]/g, '');
}

function stripAgency(s) {
  return String(s ?? '').replace(/@(mmopl|mmmocl|mmrcl|cidco)$/i, '');
}

function haversineM(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const AGENCY_LINES = {
  mmopl: ['L1'],
  mmmocl: ['L2A', 'L2B', 'L7', 'L9'],
  mmrcl: ['L3'],
  cidco: ['NM1'],
};

const MAX_FALLBACK_M = 800;

const network = JSON.parse(fs.readFileSync(NETWORK_PATH, 'utf8'));
const stationById = new Map(network.stations.map((s) => [s.id, s]));
const metroStationsByLine = new Map();
const allMetroStations = [];
const seenMetro = new Set();

for (const line of network.lines) {
  if (line.kind !== 'metro') continue;
  const list = [];
  for (const sid of line.stations) {
    const st = stationById.get(sid);
    if (!st) continue;
    list.push(st);
    if (!seenMetro.has(sid)) {
      seenMetro.add(sid);
      allMetroStations.push(st);
    }
  }
  metroStationsByLine.set(line.id, list);
}

function poolForAgency(agencyId) {
  const lineIds = AGENCY_LINES[agencyId];
  if (!lineIds) return allMetroStations;
  const out = [];
  const seen = new Set();
  for (const lid of lineIds) {
    for (const st of metroStationsByLine.get(lid) ?? []) {
      if (!seen.has(st.id)) {
        seen.add(st.id);
        out.push(st);
      }
    }
  }
  return out;
}

// Parse GTFS files
const fareAttrs = readGtfs('fare_attributes.txt');
const fareRules = readGtfs('fare_rules.txt');
const stops = readGtfs('stops.txt');

const farePriceById = new Map();
const fareAgencyById = new Map();
for (const row of fareAttrs) {
  const id = row.fare_id?.trim();
  const price = Math.round(Number(row.price));
  if (!id || !Number.isFinite(price)) continue;
  farePriceById.set(id, price);
  fareAgencyById.set(id, (row.agency_id || id.split('_')[0] || '').trim().toLowerCase());
}

// Index GTFS stops by zone_id (preferring platform stops with location_type !== '1')
const stopsByZone = new Map();
for (const row of stops) {
  const zoneId = row.zone_id?.trim();
  if (!zoneId) continue;
  const lat = Number(row.stop_lat);
  const lng = Number(row.stop_lon);
  const entry = {
    stopId: row.stop_id?.trim() ?? '',
    stopName: row.stop_name?.trim() ?? '',
    zoneId,
    lat: Number.isFinite(lat) ? lat : null,
    lng: Number.isFinite(lng) ? lng : null,
    locationType: row.location_type?.trim() ?? '0',
  };
  if (!stopsByZone.has(zoneId)) stopsByZone.set(zoneId, []);
  stopsByZone.get(zoneId).push(entry);
}

// Also infer operator suffix from zone_id when matching
function matchZoneToStation(zoneId, agencyId) {
  const pool = poolForAgency(agencyId);
  const candidates = stopsByZone.get(zoneId) ?? [];
  const baseZone = norm(stripAgency(zoneId));

  // 1) Exact normalized zone_id vs station name or station id (without prefix)
  const byIdOrName = pool.filter((st) => {
    const sidBody = norm(st.id.replace(/^(m[0-9a-z]+|n1)_/, ''));
    return norm(st.name) === baseZone || sidBody === baseZone;
  });
  if (byIdOrName.length === 1) return { station: byIdOrName[0], method: 'id' };
  if (byIdOrName.length > 1 && candidates.length > 0 && candidates[0].lat !== null) {
    let best = byIdOrName[0];
    let bestD = Infinity;
    for (const st of byIdOrName) {
      const d = haversineM(candidates[0].lat, candidates[0].lng, st.lat, st.lng);
      if (d < bestD) {
        bestD = d;
        best = st;
      }
    }
    return { station: best, method: 'id+geo' };
  }

  // 2) Exact normalized stop_name match
  for (const c of candidates) {
    const nName = norm(c.stopName);
    if (!nName) continue;
    const byName = pool.filter((st) => norm(st.name) === nName);
    if (byName.length === 1) return { station: byName[0], method: 'name' };
  }

  // 3) Haversine <= 800m fallback within operator's station pool
  let best = null;
  let bestDist = Infinity;
  for (const c of candidates) {
    if (c.lat === null || c.lng === null) continue;
    for (const st of pool) {
      const d = haversineM(c.lat, c.lng, st.lat, st.lng);
      if (d < bestDist) {
        bestDist = d;
        best = st;
      }
    }
  }
  if (best && bestDist <= MAX_FALLBACK_M) {
    return { station: best, method: `geo:${Math.round(bestDist)}m` };
  }

  return null;
}

// Gather unique (agency, zone) pairs appearing in fare_rules
const zoneKeyToStation = new Map();
const unmatched = [];
let geoFallbackCount = 0;

const neededZones = new Set();
for (const row of fareRules) {
  const fid = row.fare_id?.trim();
  const origin = row.origin_id?.trim();
  const dest = row.destination_id?.trim();
  const agency = fareAgencyById.get(fid);
  if (!fid || !origin || !dest || !agency) continue;
  neededZones.add(`${agency}|${origin}`);
  neededZones.add(`${agency}|${dest}`);
}

for (const key of [...neededZones].sort()) {
  const [agency, zoneId] = key.split('|');
  const match = matchZoneToStation(zoneId, agency);
  if (match) {
    zoneKeyToStation.set(key, match.station.id);
    if (match.method.startsWith('geo:')) {
      geoFallbackCount++;
      console.log(`  [geo] ${agency}:${zoneId} -> ${match.station.id} (${match.station.name}, ${match.method})`);
    }
  } else {
    unmatched.push(key);
  }
}

// Build compact symmetric fare table
const stationSet = new Set();
const fareSet = new Set();
const rawPairs = new Map();
let conflictCount = 0;

for (const row of fareRules) {
  const fid = row.fare_id?.trim();
  const origin = row.origin_id?.trim();
  const dest = row.destination_id?.trim();
  const price = farePriceById.get(fid);
  const agency = fareAgencyById.get(fid);
  if (!fid || !origin || !dest || price === undefined || !agency) continue;

  const fromId = zoneKeyToStation.get(`${agency}|${origin}`);
  const toId = zoneKeyToStation.get(`${agency}|${dest}`);
  if (!fromId || !toId || fromId === toId) continue;

  const [a, b] = fromId < toId ? [fromId, toId] : [toId, fromId];
  const pairKey = `${a}|${b}`;
  if (rawPairs.has(pairKey) && rawPairs.get(pairKey) !== price) {
    conflictCount++;
    console.warn(`Conflict for ${pairKey}: keeping ${rawPairs.get(pairKey)} vs ${price} (${agency})`);
    continue;
  }
  rawPairs.set(pairKey, price);
  stationSet.add(a);
  stationSet.add(b);
  fareSet.add(price);
}

const stations = [...stationSet].sort();
const stationIdx = new Map(stations.map((id, i) => [id, i]));
const fares = [...fareSet].sort((a, b) => a - b);
const fareIdx = new Map(fares.map((v, i) => [v, i]));

const pairs = {};
const sortedEntries = [...rawPairs.entries()]
  .map(([k, price]) => {
    const [a, b] = k.split('|');
    const ia = stationIdx.get(a);
    const ib = stationIdx.get(b);
    const [minI, maxI] = ia < ib ? [ia, ib] : [ib, ia];
    return [minI, maxI, fareIdx.get(price)];
  })
  .sort((x, y) => x[0] - y[0] || x[1] - y[1]);

for (const [minI, maxI, fi] of sortedEntries) {
  pairs[`${minI}:${maxI}`] = fi;
}

const output = {
  asOf: '2026-12-07',
  source: 'reclaim.city / MMOPL / MMMOCL / MMRCL / CIDCO',
  stations,
  fares,
  pairs,
};

const json = JSON.stringify(output);
fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
fs.writeFileSync(OUT_PATH, json, 'utf8');

const rawBytes = Buffer.byteLength(json, 'utf8');
const gzipBytes = zlib.gzipSync(json, { level: 9 }).length;

const matchedCount = zoneKeyToStation.size;
const totalZones = neededZones.size;
const pct = totalZones > 0 ? ((matchedCount / totalZones) * 100).toFixed(1) : '0.0';

console.log(`\nMetro fare compilation complete:`);
console.log(`  Zones matched : ${matchedCount}/${totalZones} (${pct}%, ${geoFallbackCount} via haversine <= ${MAX_FALLBACK_M}m)`);
if (unmatched.length > 0) {
  console.log(`  Unmatched     : ${unmatched.join(', ')}`);
}
if (conflictCount > 0) {
  console.log(`  Conflicts     : ${conflictCount}`);
}
console.log(`  Stations      : ${stations.length}`);
console.log(`  Unique fares  : ${JSON.stringify(fares)}`);
console.log(`  Exact pairs   : ${Object.keys(pairs).length}`);
console.log(`  Output        : ${OUT_PATH}`);
console.log(`  Size          : ${(rawBytes / 1024).toFixed(2)} KB raw / ${(gzipBytes / 1024).toFixed(2)} KB gzip`);
