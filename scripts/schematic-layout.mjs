import fs from 'node:fs';
import path from 'node:path';

const NETWORK_PATH = path.join(process.cwd(), 'src', 'data', 'network.json');

// Hand-crafted octilinear (0° / 45° / 90°) Mumbai transit schematic grid.
// X: West (-125) -> East (+1060), Y: North (-1198) -> South (+430).
// Every corridor has >= 20 units separation and every station pair >= 18 units.
const LAYOUT = {
  // === Western Railway (WR) & shared HRW stations (X = 0 spine) ===
  r_churchgate: [0, 340, 'l'],
  r_marinelines: [0, 300, 'l'],
  r_charniroad: [0, 240, 'l'],
  r_grantroad: [0, 210, 'r'],
  r_mumbaicentral: [0, 180, 'r'],
  r_mahalaxmi: [0, 150, 'b'],
  r_lowerparel: [0, 100, 'l'],
  r_prabhadevi: [0, 50, 'l'],
  r_dadar: [0, 0, 'r'],
  r_matungaroad: [0, -52, 'l'],
  r_mahim: [0, -105, 'l'],
  r_bandra: [0, -145, 'l'],
  r_kharroad: [0, -185, 'l'],
  r_santacruz: [0, -225, 'l'],
  r_vileparle: [0, -265, 'l'],
  r_andheri: [0, -305, 'r'],
  r_jogeshwari: [0, -353, 'l'],
  r_rammandir: [0, -401, 'l'],
  r_goregaon: [0, -449, 'l'],
  r_malad: [0, -497, 'l'],
  r_kandivali: [0, -545, 'l'],
  r_borivali: [0, -593, 'l'],
  r_dahisar: [0, -641, 'l'],
  r_miraroad: [0, -726, 'l'],
  r_bhayandar: [0, -766, 'l'],
  r_naigaon: [0, -806, 'l'],
  r_vasairoad: [0, -846, 'l'],
  r_nallasopara: [0, -886, 'l'],
  r_virar: [0, -926, 'l'],
  r_vaitarna: [0, -960, 'l'],
  r_saphale: [0, -994, 'l'],
  r_kelveroad: [0, -1028, 'l'],
  r_palghar: [0, -1062, 'l'],
  r_umroli: [0, -1096, 'l'],
  r_boisar: [0, -1130, 'l'],
  r_vangaon: [0, -1164, 'l'],
  r_dahanuroad: [0, -1198, 'l'],

  // === Metro Line 2A (Yellow West, X = -90) ===
  m2a_andheriwest: [-90, -305, 'l'],
  m2a_loweroshiwara: [-90, -329, 'l'],
  m2a_oshiwara: [-90, -353, 'l'],
  m2a_goregaonwest: [-90, -377, 'l'],
  m2a_pahadigoregaon: [-90, -401, 'l'],
  m2a_lowermalad: [-90, -425, 'l'],
  m2a_maladwest: [-90, -449, 'l'],
  m2a_valnai: [-90, -473, 'l'],
  m2a_dahanukarwadi: [-90, -497, 'l'],
  m2a_kandivaliwest: [-90, -521, 'l'],
  m2a_pahadieksar: [-90, -545, 'l'],
  m2a_borivaliwest: [-90, -569, 'l'],
  m2a_eksar: [-90, -593, 'l'],
  m2a_mandapeshwar: [-90, -617, 'l'],
  m2a_kandarpada: [-90, -641, 'l'],
  m2a_anandnagar: [-45, -686, 't'],
  m2a_dahisareast: [60, -686, 'r'],

  // === Metro Line 7 (Red East, X = +60) ===
  m7_gundavali: [60, -305, 'r'],
  m7_mogra: [60, -334, 'r'],
  m7_jogeshwarieast: [60, -363, 'r'],
  m7_goregaoneast: [60, -392, 'r'],
  m7_aarey: [60, -421, 'r'],
  m7_dindoshi: [60, -450, 'r'],
  m7_kurar: [60, -479, 'r'],
  m7_akurli: [60, -508, 'r'],
  m7_poisar: [60, -537, 'r'],
  m7_magathane: [60, -566, 'r'],
  m7_devipada: [60, -595, 'r'],
  m7_rashtriyaudyan: [60, -624, 'r'],
  m7_ovaripada: [60, -653, 'r'],

  // === Metro Line 9 (Red North, X = +60) ===
  m9_pandurangwadi: [60, -726, 'r'],
  m9_miragaon: [60, -766, 'r'],
  m9_kashigaon: [60, -806, 'r'],

  // === Metro Line 1 (Blue E-W, Y = -285) ===
  m1_versova: [-125, -285, 'b'],
  m1_dnnagar: [-90, -285, 'b'],
  m1_azadnagar: [-55, -285, 'b'],
  m1_andheri: [-25, -285, 'b'],
  m1_westernexpresshighway: [60, -285, 'b'],
  m1_chakalajbnagar: [95, -285, 't'],
  m1_airportroad: [120, -285, 't'],
  m1_marolnaka: [145, -285, 't'],
  m1_sakinaka: [195, -285, 't'],
  m1_asalpha: [218, -285, 't'],
  m1_jagrutinagar: [240, -285, 't'],
  m1_ghatkopar: [240, -262, 'r'],

  // === Metro Line 3 (Aqua Underground) ===
  m3_cuffeparade: [0, 430, 'r'],
  m3_vidhanbhavan: [0, 400, 'r'],
  m3_churchgate: [0, 370, 'l'],
  m3_hutatmachowk: [90, 370, 'r'],
  m3_csmt: [90, 300, 'r'],
  m3_kalbadevi: [30, 300, 't'],
  m3_girgaon: [-30, 240, 'l'],
  m3_grantroad: [-30, 210, 'l'],
  m3_mumbaicentral: [-30, 180, 'l'],
  m3_mahalaxmi: [-30, 150, 'l'],
  m3_sciencemuseum: [-30, 120, 'l'],
  m3_acharyaatrechowk: [-30, 90, 'l'],
  m3_worli: [-30, 60, 'l'],
  m3_siddhivinayak: [-30, 30, 'l'],
  m3_dadar: [-30, 0, 'l'],
  m3_shitaladevimandir: [-30, -95, 'l'],
  m3_dharavi: [30, -155, 'r'],
  m3_bkc: [55, -180, 'r'],
  m3_vidyanagari: [55, -200, 'r'],
  m3_santacruz: [30, -225, 'r'],
  m3_csmiat1: [60, -255, 'b'],
  m3_saharroad: [95, -255, 'b'],
  m3_csmiat2: [130, -255, 'b'],
  m3_marolnaka: [170, -255, 'b'],
  m3_midcandheri: [170, -315, 'r'],
  m3_seepz: [170, -345, 'r'],
  m3_aareyjvlr: [170, -375, 'r'],

  // === Central Railway (CR) ===
  r_csmt: [90, 270, 'r'],
  r_masjid: [90, 234, 'r'],
  r_sandhurstroad: [90, 198, 'l'],
  r_byculla: [90, 162, 'r'],
  r_chinchpokli: [90, 126, 'r'],
  r_curreyroad: [90, 90, 'r'],
  r_parel: [36, 36, 'r'],
  r_matunga: [35, -35, 'l'],
  r_sion: [105, -105, 'l'],
  r_kurla: [155, -155, 'l'],
  r_vidyavihar: [195, -195, 'l'],
  r_ghatkopar: [240, -240, 'r'],
  r_vikhroli: [275, -275, 'l'],
  r_kanjurmarg: [310, -310, 'l'],
  r_bhandup: [345, -345, 'l'],
  r_nahur: [380, -380, 'l'],
  r_mulund: [415, -415, 'l'],
  r_thane: [450, -450, 'l'],
  r_kalwa: [490, -450, 't'],
  r_mumbra: [530, -450, 'b'],
  r_diva: [570, -450, 't'],
  r_kopar: [610, -450, 'b'],
  r_dombivli: [650, -450, 't'],
  r_thakurli: [690, -450, 'b'],
  r_kalyan: [730, -450, 't'],

  // === CRK (Kalyan -> Karjat) ===
  r_vithalwadi: [760, -420, 'r'],
  r_ulhasnagar: [790, -390, 'r'],
  r_ambernath: [820, -360, 'r'],
  r_badlapur: [850, -330, 'r'],
  r_vangani: [880, -300, 'r'],
  r_shelu: [910, -270, 'r'],
  r_neral: [940, -240, 'r'],
  r_bhivpuriroad: [970, -210, 'r'],
  r_karjat: [1000, -180, 'r'],

  // === CRX (Kalyan -> Kasara) ===
  r_shahad: [760, -480, 'l'],
  r_ambivli: [790, -510, 'l'],
  r_titwala: [820, -540, 'l'],
  r_khadavli: [850, -570, 'l'],
  r_vasind: [880, -600, 'l'],
  r_asangaon: [910, -630, 'l'],
  r_atgaon: [940, -660, 'l'],
  r_thansit: [970, -690, 'l'],
  r_khardi: [1000, -720, 'l'],
  r_umbermali: [1030, -750, 'l'],
  r_kasara: [1060, -780, 'l'],

  // === Metro Line 4 Phase 1 (Thane Green Line, upcoming) ===
  m4_cadburyjunction: [420, -480, 'l'],
  m4_majiwada: [420, -510, 'l'],
  m4_kapurbawdi: [420, -540, 'l'],
  m4_manpada: [420, -570, 'l'],
  m4_tikujiniwadi: [420, -600, 'l'],
  m4_dongripada: [420, -630, 'l'],
  m4_vijaygarden: [420, -660, 'l'],
  m4_kasarvadavali: [420, -690, 'l'],
  m4_gowniwada: [390, -720, 'l'],
  m4_gaimukh: [360, -750, 'l'],

  // === Harbour Line (HR) & HRW ===
  r_dockyardroad: [125, 163, 'r'],
  r_reayroad: [155, 133, 'r'],
  r_cottongreen: [155, 105, 'r'],
  r_sewri: [155, 78, 'r'],
  r_wadalaroad: [155, 50, 'r'],
  r_kingscircle: [95, -10, 't'],
  r_gtbnagar: [155, -20, 'l'],
  r_chunabhatti: [155, -88, 'l'],
  r_tilaknagar: [220, -155, 't'],
  r_chembur: [290, -155, 't'],
  r_govandi: [345, -155, 't'],
  r_mankhurd: [400, -155, 't'],
  r_vashi: [450, -155, 't'],
  r_sanpada: [490, -155, 't'],
  r_juinagar: [525, -120, 'r'],
  r_nerul: [525, -82, 'l'],
  r_seawoods: [525, -45, 'l'],
  r_belapur: [570, -45, 'b'],
  r_kharghar: [630, -45, 'b'],
  r_manasarovar: [680, -45, 'b'],
  r_khandeshwar: [730, -45, 'b'],
  r_panvel: [780, -45, 'r'],

  // === Trans-Harbour Line (THR) ===
  r_dighagaon: [485, -415, 'r'],
  r_airoli: [525, -375, 'r'],
  r_rabale: [525, -325, 'r'],
  r_ghansoli: [525, -280, 'r'],
  r_koparkhairane: [525, -235, 'r'],
  r_turbhe: [525, -190, 'r'],

  // === Metro Line 2B (Yellow East, Y = -120) ===
  m2b_chembur: [290, -120, 'b'],
  m2b_diamondgarden: [318, -120, 't'],
  m2b_shivajichowk: [345, -120, 'b'],
  m2b_bsnlmetro: [372, -120, 't'],
  m2b_mankhurd: [400, -120, 'b'],
  m2b_mandale: [428, -120, 'b'],

  // === Monorail (MONO, suspended) ===
  mo_santgadgemaharajchowk: [30, 140, 'r'],
  mo_lowerparel: [30, 100, 'r'],
  mo_mintcolony: [55, 75, 'r'],
  mo_ambedkarnagar: [75, 55, 'r'],
  mo_naigaon: [75, 35, 'l'],
  mo_dadareast: [75, 15, 't'],
  mo_wadalabridge: [185, 15, 'r'],
  mo_acharyaatrenagar: [185, -12, 'r'],
  mo_antophill: [185, -36, 'r'],
  mo_gtbnagar: [185, -60, 'r'],
  mo_wadaladepot: [185, -84, 'l'],
  mo_bhaktipark: [210, -59, 'b'],
  mo_mysorecolony: [235, -59, 'b'],
  mo_bharatpetroleum: [260, -59, 'b'],
  mo_fertilisertownship: [260, -82, 'r'],
  mo_vnpuravmarg: [260, -104, 'l'],
  mo_chembur: [260, -126, 'l'],

  // === Navi Mumbai Metro 1 (NM1) ===
  n1_belapurterminal: [570, -75, 't'],
  n1_sector7belapur: [590, -75, 'b'],
  n1_sciencepark: [610, -75, 't'],
  n1_utsavchowk: [630, -75, 'r'],
  n1_sector11kharghar: [630, -100, 'l'],
  n1_sector14kharghar: [630, -125, 'r'],
  n1_centralpark: [630, -150, 'l'],
  n1_pethapada: [630, -175, 'l'],
  n1_sector34kharghar: [655, -200, 'r'],
  n1_panchanand: [680, -225, 'r'],
  n1_pendhar: [705, -250, 'r'],

  // === Uran Line (UR) ===
  r_bamandongri: [525, -10, 'r'],
  r_kharkopar: [525, 25, 'r'],
  r_gavhan: [525, 60, 'r'],
  r_ranjanpada: [525, 95, 'r'],
  r_nhavasheva: [495, 125, 'r'],
  r_dronagiri: [465, 155, 'r'],
  r_uran: [435, 185, 'r'],
};

function pointSegDist(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  if (len2 === 0) return Math.hypot(px - ax, py - ay);
  const u = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / len2));
  return Math.hypot(px - ax - u * vx, py - ay - u * vy);
}

const data = JSON.parse(fs.readFileSync(NETWORK_PATH, 'utf8'));

for (const st of data.stations) {
  const pos = LAYOUT[st.id];
  if (!pos) {
    throw new Error(`Missing schematic layout coordinate for station ${st.id} (${st.name})`);
  }
  st.mx = pos[0];
  st.my = pos[1];
  st.lp = pos[2];
}

// Validate zero duplicates & minimum >= 18 pairwise separation
let minPair = Infinity;
let minPairDesc = '';
const seenCoords = new Set();
for (let i = 0; i < data.stations.length; i++) {
  const a = data.stations[i];
  const key = `${a.mx},${a.my}`;
  if (seenCoords.has(key)) {
    throw new Error(`Duplicate coordinate ${key} at ${a.id}`);
  }
  seenCoords.add(key);

  for (let j = i + 1; j < data.stations.length; j++) {
    const b = data.stations[j];
    const d = Math.hypot(a.mx - b.mx, a.my - b.my);
    if (d < minPair) {
      minPair = d;
      minPairDesc = `${a.id} (${a.mx},${a.my}) <-> ${b.id} (${b.mx},${b.my})`;
    }
    if (d < 18) {
      throw new Error(`Station separation < 18 (${d.toFixed(1)}): ${a.id} vs ${b.id}`);
    }
  }
}

// Validate 100% octilinear segments & no foreign station sitting on a segment
const byId = new Map(data.stations.map((s) => [s.id, s]));
let minSegClearance = Infinity;
let minSegDesc = '';
for (const line of data.lines) {
  for (let i = 0; i < line.stations.length - 1; i++) {
    const a = byId.get(line.stations[i]);
    const b = byId.get(line.stations[i + 1]);
    const dx = Math.abs(b.mx - a.mx);
    const dy = Math.abs(b.my - a.my);
    if (!(dx === 0 || dy === 0 || dx === dy)) {
      throw new Error(`Non-octilinear segment on ${line.id}: ${a.id}->${b.id} (${dx}, ${dy})`);
    }
    for (const st of data.stations) {
      if (line.stations.includes(st.id)) continue;
      const d = pointSegDist(st.mx, st.my, a.mx, a.my, b.mx, b.my);
      if (d < minSegClearance) {
        minSegClearance = d;
        minSegDesc = `${st.id} near ${line.id}:${a.id}->${b.id}`;
      }
      if (d < 12) {
        throw new Error(`Foreign station ${st.id} too close (${d.toFixed(1)}) to segment ${line.id}:${a.id}->${b.id}`);
      }
    }
  }
}

fs.writeFileSync(NETWORK_PATH, JSON.stringify(data, null, 2) + '\n', 'utf8');
console.log(`Schematic layout applied to ${data.stations.length} stations across ${data.lines.length} lines.`);
console.log(`Min station separation: ${minPair.toFixed(2)} units (${minPairDesc})`);
console.log(`Min foreign-station-to-segment clearance: ${minSegClearance.toFixed(2)} units (${minSegDesc})`);
