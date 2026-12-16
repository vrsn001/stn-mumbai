import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const OUT_PATH = path.join(ROOT, 'src', 'data', 'network.json');

const rad = (deg) => (deg * Math.PI) / 180;
function hav(lat1, lng1, lat2, lng2) {
  const p = rad(lat2 - lat1);
  const q = rad(lng2 - lng1);
  const h =
    Math.sin(p / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(q / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(h));
}

const html = execFileSync('git', ['show', 'main:index.html'], {
  cwd: ROOT,
  encoding: 'utf8',
});
const match = html.match(/const D=(\{[\s\S]*?\});/);
if (!match) {
  throw new Error('Could not locate baseline `const D = ...` in git main:index.html');
}
const raw = JSON.parse(match[1]);

const stationMap = new Map();
for (const [id, [name, lat, lng, flag]] of Object.entries(raw.S)) {
  stationMap.set(id, {
    id,
    name,
    lat,
    lng,
    verified: flag === 1 ? 'datameet' : 'approx',
    mx: 0,
    my: 0,
  });
}

// Dec 2026: Line 2B Chembur extension (Aug 2026) + Line 4 Phase 1 (Thane Green Line)
const EXTRA_STATIONS = [
  { id: 'm2b_chembur', name: 'Chembur', lat: 19.0545, lng: 72.893 },
  { id: 'm4_cadburyjunction', name: 'Cadbury Junction', lat: 19.206, lng: 72.97 },
  { id: 'm4_majiwada', name: 'Majiwada', lat: 19.211, lng: 72.976 },
  { id: 'm4_kapurbawdi', name: 'Kapurbawdi', lat: 19.224, lng: 72.977 },
  { id: 'm4_manpada', name: 'Manpada', lat: 19.231, lng: 72.977 },
  { id: 'm4_tikujiniwadi', name: 'Tikuji-ni-wadi', lat: 19.238, lng: 72.975 },
  { id: 'm4_dongripada', name: 'Dongripada', lat: 19.25, lng: 72.973 },
  { id: 'm4_vijaygarden', name: 'Vijay Garden', lat: 19.259, lng: 72.97 },
  { id: 'm4_kasarvadavali', name: 'Kasarvadavali', lat: 19.267, lng: 72.967 },
  { id: 'm4_gowniwada', name: 'Gowniwada', lat: 19.277, lng: 72.958 },
  { id: 'm4_gaimukh', name: 'Gaimukh', lat: 19.284, lng: 72.947 },
];

for (const st of EXTRA_STATIONS) {
  stationMap.set(st.id, {
    ...st,
    verified: 'approx',
    mx: 0,
    my: 0,
  });
}

const FAST_STOPS = {
  WR: [
    'r_churchgate',
    'r_mumbaicentral',
    'r_dadar',
    'r_bandra',
    'r_andheri',
    'r_borivali',
    'r_bhayandar',
    'r_vasairoad',
    'r_virar',
    'r_vaitarna',
    'r_saphale',
    'r_kelveroad',
    'r_palghar',
    'r_umroli',
    'r_boisar',
    'r_vangaon',
    'r_dahanuroad',
  ],
  CR: [
    'r_csmt',
    'r_byculla',
    'r_dadar',
    'r_kurla',
    'r_ghatkopar',
    'r_mulund',
    'r_thane',
    'r_dombivli',
    'r_kalyan',
  ],
};

const lines = [];
for (const [id, code, rawName, color, kind, avgSpeedKmh, rawStations, ug, rawNote] of raw.L) {
  let name = rawName;
  let stations = [...rawStations];
  let status = 'live';
  let statusNote = rawNote ? String(rawNote) : undefined;

  if (id === 'L2B') {
    name = 'Yellow Line 2B · Chembur–Mandale';
    stations = [
      'm2b_chembur',
      'm2b_diamondgarden',
      'm2b_shivajichowk',
      'm2b_bsnlmetro',
      'm2b_mankhurd',
      'm2b_mandale',
    ];
    status = 'partial';
    statusNote = 'Phase 1 · Chembur–Mandale';
  } else if (id === 'L9') {
    status = 'partial';
    statusNote = 'Phase 1 · Dahisar E–Kashigaon';
  } else if (id === 'MONO') {
    status = 'suspended';
    statusNote = 'Service temporarily suspended pending safety clearance';
  }

  const lineDef = {
    id,
    code,
    family: `${code}|${color}`,
    name,
    color,
    kind,
    avgSpeedKmh,
    ...(id === 'WR' || id === 'CR'
      ? { fastSpeedKmh: 52, fastStops: FAST_STOPS[id] }
      : id === 'CRK' || id === 'CRX'
        ? { fastSpeedKmh: 52, fastStops: [...stations] }
        : {}),
    underground: Boolean(ug),
    status,
    ...(statusNote ? { statusNote } : {}),
    stations,
  };

  lines.push(lineDef);

  if (id === 'L3') {
    lines.push({
      id: 'L4',
      code: '4',
      family: '4|#2e7d32',
      name: 'Green Line 4 · Cadbury Jn–Gaimukh',
      color: '#2e7d32',
      kind: 'metro',
      avgSpeedKmh: 33,
      underground: false,
      status: 'upcoming',
      statusNote: 'Trial runs · awaiting CMRS',
      stations: [
        'm4_cadburyjunction',
        'm4_majiwada',
        'm4_kapurbawdi',
        'm4_manpada',
        'm4_tikujiniwadi',
        'm4_dongripada',
        'm4_vijaygarden',
        'm4_kasarvadavali',
        'm4_gowniwada',
        'm4_gaimukh',
      ],
    });
  }
}

const transferKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const transferMap = new Map();

for (const [from, to] of raw.W) {
  const sa = stationMap.get(from);
  const sb = stationMap.get(to);
  if (!sa || !sb) continue;
  const distM = hav(sa.lat, sa.lng, sb.lat, sb.lng);
  const walkMin = Math.max(2, Math.round((distM * 1.25) / 80 + 2));
  transferMap.set(transferKey(from, to), { from, to, walkMin });
}

const DEC_2026_TRANSFERS = [
  { from: 'r_parel', to: 'r_prabhadevi', walkMin: 3, note: 'FOB to Prabhadevi' },
  { from: 'r_kingscircle', to: 'r_matunga', walkMin: 6, note: 'Walk via Matunga E' },
  { from: 'r_kingscircle', to: 'r_matungaroad', walkMin: 7, note: 'Walk via Matunga W' },
  { from: 'n1_utsavchowk', to: 'r_kharghar', walkMin: 12, note: 'Walk / feeder to Kharghar' },
  { from: 'm2b_chembur', to: 'r_chembur', walkMin: 2, note: 'Chembur interchange' },
  { from: 'm2b_chembur', to: 'mo_chembur', walkMin: 2, note: 'Chembur Monorail interchange' },
];

for (const t of DEC_2026_TRANSFERS) {
  transferMap.set(transferKey(t.from, t.to), t);
}

const data = {
  stations: [...stationMap.values()],
  lines,
  transfers: [...transferMap.values()],
};

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
fs.writeFileSync(OUT_PATH, JSON.stringify(data, null, 2) + '\n', 'utf8');

const counts = data.stations.reduce(
  (acc, s) => {
    acc[s.verified] = (acc[s.verified] || 0) + 1;
    return acc;
  },
  {},
);
console.log(
  `Extracted ${data.stations.length} stations (${JSON.stringify(counts)}), ${data.lines.length} lines, ${data.transfers.length} transfers -> ${OUT_PATH}`,
);
