#!/usr/bin/env node
/**
 * Compiles TracksideTransport / reclaim.city Mumbai Suburban Rail GTFS (ODbL 1.0)
 * into a compact offline-first `public/rail-timetable.json` with:
 * - Real 5-digit EMU train numbers
 * - Exact minute-by-minute departure times
 * - Day-of-week calendars (Mon..Sun 7-bit mask)
 * - AC local & Fast/Slow flags
 * - Exact headsigns ("Virar", "Borivali", "CSMT", "Panvel", "Goregaon"...)
 *
 * Usage:
 *   node scripts/build-rail-timetable.mjs <path-to-extracted-gtfs-dir>
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const gtfsDir = process.argv[2];
if (!gtfsDir || !fs.existsSync(gtfsDir)) {
  console.error('Usage: node scripts/build-rail-timetable.mjs <gtfs-dir>');
  process.exit(1);
}

const ROOT = path.resolve(import.meta.dirname, '..');
const NETWORK_PATH = path.join(ROOT, 'src', 'data', 'network.json');
const OUT_PATH = path.join(ROOT, 'public', 'rail-timetable.json');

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
  // Strip BOM if present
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

function parseMinutes(hhmmss) {
  const parts = hhmmss.split(':');
  if (parts.length < 2) return -1;
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return -1;
  return h * 60 + m;
}

function norm(s) {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

const ALIAS_MAP = new Map([
  ['csmt', 'r_csmt'],
  ['mumbaicsmt', 'r_csmt'],
  ['chhatrapatishivajimaharajterminus', 'r_csmt'],
  ['cbdbelapur', 'r_belapur'],
  ['belapurcbd', 'r_belapur'],
  ['elphinstoneroad', 'r_prabhadevi'],
  ['lowerparel', 'r_lowerparel'],
  ['mumbaicentral', 'r_mumbaicentral'],
  ['mumbaicentrallocal', 'r_mumbaicentral'],
  ['rammandir', 'r_rammandir'],
  ['vadalaroad', 'r_wadalaroad'],
  ['wadalaroad', 'r_wadalaroad'],
  ['kings circle', 'r_kingscircle'],
  ['kingscircle', 'r_kingscircle'],
  ['miraroad', 'r_miraroad'],
  ['vasairoad', 'r_vasairoad'],
  ['nalasopara', 'r_nallasopara'],
  ['nallasopara', 'r_nallasopara'],
  ['sanpada', 'r_sanpada'],
  ['seawoodsdarave', 'r_seawoods'],
  ['seawoodsdaravekarave', 'r_seawoods'],
  ['nerul', 'r_nerul'],
  ['kharghar', 'r_kharghar'],
  ['mansarovar', 'r_mansarovar'],
  ['khandeshwar', 'r_khandeshwar'],
  ['panvel', 'r_panvel'],
  ['turbhe', 'r_turbhe'],
  ['vashi', 'r_vashi'],
  ['juinagar', 'r_juinagar'],
  ['koparkhairane', 'r_koparkhairane'],
  ['ghansoli', 'r_ghansoli'],
  ['rabale', 'r_rabale'],
  ['airoli', 'r_airoli'],
  ['dighagaon', 'r_dighagaon'],
  ['digha', 'r_dighagaon'],
  ['bamandongri', 'r_bamandongri'],
  ['kharkopar', 'r_kharkopar'],
  ['gavhan', 'r_gavhan'],
  ['nhavasheva', 'r_nhavasheva'],
  ['dronagiri', 'r_dronagiri'],
  ['uran', 'r_uran'],
  ['ulwe', 'r_bamandongri'],
  ['shekhari', 'r_shekhari'],
  ['navakhar', 'r_navakhar'],
  ['kurla', 'r_kurla'],
  ['gtbnagar', 'r_gtbnagar'],
  ['guruteghbahadurnagar', 'r_gtbnagar'],
  ['dockyardroad', 'r_dockyard'],
  ['sandhurstroad', 'r_sandhurst'],
  ['cotton green', 'r_cottongreen'],
  ['reayroad', 'r_reayroad'],
  ['masjid', 'r_masjid'],
  ['byculla', 'r_byculla'],
  ['chinchpokli', 'r_chinchpokli'],
  ['curreyroad', 'r_curreyroad'],
  ['parel', 'r_parel'],
  ['dadar', 'r_dadar'],
  ['matunga', 'r_matunga'],
  ['matungaroad', 'r_matungaroad'],
  ['sion', 'r_sion'],
  ['mahimjunction', 'r_mahim'],
  ['mahim', 'r_mahim'],
  ['bandra', 'r_bandra'],
  ['kharroad', 'r_kharroad'],
  ['santacruz', 'r_santacruz'],
  ['vileparle', 'r_vileparle'],
  ['andheri', 'r_andheri'],
  ['jogeshwari', 'r_jogeshwari'],
  ['goregaon', 'r_goregaon'],
  ['malad', 'r_malad'],
  ['kandivli', 'r_kandivali'],
  ['kandivali', 'r_kandivali'],
  ['borivali', 'r_borivali'],
  ['dahisar', 'r_dahisar'],
  ['bhayandar', 'r_bhayandar'],
  ['naigaon', 'r_naigaon'],
  ['virar', 'r_virar'],
  ['vaitarna', 'r_vaitarna'],
  ['saphale', 'r_saphale'],
  ['kelveroad', 'r_kelveroad'],
  ['palghar', 'r_palghar'],
  ['umroli', 'r_umroli'],
  ['boisar', 'r_boisar'],
  ['vangaon', 'r_vangaon'],
  ['dahanuroad', 'r_dahanuroad'],
  ['vidyavihar', 'r_vidyavihar'],
  ['ghatkopar', 'r_ghatkopar'],
  ['vikhroli', 'r_vikhroli'],
  ['kanjurmarg', 'r_kanjurmarg'],
  ['bhandup', 'r_bhandup'],
  ['nahur', 'r_nahur'],
  ['mulund', 'r_mulund'],
  ['thane', 'r_thane'],
  ['kalwa', 'r_kalwa'],
  ['mumbra', 'r_mumbra'],
  ['diva', 'r_diva'],
  ['kopar', 'r_kopar'],
  ['dombivli', 'r_dombivli'],
  ['thakurli', 'r_thakurli'],
  ['kalyan', 'r_kalyan'],
  ['vitthalwadi', 'r_vitthalwadi'],
  ['ulhasnagar', 'r_ulhasnagar'],
  ['ambarnath', 'r_ambarnath'],
  ['badlapur', 'r_badlapur'],
  ['vangani', 'r_vangani'],
  ['shelu', 'r_shelu'],
  ['neral', 'r_neral'],
  ['bhivpuriroad', 'r_bhivpuri'],
  ['karjat', 'r_karjat'],
  ['palasdhari', 'r_palasdari'],
  ['kelavli', 'r_kelavali'],
  ['dolavli', 'r_dolavali'],
  ['lowjee', 'r_lowjee'],
  ['khopoli', 'r_khopoli'],
  ['shahad', 'r_shahad'],
  ['ambivli', 'r_ambivli'],
  ['titwala', 'r_titwala'],
  ['khadavli', 'r_khadavli'],
  ['vasind', 'r_vasind'],
  ['asangaon', 'r_asangaon'],
  ['atgaon', 'r_atgaon'],
  ['thansit', 'r_thansit'],
  ['khardi', 'r_khardi'],
  ['umbermali', 'r_umbermali'],
  ['kasara', 'r_kasara'],
  ['chunabhatti', 'r_chunabhatti'],
  ['tilaknagar', 'r_tilaknagar'],
  ['chembur', 'r_chembur'],
  ['govandi', 'r_govandi'],
  ['mankhurd', 'r_mankhurd'],
  ['charniroad', 'r_charniroad'],
  ['grantroad', 'r_grantroad'],
  ['mahalaxmi', 'r_mahalaxmi'],
  ['mahalakshmi', 'r_mahalaxmi'],
  ['marinel ines', 'r_marinel ines'],
  ['marinelines', 'r_marinelines'],
  ['churchgate', 'r_churchgate'],
]);

function haversineM(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLng = (lng2 - lng1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const net = JSON.parse(fs.readFileSync(NETWORK_PATH, 'utf8'));
const RAIL_LINES = ['WR', 'CR', 'CRK', 'CRX', 'HR', 'HRW', 'THR', 'THR2', 'UR'];
const lineById = new Map(net.lines.filter((l) => RAIL_LINES.includes(l.id)).map((l) => [l.id, l]));
const railStationIds = new Set();
for (const l of lineById.values()) for (const sid of l.stations) railStationIds.add(sid);
const railStations = net.stations.filter((s) => railStationIds.has(s.id));
const byNormName = new Map(railStations.map((s) => [norm(s.name), s.id]));
const stIdSet = new Set(railStations.map((s) => s.id));

// Build fast station-index lookup per line for direction + fast/slow detection
const lineOrder = new Map();
for (const [lid, l] of lineById) {
  lineOrder.set(lid, new Map(l.stations.map((s, i) => [s, i])));
}

const gtfsStops = readGtfs('stops.txt');
const gtfsToStn = new Map();
const unmapped = [];
for (const st of gtfsStops) {
  const k = norm(st.stop_name);
  let target = byNormName.get(k) ?? ALIAS_MAP.get(k) ?? null;
  if (target && !stIdSet.has(target)) target = null;
  if (!target) {
    const lat = Number(st.stop_lat);
    const lng = Number(st.stop_lon);
    let best = null;
    let bestD = 1200;
    for (const s of railStations) {
      const d = haversineM(lat, lng, s.lat, s.lng);
      if (d < bestD) {
        bestD = d;
        best = s.id;
      }
    }
    target = best;
  }
  if (target) gtfsToStn.set(st.stop_id, target);
  else unmapped.push(`${st.stop_id}:${st.stop_name}`);
}

const feedInfo = readGtfs('feed_info.txt')[0] ?? {};
const calendarRows = readGtfs('calendar.txt');
const serviceMask = new Map();
for (const c of calendarRows) {
  let mask = 0;
  if (c.monday === '1') mask |= 1 << 0;
  if (c.tuesday === '1') mask |= 1 << 1;
  if (c.wednesday === '1') mask |= 1 << 2;
  if (c.thursday === '1') mask |= 1 << 3;
  if (c.friday === '1') mask |= 1 << 4;
  if (c.saturday === '1') mask |= 1 << 5;
  if (c.sunday === '1') mask |= 1 << 6;
  serviceMask.set(c.service_id, mask);
}

const ROUTE_TO_LINE = new Map([
  ['WR_WESTERN', { lineId: 'WR', ac: false }],
  ['WR_WESTERN_AC', { lineId: 'WR', ac: true }],
  ['CR_CENTRAL', { lineId: 'CR', ac: false }],
  ['CR_CENTRAL_AC', { lineId: 'CR', ac: true }],
  ['CR_HARBOUR', { lineId: 'HR', ac: false }],
  ['CR_HARBOUR_AC', { lineId: 'HR', ac: true }],
  ['CR_TRANSHARBOUR', { lineId: 'THR', ac: false }],
  ['CR_PORT', { lineId: 'UR', ac: false }],
]);

const tripsRaw = readGtfs('trips.txt');
const tripMeta = new Map();
for (const t of tripsRaw) {
  const rm = ROUTE_TO_LINE.get(t.route_id);
  if (!rm) continue;
  const mask = serviceMask.get(t.service_id) ?? 127;
  tripMeta.set(t.trip_id, {
    trainNo: t.trip_short_name || t.trip_id,
    lineId: rm.lineId,
    ac: rm.ac,
    headsign: t.trip_headsign || '',
    dayMask: mask,
    stops: [],
  });
}

const stopTimesRaw = readGtfs('stop_times.txt');
for (const st of stopTimesRaw) {
  const tm = tripMeta.get(st.trip_id);
  if (!tm) continue;
  const sid = gtfsToStn.get(st.stop_id);
  if (!sid) continue;
  const dep = parseMinutes(st.departure_time || st.arrival_time);
  const seq = Number(st.stop_sequence);
  if (dep < 0 || !Number.isFinite(seq)) continue;
  tm.stops.push({ seq, sid, dep });
}

// Compact dictionary indices
const outLines = ['WR', 'CR', 'HR', 'THR', 'UR'];
const lineIdxMap = new Map(outLines.map((id, i) => [id, i]));
const outStations = [];
const stIdxMap = new Map();
const getStIdx = (sid) => {
  if (stIdxMap.has(sid)) return stIdxMap.get(sid);
  const i = outStations.length;
  outStations.push(sid);
  stIdxMap.set(sid, i);
  return i;
};
const outHeadsigns = [];
const hsIdxMap = new Map();
const getHsIdx = (h) => {
  if (hsIdxMap.has(h)) return hsIdxMap.get(h);
  const i = outHeadsigns.length;
  outHeadsigns.push(h);
  hsIdxMap.set(h, i);
  return i;
};

// Re-classify CR branches (`CRK`/`CRX`) and HR branch (`HRW`) when stops hit them cleanly,
// and detect Fast trains by checking skipped stops on the primary corridor order.
function detectFastAndDir(stops, lineId) {
  const ord = lineOrder.get(lineId);
  if (!ord) return { fast: false, dir: 1, matchedCount: 0 };
  const indices = stops.map((s) => ord.get(s.sid)).filter((x) => x !== undefined);
  if (indices.length < 2) return { fast: false, dir: 1, matchedCount: indices.length };
  const first = indices[0];
  const last = indices[indices.length - 1];
  const dir = last >= first ? 1 : -1;
  const span = Math.abs(last - first) + 1;
  // Fast if it skips >= 2 stations along the main corridor (avoids false positives on 1-stop gaps)
  const unique = new Set(indices).size;
  const fast = span - unique >= 2;
  return { fast, dir, matchedCount: indices.length };
}

const outTrips = [];
let fastCount = 0;
let acCount = 0;
for (const tm of tripMeta.values()) {
  if (tm.stops.length < 2) continue;
  tm.stops.sort((a, b) => a.seq - b.seq);
  const { fast, dir } = detectFastAndDir(tm.stops, tm.lineId);
  const flags = (fast ? 1 : 0) | (tm.ac ? 2 : 0);
  if (fast) fastCount++;
  if (tm.ac) acCount++;
  // Delta-encode times after the first stop to shave bundle size
  const flat = [];
  let prevDep = 0;
  for (let i = 0; i < tm.stops.length; i++) {
    const { sid, dep } = tm.stops[i];
    flat.push(getStIdx(sid));
    if (i === 0) {
      flat.push(dep);
      prevDep = dep;
    } else {
      flat.push(dep - prevDep);
      prevDep = dep;
    }
  }
  outTrips.push([
    tm.trainNo,
    lineIdxMap.get(tm.lineId),
    getHsIdx(tm.headsign),
    tm.dayMask,
    flags,
    dir,
    flat,
  ]);
}

// Sort by first stop departure for predictable ordering
outTrips.sort((a, b) => a[6][1] - b[6][1]);

const payload = {
  asOf: feedInfo.feed_start_date
    ? `${feedInfo.feed_start_date.slice(0, 4)}-${feedInfo.feed_start_date.slice(4, 6)}-${feedInfo.feed_start_date.slice(6, 8)}`
    : '2026-11-28',
  validUntil: feedInfo.feed_end_date
    ? `${feedInfo.feed_end_date.slice(0, 4)}-${feedInfo.feed_end_date.slice(4, 6)}-${feedInfo.feed_end_date.slice(6, 8)}`
    : '2027-05-31',
  source: 'TracksideTransport / reclaim.city (ODbL 1.0)',
  lines: outLines,
  stations: outStations,
  headsigns: outHeadsigns,
  trips: outTrips,
};

const json = JSON.stringify(payload);
fs.writeFileSync(OUT_PATH, json, 'utf8');
const gz = zlib.gzipSync(Buffer.from(json), { level: 9 });
console.log(`Mapped GTFS stops: ${gtfsToStn.size}/${gtfsStops.length}`);
if (unmapped.length) console.log('Unmapped:', unmapped.join(', '));
console.log(`Trips: ${outTrips.length} (Fast: ${fastCount}, AC: ${acCount})`);
console.log(`Stations used: ${outStations.length}, Headsigns: ${outHeadsigns.length}`);
console.log(`Wrote ${OUT_PATH}`);
console.log(`Raw size: ${(json.length / 1024).toFixed(1)} KB | Gzipped: ${(gz.length / 1024).toFixed(1)} KB`);
