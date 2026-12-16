import fs from 'node:fs';
import path from 'node:path';

const NETWORK_PATH = path.join(process.cwd(), 'src', 'data', 'network.json');
const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

const rad = (deg) => (deg * Math.PI) / 180;
function hav(lat1, lng1, lat2, lng2) {
  const p = rad(lat2 - lat1);
  const q = rad(lng2 - lng1);
  const h =
    Math.sin(p / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(q / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(h));
}

function normName(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\(([^)]*)\)/g, ' $1 ')
    .replace(/['’`.-]/g, ' ')
    .replace(/\b(metro station|railway station|monorail station|station|metro)\b/g, ' ')
    .replace(/\be\b/g, 'east')
    .replace(/\bw\b/g, 'west')
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}

const ALIASES = {
  r_belapur: ['cbdbelapur', 'belapurcbd', 'belapur'],
  r_manasarovar: ['mansarovar', 'manasarovar'],
  r_seawoods: ['seawoodsdarave', 'seawoods'],
  r_bamandongri: ['bamandongri'],
  r_koparkhairane: ['koparkhairne', 'koparkhairane'],
  r_wadalaroad: ['vadalaroad', 'wadalaroad'],
  r_gtbnagar: ['guruteghbahadurnagar', 'gtbnagar'],
  m1_andheri: ['andheril1', 'andherim1', 'andheri'],
  m1_westernexpresshighway: ['westernexpresshighway', 'weh'],
  m1_chakalajbnagar: ['chakalajbnagar', 'chakala'],
  m2a_pahadieksar: ['shimpoli', 'pahadieksar'],
  m2a_pahadigoregaon: ['bangurnagar', 'pahadigoregaon'],
  m2a_valnai: ['valnaimeethchowky', 'valnai'],
  m2a_mandapeshwar: ['mandapeshwariccolony', 'mandapeshwar'],
  m2a_kandarpada: ['rushisankul', 'kandarpada'],
  m2b_bsnlmetro: ['deonar', 'bsnlmetro'],
  m2b_shivajichowk: ['shivajichowkchembur', 'shivajichowk'],
  m3_bkc: ['bandrakurlacomplexbkc', 'bandrakurlacomplex', 'bkc'],
  m3_csmiat1: ['csmiadomestic', 'csmiat1', 'terminal1'],
  m3_csmiat2: ['csmiainternationalt2', 'csmiat2', 'csmiaairportterminal2', 'terminal2'],
  m3_vidyanagari: ['bandracolony', 'vidyanagari'],
  m3_mumbaicentral: ['jagannathshankarshethmetro', 'jagannathshankarsheth', 'mumbaicentral'],
  m3_csmt: ['chhatrapatishivajimaharajterminus', 'csmt'],
  m3_siddhivinayak: ['siddhivinayaktemple', 'siddhivinayak'],
  m3_shitaladevimandir: ['shitaladevimandir', 'sheetaladevimandir'],
  m4_tikujiniwadi: ['tikujiniwadi'],
  m4_kasarvadavali: ['kasarvadavli', 'kasarvadavali'],
  m7_poisar: ['mahindramahindra', 'poisar'],
  m9_pandurangwadi: ['penkarpadagaon', 'penkarpada', 'pandurangwadi'],
  n1_belapurterminal: ['cbdbelapur', 'belapurterminal', 'belapur'],
  n1_sector7belapur: ['rbicolony', 'sector7belapur'],
  n1_sciencepark: ['belpada', 'sciencepark'],
  n1_sector11kharghar: ['kendriyavihar', 'sector11kharghar'],
  n1_sector14kharghar: ['khargharvillage', 'khargarvillage', 'sector14kharghar'],
  n1_pethapada: ['pethpada', 'pethapada'],
  n1_sector34kharghar: ['sector34', 'sector34kharghar'],
  mo_gtbnagar: ['guruteghbahadurnagar', 'gtbnagar'],
  mo_vnpuravmarg: ['vnprcmargjunction', 'vnpuravmarg'],
  mo_fertilisertownship: ['fertilizertownship', 'fertilisertownship'],
  mo_santgadgemaharajchowk: ['santgadgemaharajchowk', 'jacobcircle'],
};

const LINE_REL_HINT = {
  L1: /line 1\b.*(versova|ghatkopar)/i,
  L2A: /line 2\b.*(dahisar|andheri)/i,
  L2B: /line 2b\b/i,
  L3: /line 3\b/i,
  L4: /green line/i,
  L7: /line 7\b/i,
  L9: /line 9\b/i,
  NM1: /pendhar|belapur/i,
  UR: /nerul.*uran/i,
};

async function queryOverpass(query) {
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    for (const url of OVERPASS_MIRRORS) {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 50000);
      try {
        console.log(`  -> ${url} (attempt ${attempt + 1})`);
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
            Accept: 'application/json',
            'User-Agent': 'STN-Mumbai-Verifier/1.5',
          },
          body: new URLSearchParams({ data: query }),
          signal: ac.signal,
        });
        const text = await res.text();
        if (!res.ok) {
          lastErr = new Error(`${url} returned HTTP ${res.status}`);
          console.warn(`  ! ${lastErr.message}, trying next mirror...`);
          continue;
        }
        if (text.trimStart().startsWith('<')) {
          lastErr = new Error(`${url} returned XML error/timeout payload`);
          console.warn(`  ! ${lastErr.message}, trying next mirror...`);
          continue;
        }
        return JSON.parse(text);
      } catch (err) {
        lastErr = err;
        console.warn(`  ! ${url}: ${err.message}, trying next mirror...`);
      } finally {
        clearTimeout(timer);
      }
    }
    const backoff = 3000 * (attempt + 1);
    console.log(`  Waiting ${backoff}ms before retry...`);
    await new Promise((r) => setTimeout(r, backoff));
  }
  throw lastErr || new Error('All Overpass mirrors failed');
}

const COMBINED_QUERY = `
[out:json][timeout:45];
(
  node["railway"~"station|halt|construction"](18.85,72.70,20.05,73.55);
  way["railway"~"station|halt|construction"](18.85,72.70,20.05,73.55);
  node["station"~"subway|monorail|light_rail"](18.85,72.70,19.40,73.15);
)->.st;
(
  relation["route"~"subway|monorail|light_rail"](18.85,72.70,19.40,73.15);
  relation(7898732);
  relation(11512072);
  relation(8418422);
  relation(20403808);
  relation(20403864);
)->.rels;
(
  .st;
  .rels;
  node(r.rels);
  way(r.rels:"platform");
);
out body center;
`;

async function run() {
  const network = JSON.parse(fs.readFileSync(NETWORK_PATH, 'utf8'));

  console.log('Querying Overpass API for Mumbai MMR stations & route relations...');
  const osmRes = await queryOverpass(COMBINED_QUERY);
  console.log(`Received ${osmRes.elements.length} OSM elements.`);

  const byEl = new Map();
  for (const el of osmRes.elements) {
    byEl.set(`${el.type}/${el.id}`, el);
  }

  const relMembers = new Map();
  for (const el of byEl.values()) {
    if (el.type === 'relation' && Array.isArray(el.members)) {
      const rname = el.tags?.name || '';
      for (const m of el.members) {
        const key = `${m.type}/${m.ref}`;
        if (!relMembers.has(key)) relMembers.set(key, []);
        relMembers.get(key).push(rname);
      }
    }
  }

  const candidates = [...byEl.values()]
    .filter((e) => e.type !== 'relation')
    .map((e) => {
      const lat = e.lat ?? e.center?.lat;
      const lng = e.lon ?? e.center?.lon;
      const tags = e.tags || {};
      const name = tags.name || tags['name:en'] || tags.alt_name || '';
      const rels = relMembers.get(`${e.type}/${e.id}`) || [];
      let mode = 'unknown';
      if (tags.station === 'monorail' || tags.monorail === 'yes' || rels.some((r) => /monorail/i.test(r))) {
        mode = 'mono';
      } else if (
        tags.station === 'subway' ||
        tags.subway === 'yes' ||
        /metro/i.test(tags.network || '') ||
        rels.some((r) => /line [12379]|green line|pendhar/i.test(r))
      ) {
        mode = 'metro';
      } else if (
        tags.railway === 'station' ||
        tags.railway === 'halt' ||
        tags.railway === 'stop' ||
        tags.train === 'yes' ||
        rels.some((r) => /uran/i.test(r))
      ) {
        mode = 'rail';
      }
      return { key: `${e.type}/${e.id}`, lat, lng, name, tags, mode, rels };
    })
    .filter(
      (e) =>
        Number.isFinite(e.lat) &&
        Number.isFinite(e.lng) &&
        e.lat > 18.85 &&
        e.lat < 20.05 &&
        e.lng > 72.7 &&
        e.lng < 73.55 &&
        e.name &&
        e.tags.amenity !== 'bus_station' &&
        e.tags.amenity !== 'ferry_terminal' &&
        e.tags.highway !== 'bus_stop' &&
        (e.tags.bus !== 'yes' || Boolean(e.tags.railway || e.tags.station)) &&
        e.tags.railway !== 'subway_entrance',
    );

  const stationLines = new Map();
  for (const line of network.lines) {
    for (const sid of line.stations) {
      if (!stationLines.has(sid)) stationLines.set(sid, []);
      stationLines.get(sid).push(line);
    }
  }

  let upgraded = 0;
  let relUpgraded = 0;
  const unmatched = [];

  for (const st of network.stations) {
    if (st.verified !== 'approx') continue;

    const lines = stationLines.get(st.id) || [];
    const kind = lines[0]?.kind || 'rail';
    const lineId = lines[0]?.id || '';
    const relHint = LINE_REL_HINT[lineId];
    const targets = [normName(st.name), ...(ALIASES[st.id] || [])];

    const matches = candidates
      .filter((e) => e.mode === kind || e.mode === 'unknown')
      .filter((e) => {
        const primary = [e.name, e.tags['name:en']].filter(Boolean).map(normName);
        const secondary = [e.tags.alt_name, e.tags.short_name].filter(Boolean).map(normName);
        return primary.some((n) => targets.includes(n)) || secondary.some((n) => targets.includes(n));
      })
      .map((e) => {
        const d = hav(st.lat, st.lng, e.lat, e.lng);
        const relHit = relHint ? e.rels.some((r) => relHint.test(r)) : false;
        const primary = [e.name, e.tags['name:en']].filter(Boolean).map(normName);
        const primaryNameHit = primary.some((n) => targets.includes(n));
        const exactNameHit = normName(e.name) === targets[0];
        const typeScore =
          e.tags.railway === 'station'
            ? 0
            : e.tags.public_transport === 'station'
              ? 1
              : e.tags.public_transport === 'stop_position'
                ? 2
                : 3;
        return { ...e, d, relHit, primaryNameHit, exactNameHit, typeScore };
      })
      .filter((e) => e.d < 2500 || (lineId === 'UR' && e.relHit && e.d < 6000))
      .sort((a, b) => {
        return (
          (b.primaryNameHit ? 1 : 0) - (a.primaryNameHit ? 1 : 0) ||
          (b.relHit ? 1 : 0) - (a.relHit ? 1 : 0) ||
          (b.mode === kind ? 1 : 0) - (a.mode === kind ? 1 : 0) ||
          (b.exactNameHit ? 1 : 0) - (a.exactNameHit ? 1 : 0) ||
          a.typeScore - b.typeScore ||
          a.d - b.d
        );
      });

    const best = matches[0];
    if (best) {
      st.lat = Number(best.lat.toFixed(6));
      st.lng = Number(best.lng.toFixed(6));
      st.verified = 'osm';
      upgraded++;
      if (best.d >= 2500) {
        relUpgraded++;
        console.log(`  [REL ${Math.round(best.d)}m] ${st.id} -> ${best.name} (${st.lat}, ${st.lng})`);
      }
    } else {
      unmatched.push(st);
    }
  }

  // Fallback Wikipedia lookup for remaining unopened/unmapped approx halts (keeps verified='approx')
  if (unmatched.some((s) => s.id === 'r_gavhan')) {
    try {
      const wRes = await fetch(
        'https://en.wikipedia.org/w/api.php?action=query&prop=coordinates&format=json&titles=Gavan%20railway%20station',
        { headers: { 'User-Agent': 'STN-Mumbai-Verifier/1.5' } },
      );
      if (wRes.ok) {
        const wJson = await wRes.json();
        const page = Object.values(wJson.query?.pages || {})[0];
        const coords = page?.coordinates?.[0];
        if (coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lon)) {
          const gavhan = network.stations.find((s) => s.id === 'r_gavhan');
          if (gavhan && hav(gavhan.lat, gavhan.lng, coords.lat, coords.lon) < 5000) {
            gavhan.lat = Number(coords.lat.toFixed(6));
            gavhan.lng = Number(coords.lon.toFixed(6));
            console.log(`  [WIKI approx] r_gavhan updated to (${gavhan.lat}, ${gavhan.lng}), kept verified='approx'`);
          }
        }
      }
    } catch {
      // Ignore Wikipedia lookup error; retain baseline approx coords
    }
  }

  const stationById = new Map(network.stations.map((s) => [s.id, s]));
  for (const t of network.transfers) {
    if (t.note) continue; // preserve explicit Dec 2026 curated walkMin values
    const sa = stationById.get(t.from);
    const sb = stationById.get(t.to);
    if (sa && sb) {
      const distM = hav(sa.lat, sa.lng, sb.lat, sb.lng);
      t.walkMin = Math.max(2, Math.round((distM * 1.25) / 80 + 2));
    }
  }

  fs.writeFileSync(NETWORK_PATH, JSON.stringify(network, null, 2) + '\n', 'utf8');

  const counts = network.stations.reduce((acc, s) => {
    acc[s.verified] = (acc[s.verified] || 0) + 1;
    return acc;
  }, {});
  console.log(`\nOSM verification complete: upgraded ${upgraded} stations (${relUpgraded} via route relation >2.5km).`);
  console.log('Counts:', counts);
  console.log('Remaining approx:', unmatched.map((u) => `${u.id} (${u.name})`).join(', ') || 'none');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
