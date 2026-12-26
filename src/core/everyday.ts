import { shareBase } from './platform';
import { walkMinutes } from './geo';
import { getExactMetroTripFare } from './metroFares';
import type { IndexedLine, NetworkIndex } from './networkIndex';
import { planRoute, type RideLeg, type RouteOptions, type RoutePlan } from './router';
import { formatClock12, formatHHMM12 } from './time';
import { finalDepartureMin } from './timetable';

export type CrowdBand = 'CRUSH' | 'BUSY' | 'OK';
export type TravelDir = -1 | 0 | 1;

export interface FastDecision {
  verdict: 'WAIT FOR FAST' | 'BOARD THE SLOW';
  detail: string;
}

export interface CrowdRead {
  band: CrowdBand;
  detail: string;
}

export interface CoachRead {
  title: string;
  lines: string[];
}

export interface FareRead {
  title: string;
  detail: string;
}

export interface WalkShortcut {
  stationId: string;
  walkMin: number;
  saveMin: number;
}

export interface MissedStopInput {
  line: IndexedLine;
  dir: 1 | -1;
  state: 'at' | 'between';
  stationId?: string;
  fromId?: string;
  toId?: string;
  destId: string | null;
}

const CITY_AT_START = new Set(['WR', 'CR', 'CRK', 'CRX', 'HR']);

const BRANCH: Record<string, string> = {
  CRK: 'Karjat branch. Not every CSMT local comes this way.',
  CRX: 'Kasara branch. Not every CSMT local comes this way.',
  THR: 'Trans-Harbour. Thane–Vashi–Panvel, not the Harbour line.',
  THR2: 'Trans-Harbour spur. Read the board before you board.',
  UR: 'Uran line. These trains do not go to CSMT or Panvel.',
  HR: 'Harbour. CSMT–Panvel via Wadala.',
  HRW: 'Harbour towards Andheri / Goregaon, not towards CSMT.',
};

const ALIAS_GROUPS: { ids: string[]; names: string[] }[] = [
  { ids: ['r_prabhadevi'], names: ['elphinstone', 'elphinstone road'] },
  { ids: ['r_mumbaicentral'], names: ['bombay central', 'bc'] },
  { ids: ['r_csmt'], names: ['vt', 'victoria terminus', 'cst', 'chhatrapati shivaji', 'chatrapati shivaji terminus'] },
  { ids: ['r_charniroad'], names: ['charni rd'] },
  { ids: ['r_grantroad'], names: ['grant rd'] },
  { ids: ['r_sandhurstroad'], names: ['sandhurst rd'] },
  { ids: ['r_curreyroad'], names: ['curry road', 'currey rd'] },
  { ids: ['r_kingscircle'], names: ['kings circle', 'king circle', 'maheshwari udyan'] },
  { ids: ['r_rammandir'], names: ['oshiwara'] },
  { ids: ['r_dadar'], names: ['dadar west', 'dadar western', 'dadar central', 'dadar east'] },
  { ids: ['r_gtbnagar'], names: ['guru tegh bahadur nagar', 'guru tegh bahadur'] },
  { ids: ['r_lowerparel'], names: ['lower parel western'] },
  { ids: ['r_marinelines'], names: ['marine line'] },
  { ids: ['r_byculla'], names: ['byculla'] },
  { ids: ['r_parel'], names: ['parel central'] },
];

interface LocalName {
  hi: string;
  mr: string;
}

const LOCAL: Record<string, LocalName> = {
  r_churchgate: { hi: 'चर्चगेट', mr: 'चर्चगेट' },
  r_marinelines: { hi: 'मरीन लाइन्स', mr: 'मरीन लाइन्स' },
  r_charniroad: { hi: 'चर्नी रोड', mr: 'चर्नी रोड' },
  r_grantroad: { hi: 'ग्रांट रोड', mr: 'ग्रँट रोड' },
  r_mumbaicentral: { hi: 'मुंबई सेंट्रल', mr: 'मुंबई सेंट्रल' },
  r_mahalaxmi: { hi: 'महालक्ष्मी', mr: 'महालक्ष्मी' },
  r_lowerparel: { hi: 'लोअर परेल', mr: 'लोअर परळ' },
  r_prabhadevi: { hi: 'प्रभादेवी', mr: 'प्रभादेवी' },
  r_dadar: { hi: 'दादर', mr: 'दादर' },
  r_matungaroad: { hi: 'माटुंगा रोड', mr: 'माटुंगा रोड' },
  r_mahim: { hi: 'माहिम', mr: 'माहीम' },
  r_bandra: { hi: 'बांद्रा', mr: 'वांद्रे' },
  r_kharroad: { hi: 'खार रोड', mr: 'खार रोड' },
  r_santacruz: { hi: 'सांताक्रूज़', mr: 'सांताक्रुझ' },
  r_vileparle: { hi: 'विले पार्ले', mr: 'विलेपार्ले' },
  r_andheri: { hi: 'अंधेरी', mr: 'अंधेरी' },
  r_jogeshwari: { hi: 'जोगेश्वरी', mr: 'जोगेश्वरी' },
  r_rammandir: { hi: 'राम मंदिर', mr: 'राम मंदिर' },
  r_goregaon: { hi: 'गोरेगांव', mr: 'गोरेगाव' },
  r_malad: { hi: 'मलाड', mr: 'मालाड' },
  r_kandivali: { hi: 'कांदिवली', mr: 'कांदिवली' },
  r_borivali: { hi: 'बोरीवली', mr: 'बोरिवली' },
  r_dahisar: { hi: 'दहिसर', mr: 'दहिसर' },
  r_miraroad: { hi: 'मीरा रोड', mr: 'मीरा रोड' },
  r_bhayandar: { hi: 'भायंदर', mr: 'भाईंदर' },
  r_vasairoad: { hi: 'वसई रोड', mr: 'वसई रोड' },
  r_virar: { hi: 'विरार', mr: 'विरार' },
  r_dahanuroad: { hi: 'डहाणू रोड', mr: 'डहाणू रोड' },
  r_csmt: { hi: 'छत्रपति शिवाजी महाराज टर्मिनस', mr: 'छत्रपती शिवाजी महाराज टर्मिनस' },
  r_byculla: { hi: 'भायखला', mr: 'भायखळा' },
  r_sandhurstroad: { hi: 'सैंडहर्स्ट रोड', mr: 'सँडहर्स्ट रोड' },
  r_curreyroad: { hi: 'करी रोड', mr: 'करी रोड' },
  r_parel: { hi: 'परेल', mr: 'परळ' },
  r_matunga: { hi: 'माटुंगा', mr: 'माटुंगा' },
  r_sion: { hi: 'सायन', mr: 'शीव' },
  r_kurla: { hi: 'कुर्ला', mr: 'कुर्ला' },
  r_vidyavihar: { hi: 'विद्याविहार', mr: 'विद्याविहार' },
  r_ghatkopar: { hi: 'घाटकोपर', mr: 'घाटकोपर' },
  r_vikhroli: { hi: 'विक्रोली', mr: 'विक्रोळी' },
  r_kanjurmarg: { hi: 'कांजुरमार्ग', mr: 'कांजुरमार्ग' },
  r_bhandup: { hi: 'भांडुप', mr: 'भांडुप' },
  r_mulund: { hi: 'मुलुंड', mr: 'मुलुंड' },
  r_thane: { hi: 'ठाणे', mr: 'ठाणे' },
  r_diva: { hi: 'दिवा', mr: 'दिवा' },
  r_dombivli: { hi: 'डोंबिवली', mr: 'डोंबिवली' },
  r_kalyan: { hi: 'कल्याण', mr: 'कल्याण' },
  r_titwala: { hi: 'टिटवाला', mr: 'टिटवाळा' },
  r_kasara: { hi: 'कसारा', mr: 'कसारा' },
  r_ambernath: { hi: 'अंबरनाथ', mr: 'अंबरनाथ' },
  r_badlapur: { hi: 'बदलापुर', mr: 'बदलापूर' },
  r_karjat: { hi: 'कर्जत', mr: 'कर्जत' },
  r_palasdari: { hi: 'पलसदरी', mr: 'पळसदरी' },
  r_kelavali: { hi: 'केलवली', mr: 'केळवली' },
  r_dolavali: { hi: 'डोलवली', mr: 'डोळवली' },
  r_lowjee: { hi: 'लौजी', mr: 'लौजी' },
  r_khopoli: { hi: 'खोपोली', mr: 'खोपोली' },
  r_wadalaroad: { hi: 'वडाला रोड', mr: 'वडाळा रोड' },
  r_kingscircle: { hi: 'किंग्स सर्कल', mr: 'किंग्ज सर्कल' },
  r_gtbnagar: { hi: 'जीटीबी नगर', mr: 'जीटीबी नगर' },
  r_chembur: { hi: 'चेंबूर', mr: 'चेंबूर' },
  r_govandi: { hi: 'गोवंडी', mr: 'गोवंडी' },
  r_mankhurd: { hi: 'मानखुर्द', mr: 'मानखुर्द' },
  r_vashi: { hi: 'वाशी', mr: 'वाशी' },
  r_nerul: { hi: 'नेरुल', mr: 'नेरुळ' },
  r_seawoods: { hi: 'सीवुड्स', mr: 'सीवूड्स' },
  r_belapur: { hi: 'बेलापुर सीबीडी', mr: 'बेलापूर सीबीडी' },
  r_kharghar: { hi: 'खारघर', mr: 'खारघर' },
  r_panvel: { hi: 'पनवेल', mr: 'पनवेल' },
  r_uran: { hi: 'उरण', mr: 'उरण' },
  m1_versova: { hi: 'वर्सोवा', mr: 'वर्सोवा' },
  m1_andheri: { hi: 'अंधेरी', mr: 'अंधेरी' },
  m1_marolnaka: { hi: 'मरोल नाका', mr: 'मरोळ नाका' },
  m1_sakinaka: { hi: 'साकी नाका', mr: 'साकीनाका' },
  m1_ghatkopar: { hi: 'घाटकोपर', mr: 'घाटकोपर' },
  m2a_dahisareast: { hi: 'दहिसर पूर्व', mr: 'दहिसर पूर्व' },
  m2a_andheriwest: { hi: 'अंधेरी पश्चिम', mr: 'अंधेरी पश्चिम' },
  m3_aareyjvlr: { hi: 'आरे जेव्हीएलआर', mr: 'आरे जेव्हीएलआर' },
  m3_marolnaka: { hi: 'मरोल नाका', mr: 'मरोळ नाका' },
  m3_bkc: { hi: 'बीकेसी', mr: 'बीकेसी' },
  m3_dadar: { hi: 'दादर', mr: 'दादर' },
  m3_cuffeparade: { hi: 'कफ परेड', mr: 'कफ परेड' },
  m7_gundavali: { hi: 'गुंदवली', mr: 'गुंदवली' },
  n1_pendhar: { hi: 'पेंढर', mr: 'पेंढर' },
};

const GUIDES: Record<string, string> = {
  r_dadar:
    'Western platforms exit west towards Senapati Bapat Marg. Central platforms exit east towards Tilak Bridge and Parel. The FOB joins them. Assume stairs. Lifts here are often out.',
  r_kurla:
    'Central and Harbour are a long walk apart through the station. East exit faces LTT and the metro. Give yourself extra minutes to change.',
  r_andheri:
    'Western local platforms. Metro Line 1 is the skywalk, not the east exit. West is SV Road. East is a separate long walk.',
  r_thane:
    'East is the city, court, and bus side. West is Kopri. Trans-Harbour platforms are at the north end. The change is not a short hop.',
  r_csmt:
    'Suburban platforms sit far from the Fort-facing heritage exit. It is a long indoor walk. The bus stand is on the south side.',
  r_churchgate:
    'Terminal. The exit faces the Oval, Eros, and the subway towards Flora Fountain. Confirm you are in a Churchgate train, not one that turns back earlier.',
  r_ghatkopar:
    'Central line with Metro Line 1 above the FOB. East is the busier market side. Follow the metro signs off the FOB.',
  r_bandra:
    'West exit: Linking Road and Hill Road. East exit is not a short walk to BKC. Take a bus or auto for BKC.',
  r_panvel:
    'Suburban Harbour terminus with Trans-Harbour connections in a large concourse. Read the platform board before you leave the FOB.',
  r_mumbaicentral:
    'Western local platforms are separate from the long-distance terminus. Metro Line 3 is a walk from the local exit.',
  r_prabhadevi:
    'Still announced as Elphinstone. The FOB east reaches Parel on Central in a few minutes. West exit faces the mill side.',
  r_parel:
    'Central line. The FOB west reaches Prabhadevi, the old Elphinstone station, on Western.',
  r_kalyan:
    'Junction. The indicator decides CSMT, Karjat, or Kasara. Do not board until the board names your branch. East is the town side.',
  r_nerul:
    'Harbour and the Uran line split here. A train marked Uran does not go to CSMT. A train marked Panvel is not the Uran line.',
  r_borivali:
    'Western fast halt. Both east and west exits exist. Metro Line 2A and Line 7 are nearby, not inside this station.',
  r_virar:
    'Most Western locals end here. Some continue to Dahanu Road. Read the board if you are going past Virar.',
  r_karjat: 'Khopoli branch continues south from Karjat. Not every Karjat local goes through to Khopoli.',
  r_khopoli: 'Southernmost terminus of Central Railway Khopoli branch (near Lonavala ghat foot).',
  r_kingscircle:
    'Also called Maheshwari Udyan. Harbour line. The walk to Matunga Road on Western is a few minutes outside, not a cross-platform change.',
  r_wadalaroad:
    'Harbour splits here towards Panvel and Andheri/Goregaon. Check the front indicator carefully before boarding.',
  r_vashi:
    'Gateway to Navi Mumbai. Harbour and Trans-Harbour meet here. Mall and bus depot are right outside the west concourse.',
  r_belapur:
    'Interchange between Harbour, Uran branch, and Navi Mumbai Metro (walk across to Belapur Terminal).',
  r_goregaon:
    'Harbour terminates here on dedicated platforms. Western fast locals do not always halt here — check the board.',
  r_sion:
    'Major Central slow halt for Dharavi and Sion Hospital. Metro/taxi stands sit right outside the west side.',
  r_lowerparel:
    'Heavy office-hour exit toward Kamala Mills and Peninsula Corporate Park. Use the north FOB to avoid the main crush.',
  r_mahalaxmi:
    'Closest Western rail stop to Racecourse and Dhobi Ghat. Monorail link sits outside the east exit.',
  m1_marolnaka:
    'Direct interchange between elevated Metro Line 1 and underground Aqua Line 3. Follow the escalator signs down to L3.',
  m3_marolnaka:
    'Underground Aqua Line 3 station. Escalators and lifts connect straight up to elevated Metro Line 1.',
  m1_versova:
    'Western terminus of Metro Line 1. Auto stand right outside for Versova beach and Yari Road.',
  m2a_dahisareast:
    'Elevated hub joining Metro Line 2A, Line 7, and Line 9. Cross-platform transfer directions are signed on the concourse.',
  m3_aareyjvlr:
    'Northern terminus of underground Aqua Line 3 near JVLR. BEST feeder buses run toward Powai and SEEPZ.',
  m3_cuffeparade:
    'Southernmost Aqua Line 3 terminus near World Trade Centre, Colaba, and Navy Nagar.',
};

const aliasById = new Map<string, string[]>();

for (const group of ALIAS_GROUPS) {
  for (const name of group.names) {
    const key = normQuery(name);
    for (const id of group.ids) {
      const list = aliasById.get(id) ?? [];
      list.push(key);
      aliasById.set(id, list);
    }
  }
}

/** Lowercase, strip dots and apostrophes, collapse spaces. */
export function normQuery(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[.'’]/g, '')
    .replace(/\s+/g, ' ');
}

function own<T>(table: Record<string, T>, key: string | null | undefined): T | null {
  if (!key) return null;
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : null;
}

function safePositiveStops(stops: number): number {
  if (!Number.isFinite(stops) || stops <= 0) return 0;
  return Math.floor(stops);
}

function safeMinutes(mins: number): number {
  if (!Number.isFinite(mins)) return 1;
  return Math.max(1, Math.round(mins));
}

/** True when the English name, announcer alias, or local spelling matches. */
export function stationMatchesQuery(id: string, name: string, query: string): boolean {
  const q = normQuery(query);
  if (!q) return true;
  if (normQuery(name).includes(q)) return true;
  if ((aliasById.get(id) ?? []).some((alias) => alias.includes(q))) return true;
  const local = own(LOCAL, id);
  if (!local) return false;
  const raw = query.trim();
  return local.hi.includes(raw) || local.mr.includes(raw);
}

/** 0 exact name or alias, 1 prefix, 2 substring, 3 none. */
export function stationQueryRank(id: string, name: string, query: string): number {
  const q = normQuery(query);
  if (!q) return 0;
  const nameN = normQuery(name);
  if (nameN === q) return 0;
  if ((aliasById.get(id) ?? []).some((alias) => alias === q)) return 0;
  if (nameN.startsWith(q)) return 1;
  if (nameN.includes(q)) return 2;
  if (stationMatchesQuery(id, name, query)) return 2;
  return 3;
}

/** Devanagari label. One spelling when Hindi and Marathi match. */
export function localLabel(id: string): string | null {
  const local = own(LOCAL, id);
  if (!local) return null;
  if (local.hi === local.mr) return local.hi;
  return `${local.hi} · ${local.mr}`;
}

/** Platform door-side & exit-gate hints for major Mumbai hubs (typical — check platform board). */
const PLATFORM_EXITS: Record<string, string> = {
  r_churchgate: 'Terminal stop — doors open to main concourse. Exits: Oval / Eros / Flora Fountain subway.',
  r_csmt: 'Terminal stop — long indoor walk to heritage Fort exit. South exit for BEST buses.',
  r_dadar: 'WR↔CR FOB is mid-platform. Typical: WR West exit (S.B. Marg), CR East exit (Tilak Bridge).',
  r_kurla: 'Central & Harbour separated by a wide concourse. East exit for LTT & autos; West for LBS.',
  r_andheri: 'Metro Line 1 skywalk sits at the north-east end. West exit for SV Road; East for Gokhale Bridge.',
  r_ghatkopar: 'Metro Line 1 sits directly above the middle FOB. Follow overhead signs toward concourse gates.',
  r_thane: 'Trans-Harbour platforms sit at the north end. East for station bus depot; West for Kopri.',
  r_bandra: 'West exit for Hill/Linking Road. East exit for BKC feeder buses & autos.',
  r_borivali: 'Major WR halt — use north FOB for Metro 2A/7 link; both East & West exits open.',
  r_lowerparel: 'Peak crush: use the north FOB for Kamala Mills / Peninsula Corporate Park.',
  r_parel: 'West FOB crosses straight over to Prabhadevi (Elphinstone) on Western.',
  r_prabhadevi: 'East FOB crosses straight over to Parel on Central.',
  m1_marolnaka: 'Aqua Line 3 is a separate station below. Leave Line 1 first, then follow the signs.',
  m3_marolnaka: 'Metro Line 1 is a separate elevated station. Leave the Aqua Line first, then follow the signs.',
  m1_versova: 'Elevated terminus — stairs/lifts down to auto stand (Yari Rd / Beach).',
  m1_ghatkopar: 'Skywalk gate feeds directly into Central Line FOB.',
  m2a_dahisareast: 'Hub concourse links Line 2A, Line 7, and Line 9 — follow gate signage.',
  m3_cuffeparade: 'Underground terminus — lifts & escalators to WTC / Colaba / Navy Nagar exits.',
  m3_aareyjvlr: 'Underground terminus — exit toward JVLR BEST feeder buses.',
  r_kalyan: 'Junction for Main, Karjat & Kasara branches. Check the overhead indicator before descending; East is the town side.',
  r_wadalaroad: 'Harbour splits toward Panvel/Vashi and Andheri/Goregaon. FOB links platforms and the Monorail bridge side.',
  r_vashi: 'Harbour & Trans-Harbour interchange. West concourse exits toward the bus depot and mall.',
  r_nerul: 'Harbour & Uran-bound services diverge south via Seawoods. Check the platform indicator before boarding.',
  r_belapur: 'Harbour exits connect by a short walk across to Navi Mumbai Metro Line 1 (Belapur Terminal).',
  r_panvel: 'Large Harbour terminus concourse. Confirm your branch on the platform indicator before leaving the FOB.',
  r_mumbaicentral: 'WR local platforms sit separate from the long-distance terminus. Walk outside for Metro Line 3.',
  r_grantroad: 'WR local exit connects by a short outside walk to Metro Line 3 (Aqua Line).',
  r_mahalaxmi: 'East exit faces the Monorail link and station road. Walk outside for Metro Line 3.',
  r_santacruz: 'WR / Harbour local platforms connect by an outside walk toward Metro Line 3 (Aqua Line).',
  r_goregaon: 'Harbour terminates on dedicated platforms. Check the indicator for WR fast halts.',
  r_virar: 'Major WR terminus with East & West FOB exits. Check the board for Dahanu Road services.',
  r_dahisar: 'WR local station. Metro Line 2A / 7 (Dahisar East) is a longer walk east outside the station.',
  r_chembur: 'Harbour station with nearby walk links to Metro Line 2B and the Monorail outside the concourse.',
  r_mankhurd: 'Harbour station connected by a short outside walk to Metro Line 2B (Mankhurd).',
  m1_andheri: 'Elevated Metro Line 1 concourse feeds onto the skywalk toward WR / Harbour platforms.',
  m1_dnnagar: 'Elevated interchange concourse linking Metro Line 1 and Line 2A (Andheri West). Follow transfer signs.',
  m2a_andheriwest: 'Elevated Line 2A concourse connects by walkway to Metro Line 1 (D.N. Nagar).',
  m1_westernexpresshighway: 'Elevated Metro Line 1 connects by walkway to Metro Line 7 (Gundavali). Follow overhead signs.',
  m7_gundavali: 'Elevated Line 7 concourse connects by walkway to Metro Line 1 (Western Express Highway).',
  m3_dadar: 'Underground Aqua Line 3 station. Street-level walk connects to Dadar WR / CR platforms.',
  m3_csmt: 'Underground Aqua Line 3 station. Follow street-level signs toward CSMT suburban terminus.',
  m3_churchgate: 'Underground Aqua Line 3 station. Street-level walk connects to Churchgate WR terminal.',
  m3_mumbaicentral: 'Underground Aqua Line 3 station. Short outside walk connects to Mumbai Central WR local platforms.',
  m3_santacruz: 'Underground Aqua Line 3 station. Outside walk connects to Santacruz WR / Harbour station.',
  m3_bkc: 'Underground Aqua Line 3 hub near Bandra Kurla Complex. Lifts & escalators lead to street-level exits.',
  n1_belapurterminal: 'Navi Mumbai Metro Line 1 terminus. Walk across to Belapur CBD Harbour station.',
  m2b_chembur: 'Metro Line 2B interchange with short walk access to Chembur Harbour and Monorail stations.',
  m2b_mankhurd: 'Metro Line 2B interchange with short walk access to Mankhurd Harbour station.',
};

/** Typical platform door-side / FOB / exit gate note. Null when unavailable. */
export function platformExitGuide(stationId: string | null): string | null {
  return own(PLATFORM_EXITS, stationId);
}

/** Exit and change note for a hub. Null when this station has no written guide. */
export function stationGuide(id: string): string | null {
  return own(GUIDES, id);
}

/** Standing note for every rail station sheet. */
export function stepFreeNote(): string {
  return 'No live lift status. At Dadar, Kurla, Thane, and CSMT, assume stairs. Toilets and water are signed in the station, not tracked here.';
}

/** Branch warning for a line id, or null for a plain corridor. */
export function branchNote(lineId: string): string | null {
  return own(BRANCH, lineId);
}

function hourOf(now: Date): number {
  return now.getHours() + now.getMinutes() / 60;
}

function isWeekday(now: Date): boolean {
  const day = now.getDay();
  return day >= 1 && day <= 5;
}

/** Typical fast-train wait, half the usual headway, at least 3 minutes. */
export function expectedFastWaitMin(now: Date): number {
  const sunday = now.getDay() === 0;
  const h = hourOf(now);
  const peak = !sunday && ((h >= 8 && h < 11) || (h >= 17.5 && h < 21));
  const midday = h >= 11 && h < 17.5;
  let fastEvery = 22;
  if (peak) fastEvery = 8;
  else if (midday) fastEvery = 14;
  else if (sunday && h >= 10 && h < 20) fastEvery = 16;
  return Math.max(3, Math.round(fastEvery / 2));
}

/**
 * Slow-now versus wait-for-Fast, using the offline router.
 * Returns null when the trip has no suburban fast/slow choice.
 */
export function fastDecision(
  idx: NetworkIndex,
  fromId: string,
  toId: string,
  now: Date,
  opts: Omit<RouteOptions, 'trainSpeed'>,
): FastDecision | null {
  const slow = planRoute(idx, fromId, toId, { ...opts, trainSpeed: 'slow' });
  const fast = planRoute(idx, fromId, toId, { ...opts, trainSpeed: 'fast' });
  if (!slow || !fast) return null;

  const usesFastPattern = fast.legs.some((leg) => leg.kind === 'ride' && leg.service === 'fast');
  const usesRail = slow.legs.some((leg) => {
    if (leg.kind !== 'ride') return false;
    return idx.lineMap.get(leg.lineId)?.kind === 'rail';
  });
  if (!usesRail) return null;

  const wait = expectedFastWaitMin(now);
  const slowMin = safeMinutes(slow.totalMinutes);
  const fastMin = safeMinutes(fast.totalMinutes);

  if (!usesFastPattern || fastMin >= slowMin - 1) {
    return {
      verdict: 'BOARD THE SLOW',
      detail: `A fast does not skip your stops. Slow is about ${slowMin} min. Waiting does not help.`,
    };
  }

  const withWait = wait + fastMin;
  if (withWait + 1 < slowMin) {
    const saved = slowMin - withWait;
    return {
      verdict: 'WAIT FOR FAST',
      detail: `Fast about every ${wait * 2} min, so the wait is ~${wait} min. Fast ride ~${fastMin} min versus slow ~${slowMin} min. Waiting saves about ${saved} min.`,
    };
  }

  return {
    verdict: 'BOARD THE SLOW',
    detail: `Fast ride is ~${fastMin} min and slow is ~${slowMin} min, but the ~${wait} min wait eats the gain. Board the slow.`,
  };
}

/** True when travel toward stations[0] is toward the city end of this line. */
export function towardsCity(lineId: string, dir: TravelDir): boolean | null {
  if (!CITY_AT_START.has(lineId) || dir === 0) return null;
  return dir < 0;
}

/** Offline crowd band from the clock and whether you are heading into town. */
export function crowdBand(now: Date, lineId: string | null, dir: TravelDir, kind: 'rail' | 'metro' | 'mono'): CrowdRead {
  if (kind === 'mono') {
    return { band: 'OK', detail: 'Monorail is suspended in routing unless you turn it on.' };
  }
  const h = hourOf(now);
  const sunday = now.getDay() === 0;
  const intoTown = lineId ? towardsCity(lineId, dir) : null;
  const morning = h >= 8 && h < 11;
  const evening = h >= 17.5 && h < 21;
  const midday = h >= 11 && h < 17.5;

  if (sunday) {
    if (h >= 10 && h < 20) {
      return { band: 'BUSY', detail: 'Sunday afternoon is busy, not the weekday crush. Watch for a mega block.' };
    }
    return { band: 'OK', detail: 'Sunday off-peak. Still check the indicator.' };
  }

  if (kind === 'metro') {
    if ((isWeekday(now) && (morning || evening)) || midday) {
      return { band: 'BUSY', detail: 'Metro is busy in office hours. All coaches are general, with a marked ladies section.' };
    }
    return { band: 'OK', detail: 'Off-peak metro.' };
  }

  if (isWeekday(now) && morning && intoTown === true) {
    return { band: 'CRUSH', detail: 'Weekday morning into town. Ladies and first fill first. Doors will be packed.' };
  }
  if (isWeekday(now) && morning && intoTown === false) {
    return { band: 'OK', detail: 'Weekday morning away from town. This direction is the easier side.' };
  }
  if (isWeekday(now) && evening && intoTown === false) {
    return { band: 'CRUSH', detail: 'Weekday evening leaving town. Expect a crush on the slow and the fast.' };
  }
  if (isWeekday(now) && evening && intoTown === true) {
    return { band: 'BUSY', detail: 'Weekday evening into town. Easier than the return crush, still busy.' };
  }
  if (morning || evening) {
    return {
      band: 'BUSY',
      detail: 'Office peak. It is a crush on the town side and easier on the return side.',
    };
  }
  if (midday) return { band: 'BUSY', detail: 'Midday locals are busy, with room to board at most stations.' };
  return { band: 'OK', detail: 'Off-peak. You should get a seat on a slow.' };
}

/** Typical rake layout. This is a pattern, not a guarantee for the train in front of you. */
export function coachCard(line: IndexedLine, dir: TravelDir, cityEndName = 'the city end'): CoachRead {
  if (line.kind !== 'rail') {
    return {
      title: 'METRO COACH',
      lines: [
        'All coaches are general. A ladies section is marked inside the car.',
        'Doors open on the platform side. At some stations that side flips.',
      ],
    };
  }

  const front =
    dir < 0
      ? `That end is the FRONT, towards ${cityEndName}.`
      : dir > 0
        ? `That end is the REAR on this direction. You are heading away from ${cityEndName}.`
        : 'Front and rear depend on which way the train is pointed.';

  return {
    title: 'TYPICAL 12-CAR',
    lines: [
      `Ladies, first class, and the divyang coach are usually grouped at the ${cityEndName} end. ${front}`,
      'General coaches fill the middle. Luggage and vendors sit toward the outer end.',
      'Some Western and Central trains are 15-car. The extra coaches are at the outer end. On a short platform those doors may not open. If you are unsure, stand inside the 12-car mark.',
      'Which side the doors open changes by station. Read the coach board on the platform pillar.',
    ],
  };
}

function inrBand(stops: number, edges: number[]): number {
  if (stops <= edges[0]) return 10;
  if (stops <= edges[1]) return 15;
  if (stops <= edges[2]) return 20;
  if (stops <= edges[3]) return 30;
  return 40;
}

/** Coarse second-class and metro fare band. Not a tariff. */
export function fareBand(idx: NetworkIndex, plan: RoutePlan): FareRead {
  let railStops = 0;
  let metroStops = 0;
  const legs = Array.isArray(plan?.legs) ? plan.legs : [];
  for (const leg of legs) {
    if (leg.kind !== 'ride') continue;
    const stops = safePositiveStops(leg.stops);
    if (stops === 0) continue;
    const kind = idx.lineMap.get(leg.lineId)?.kind;
    if (kind === 'metro') metroStops += stops;
    else if (kind === 'rail') railStops += stops;
  }

  const parts: string[] = [];
  if (railStops > 0) {
    const rupee = inrBand(railStops, [5, 12, 22, 40]);
    parts.push(`Suburban 2nd class about ₹${rupee}`);
  }
  if (metroStops > 0) {
    const rupee = inrBand(metroStops, [2, 7, 12, 18]);
    parts.push(`metro about ₹${rupee}`);
  }
  if (parts.length === 0) {
    return { title: 'FARE BAND · EST.', detail: 'No ride legs to price.' };
  }
  return {
    title: 'FARE BAND · EST.',
    detail: `${parts.join(' · ').replace(/^./, (c) => c.toUpperCase())}. First class is several times the 2nd-class fare. Buy the real ticket in Mumbai One.`,
  };
}

const NIGHT_METRO_LINES = ['L3', 'L2A', 'L7', 'L1'] as const;

function metroNightNote(now: Date, lineId: string | null): string {
  const clock = now.getHours() * 60 + now.getMinutes();
  const nowMin = clock < SERVICE_DAY_START_MIN ? clock + DAY_MIN : clock;
  const ids = lineId ? [lineId] : NIGHT_METRO_LINES;
  const lines = ids.flatMap((id) => {
    const tt = lineTimetable(id);
    const last = tt ? serviceMinutes(tt.lastTrain) : null;
    return tt && last !== null ? [{ name: own(LAST_TRAIN_NAMES, id) ?? id, tt, last }] : [];
  });
  if (lines.length === 0) return 'Read the station indicator for the last train.';
  const left = lines.filter((l) => l.last > nowMin);
  if (left.length > 0) {
    const times = left.map((l) => `${l.name} ~${formatHHMM12(l.tt.lastTrain)}`).join(', ');
    return `Typical last trains: ${times}. Approximate. Read the station indicator.`;
  }
  if (ids.some((id) => (finalDepartureMin(id) ?? 0) > nowMin)) return 'The last metros are leaving now. Read the station indicator.';
  const first = lines.map((l) => l.tt.firstTrain).sort()[0];
  return `Metro has likely stopped for the night. First trains from about ${formatHHMM12(first)}. Approximate. Read the station indicator.`;
}

/** Approximate last and first trains. Not today's timetable. */
export function nightNote(
  now: Date,
  lineId: string | null,
  mode: 'local' | 'metro' = 'local',
): string | null {
  const h = hourOf(now);
  if (h < 21 && h >= 5) return null;
  if (lineId ? /^(L\d|NM)/.test(lineId) : mode === 'metro') return metroNightNote(now, lineId);

  const late = h >= 21 || h < 1;
  const byLine: Record<string, string> = {
    WR: 'Western towards Churchgate roughly until 12:20 AM, towards Virar until 12:45 AM. First locals from about 4:15 AM.',
    CR: 'Central towards CSMT roughly until 12:15 AM, out of CSMT until 12:40 AM. First locals from about 4:00 AM.',
    CRK: 'Karjat branch thins out before midnight. Do not count on a train after 11:30 PM without reading the board.',
    CRX: 'Kasara branch thins out before midnight. Do not count on a train after 11:30 PM without reading the board.',
    HR: 'Harbour towards CSMT roughly until midnight, and earlier on the Panvel end.',
    HRW: 'Harbour between Wadala and Goregaon thins out before midnight.',
    THR: 'Trans-Harbour is mostly done by 11:40 PM.',
    THR2: 'Trans-Harbour is mostly done by 11:40 PM.',
    UR: 'Uran line is mostly done by 10:40 PM.',
  };

  const specific = own(byLine, lineId) ?? undefined;
  const lead = late
    ? 'Last locals are close.'
    : 'You are in the first-train window.';
  const body =
    specific ??
    'Western and Central last locals are roughly 12:15–12:45 AM. Harbour and Uran finish earlier.';
  return `${lead} ${body} Approximate. Read the station indicator.`;
}

/** Sunday maintenance warning. This app does not store today's railway circular. */
export function sundayBlockNote(now: Date): string | null {
  if (now.getDay() !== 0) return null;
  return 'Sunday. A mega block often closes one corridor from late morning into the afternoon. This app does not have today’s railway circular. Read the station board before you leave.';
}

/** True on a weekday morning when an automatic work alarm is appropriate to offer. */
export function weekdayArmReady(now: Date, atHome: boolean, enabled: boolean): boolean {
  if (!enabled || !atHome || !isWeekday(now)) return false;
  const h = hourOf(now);
  return h >= 7 && h < 11;
}

export type CommuteTarget = 'home' | 'work';

/** Which commute to promote: work on weekday mornings near home, home on weekday evenings near work. */
export function suggestedCommute(
  now: Date,
  nearHome: boolean,
  nearWork: boolean,
): CommuteTarget | null {
  if (!isWeekday(now)) return null;
  const h = hourOf(now);
  if (nearHome && h >= 7 && h < 11) return 'work';
  if (nearWork && h >= 17 && h < 21) return 'home';
  return null;
}

export function leaveByText(rideMinutes: number, arriveHHMM: string, now: Date): string {
  const match = /^(\d{2}):(\d{2})$/.exec(arriveHHMM);
  if (!match) return 'Set an arrive-by time.';
  const hours = Number(match[1]);
  const mins = Number(match[2]);
  if (hours > 23 || mins > 59) return 'Set an arrive-by time.';

  const arrive = new Date(now);
  arrive.setHours(hours, mins, 0, 0);
  // At 23:45, "00:30" means after midnight. A time only just gone is still a missed one.
  if (now.getTime() - arrive.getTime() > 12 * 60 * 60_000) arrive.setDate(arrive.getDate() + 1);
  if (arrive.getTime() <= now.getTime()) return 'That arrive time has already passed today.';

  const safeRide = Number.isFinite(rideMinutes) && rideMinutes > 0 ? rideMinutes : 0;
  const bufferMin = safeRide + 4;
  const leave = new Date(arrive.getTime() - bufferMin * 60_000);
  const fmt = (d: Date): string => formatClock12(d.getTime());

  if (leave.getTime() <= now.getTime()) {
    return `Leave now to reach by ${fmt(arrive)}. The ride is about ${safeMinutes(safeRide)} min plus 4 min to the platform.`;
  }
  return `Leave by ${fmt(leave)} to arrive by ${fmt(arrive)}. Ride about ${safeMinutes(safeRide)} min plus 4 min to the platform.`;
}

/** Suggest a nearby station on another corridor when the walk beats staying put. */
export function fasterWalk(
  idx: NetworkIndex,
  originId: string,
  destId: string,
  nearby: { stationId: string; distM: number }[],
  opts: RouteOptions,
): WalkShortcut | null {
  const direct = planRoute(idx, originId, destId, opts);
  if (!direct) return null;
  const originLines = new Set(idx.byStation.get(originId) ?? []);

  let best: WalkShortcut | null = null;
  for (const item of nearby) {
    if (item.stationId === originId || item.distM > 900) continue;
    const lines = idx.byStation.get(item.stationId) ?? [];
    const different = lines.some((id) => !originLines.has(id));
    if (!different) continue;
    const walkMin = walkMinutes(item.distM);
    if (walkMin > 12) continue;
    const via = planRoute(idx, item.stationId, destId, opts);
    if (!via) continue;
    const save = Math.round(direct.totalMinutes - (walkMin + via.totalMinutes));
    if (save < 5) continue;
    if (!best || save > best.saveMin) {
      best = { stationId: item.stationId, walkMin, saveMin: save };
    }
  }
  return best;
}

/**
 * Plan from the next station after the one you passed.
 * With no destination, the plan rides back to the stop you missed.
 */
export function missedStop(
  idx: NetworkIndex,
  input: MissedStopInput,
  opts: RouteOptions,
): { plan: RoutePlan; originId: string; passedId: string } | null {
  if (!input?.line || !Array.isArray(input.line.stations) || input.line.stations.length === 0) {
    return null;
  }
  const { line, dir } = input;
  if (dir !== 1 && dir !== -1) return null;
  let passedId: string | null = null;
  let originId: string | null = null;

  if (input.state === 'between') {
    passedId = dir > 0 ? (input.fromId ?? null) : (input.toId ?? null);
    originId = dir > 0 ? (input.toId ?? null) : (input.fromId ?? null);
  } else if (input.stationId) {
    const at = line.stations.indexOf(input.stationId);
    if (at < 0) return null;
    passedId = input.stationId;
    const next = at + dir;
    originId = next >= 0 && next < line.stations.length ? line.stations[next] : null;
  }

  if (!passedId || !originId) return null;
  const destId = input.destId && input.destId !== originId ? input.destId : passedId;
  if (destId === originId) return null;
  const plan = planRoute(idx, originId, destId, opts);
  if (!plan) return null;
  return { plan, originId, passedId };
}

export function liveShareText(parts: {
  lineName: string | null;
  place: string;
  next: string | null;
  towards: string | null;
  dest: string | null;
  minutes: number | null;
}): string {
  const bits = ['STN. Mumbai'];
  bits.push(parts.lineName ? `On ${parts.lineName}` : 'Off the mapped network');
  bits.push(parts.place);
  if (parts.next) bits.push(`next ${parts.next}`);
  if (parts.towards) bits.push(`towards ${parts.towards}`);
  if (parts.dest) {
    const mins =
      parts.minutes != null && Number.isFinite(parts.minutes)
        ? `, about ${safeMinutes(parts.minutes)} min`
        : '';
    bits.push(`going to ${parts.dest}${mins}`);
  }
  return `${bits.join('. ')}.`;
}

export interface LineTimetable {
  firstTrain: string;
  lastTrain: string;
  peakEveryMin: string;
  offPeakEveryMin: string;
  note?: string;
}

const TIMETABLES: Record<string, LineTimetable> = {
  WR: { firstTrain: '04:15', lastTrain: '00:45', peakEveryMin: '3–4 min', offPeakEveryMin: '7–12 min', note: 'Dahanu trains run far less often past Virar.' },
  CR: { firstTrain: '04:00', lastTrain: '00:40', peakEveryMin: '3–5 min', offPeakEveryMin: '8–14 min', note: 'Check fast indicator for Kalyan vs Thane.' },
  CRK: { firstTrain: '04:20', lastTrain: '23:30', peakEveryMin: '15–20 min', offPeakEveryMin: '30–45 min', note: 'Thins out fast before midnight.' },
  CRX: { firstTrain: '04:25', lastTrain: '23:25', peakEveryMin: '18–25 min', offPeakEveryMin: '35–50 min', note: 'Check Kalyan board for Kasara vs Titwala.' },
  HR: { firstTrain: '04:10', lastTrain: '00:05', peakEveryMin: '4–6 min', offPeakEveryMin: '10–15 min', note: 'Panvel locals end slightly earlier than Vashi.' },
  HRW: { firstTrain: '04:30', lastTrain: '23:45', peakEveryMin: '12–15 min', offPeakEveryMin: '18–25 min', note: 'Wadala–Goregaon / Andheri branch.' },
  THR: { firstTrain: '05:00', lastTrain: '23:40', peakEveryMin: '10–15 min', offPeakEveryMin: '20–30 min' },
  THR2: { firstTrain: '05:15', lastTrain: '23:30', peakEveryMin: '12–18 min', offPeakEveryMin: '20–30 min' },
  UR: { firstTrain: '05:45', lastTrain: '22:40', peakEveryMin: '45–60 min', offPeakEveryMin: '60+ min', note: 'Infrequent corridor — confirm board first.' },
  L1: { firstTrain: '05:30', lastTrain: '23:25', peakEveryMin: '3–4 min', offPeakEveryMin: '6–8 min' },
  L2A: { firstTrain: '05:55', lastTrain: '23:00', peakEveryMin: '6–8 min', offPeakEveryMin: '9–12 min' },
  L2B: { firstTrain: '06:00', lastTrain: '22:30', peakEveryMin: '10–15 min', offPeakEveryMin: '15–20 min', note: 'Phase 1 only.' },
  L3: { firstTrain: '06:30', lastTrain: '22:30', peakEveryMin: '6–8 min', offPeakEveryMin: '9–12 min', note: 'Underground AC corridor (Aqua Line).' },
  L4: { firstTrain: '—', lastTrain: '—', peakEveryMin: '—', offPeakEveryMin: '—', note: 'Upcoming / trial phase.' },
  L7: { firstTrain: '05:55', lastTrain: '23:00', peakEveryMin: '6–8 min', offPeakEveryMin: '9–12 min' },
  L9: { firstTrain: '06:00', lastTrain: '22:30', peakEveryMin: '10–15 min', offPeakEveryMin: '15–20 min', note: 'Phase 1 only.' },
  NM1: { firstTrain: '06:00', lastTrain: '22:00', peakEveryMin: '15 min', offPeakEveryMin: '15–20 min' },
  MONO: { firstTrain: '—', lastTrain: '—', peakEveryMin: '—', offPeakEveryMin: '—', note: 'Suspended in routing.' },
};

/** Typical offline first/last train & headway band (not today's live timetable). */
export function lineTimetable(lineId: string): LineTimetable | null {
  return own(TIMETABLES, lineId);
}

const DAY_MIN = 24 * 60;
/** Service-day rollover: 00:00–04:59 still belongs to the previous evening. */
const SERVICE_DAY_START_MIN = 5 * 60;
const LAST_TRAIN_FROM_MIN = 22 * 60 + 30;
const LAST_TRAIN_LEAD_MIN = 60;

const LAST_TRAIN_NAMES: Record<string, string> = {
  WR: 'Western',
  CR: 'Central',
  CRK: 'Karjat branch',
  CRX: 'Kasara branch',
  HR: 'Harbour',
  HRW: 'Harbour (Goregaon)',
  THR: 'Trans-Harbour',
  THR2: 'Trans-Harbour',
  UR: 'Uran line',
  L1: 'Metro 1',
  L2A: 'Metro 2A',
  L2B: 'Metro 2B',
  L3: 'Metro 3',
  L7: 'Metro 7',
  L9: 'Metro 9',
  NM1: 'Navi Mumbai Metro',
};

function serviceMinutes(hhmm: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!match) return null;
  const mins = Number(match[1]) * 60 + Number(match[2]);
  return mins < SERVICE_DAY_START_MIN ? mins + DAY_MIN : mins;
}

function fmtCountdown(mins: number): string {
  if (mins < 60) return `${mins} min`;
  const rest = mins % 60;
  return rest === 0 ? `${Math.floor(mins / 60)} h` : `${Math.floor(mins / 60)} h ${rest} min`;
}

/**
 * Late-night countdown to the typical last train, from the offline timetable.
 * Shows from 22:30 (or an hour ahead on lines that finish early) until 05:00.
 * With several lines, warns about the one that finishes first. With none, lists the main lines.
 */
export function lastTrainBanner(
  now: Date,
  lineIds: readonly string[],
  mode: 'local' | 'metro' = 'local',
): string | null {
  const clock = now.getHours() * 60 + now.getMinutes();
  const nowMin = clock < SERVICE_DAY_START_MIN ? clock + DAY_MIN : clock;
  const known = lineIds.length > 0;
  const ids = known ? lineIds : mode === 'metro' ? ['L1', 'L2A', 'L3', 'L7'] : ['WR', 'CR', 'HR'];

  const lines = ids
    .flatMap((id) => {
      const time = lineTimetable(id)?.lastTrain;
      const last = time ? serviceMinutes(time) : null;
      return time && last !== null ? [{ name: own(LAST_TRAIN_NAMES, id) ?? id, time, last, end: Math.max(last, finalDepartureMin(id) ?? 0) }] : [];
    })
    .sort((a, b) => a.last - b.last);
  if (lines.length === 0) return null;

  const first = lines[0];
  if (nowMin < Math.min(LAST_TRAIN_FROM_MIN, first.last - LAST_TRAIN_LEAD_MIN)) return null;

  if (!known) {
    const left = lines.filter((l) => l.last > nowMin);
    // One direction often runs later than the other, so nobody is told to give up too early.
    if (left.length === 0 && lines.some((l) => l.end > nowMin)) return 'The last trains are leaving now. Check the platform board.';
    return left.length === 0
      ? 'Typical last trains have likely gone. Check the platform board.'
      : `Last train window · typically ${left.map((l) => `${l.name} ~${formatHHMM12(l.time)}`).join(', ')}. Check the platform board.`;
  }

  const minsLeft = first.last - nowMin;
  if (minsLeft <= 0 && first.end > nowMin) return `${first.name}: the last trains are leaving now. Check the platform board.`;
  return minsLeft > 0
    ? `Last train window · ${first.name} typically ~${formatHHMM12(first.time)}, about ${fmtCountdown(minsLeft)} left. Check the platform board.`
    : `${first.name}: typical last train (~${formatHHMM12(first.time)}) has likely gone. Check the platform board.`;
}

const SHORT_LOOP_TRAPS: Record<string, string> = {
  r_andheri: 'Many WR locals turn back at Andheri. Read the board if you are going past Andheri.',
  r_borivali: 'Half of WR fast/slow locals terminate at Borivali. Confirm Virar/Bhayandar if heading north.',
  r_bandra: 'Some peak-hour WR and Harbour locals terminate at Bandra.',
  r_dadar: 'Several Central/Western locals start or short-terminate at Dadar during peak hours.',
  r_kurla: 'Central slow locals frequently terminate at Kurla. Watch for the “K” board.',
  r_thane: 'Many Central trains terminate at Thane before Kalyan. Check the platform indicator.',
  r_kalyan: 'Junction split: read the indicator for Karjat, Kasara, Titwala, or Badlapur.',
  r_wadalaroad: 'Harbour trains split toward Panvel/Vashi vs Andheri/Goregaon here.',
  r_vashi: 'Not every Harbour train goes past Vashi to Belapur or Panvel.',
  r_nerul: 'Harbour and Uran branch split here. An Uran train never goes to Panvel or CSMT.',
  r_seawoods: 'Uran branch diverges at Seawoods-Darave. Confirm your train is bound for Uran, not Belapur/Panvel.',
  r_goregaon: 'Harbour branch terminates at Goregaon; WR fast locals often skip it.',
  r_virar: 'Most northern WR locals end at Virar; only select trains continue to Dahanu Road.',
  r_ghatkopar: 'Check whether your Central train terminates at Ghatkopar or Thane.',
  r_belapur: 'Uran branch splits just south of Belapur CBD. Confirm destination before boarding.',
};

/** Short-loop / terminating train trap warning for a station or route endpoint. */
export function shortLoopTrap(stationId: string | null): string | null {
  return own(SHORT_LOOP_TRAPS, stationId);
}

export interface FareBreakdown {
  railSecond: number | null;
  railReturn: number | null;
  railFirst: number | null;
  railAc: number | null;
  railPassMonthly: number | null;
  metroSingle: number | null;
  metroReturn: number | null;
  /** True when the Metro fare is the operator's own station-pair fare, not our estimate. */
  metroOfficial: boolean;
  summary: string;
}

function railAcBand(stops: number): number {
  if (stops <= 4) return 35;
  if (stops <= 9) return 50;
  if (stops <= 16) return 75;
  if (stops <= 26) return 95;
  return 115;
}

function railFirstBand(stops: number): number {
  if (stops <= 5) return 50;
  if (stops <= 12) return 70;
  if (stops <= 22) return 105;
  if (stops <= 40) return 145;
  return 185;
}

/**
 * Every fare the app shows comes from here, so two screens can never disagree. Metro uses the
 * operator's station-pair fare once `metro-fares.json` is loaded; rail is a slab estimate.
 */
export function fareBreakdown(idx: NetworkIndex, plan: RoutePlan): FareBreakdown {
  let railStops = 0;
  let metroStops = 0;
  const legs = Array.isArray(plan?.legs) ? plan.legs : [];
  for (const leg of legs) {
    if (leg.kind !== 'ride') continue;
    const stops = safePositiveStops(leg.stops);
    if (stops === 0) continue;
    const kind = idx.lineMap.get(leg.lineId)?.kind;
    if (kind === 'metro') metroStops += stops;
    else if (kind === 'rail') railStops += stops;
  }

  const railSecond = railStops > 0 ? inrBand(railStops, [5, 12, 22, 40]) : null;
  const railReturn = railSecond !== null ? railSecond * 2 : null;
  const railFirst = railStops > 0 ? railFirstBand(railStops) : null;
  const railAc = railStops > 0 ? railAcBand(railStops) : null;
  const railPassMonthly = railSecond !== null ? Math.round(railSecond * 22 / 10) * 10 : null;
  const metroLegs = legs.filter(
    (leg): leg is RideLeg => leg.kind === 'ride' && idx.lineMap.get(leg.lineId)?.kind === 'metro',
  );
  const official = getExactMetroTripFare(metroLegs);
  const metroSingle = official ?? (metroStops > 0 ? inrBand(metroStops, [2, 7, 12, 18]) : null);
  const metroReturn = metroSingle !== null ? metroSingle * 2 : null;

  const bits: string[] = [];
  if (railSecond !== null) bits.push(`Rail 2nd ₹${railSecond}`);
  if (metroSingle !== null) bits.push(`Metro ₹${metroSingle}`);
  const allOfficial = railSecond === null && official !== null;
  const summary = allOfficial
    ? `Metro ₹${official} · official`
    : bits.length > 0 ? `Est. ${bits.join(' + ')}` : 'Est. —';

  return {
    railSecond,
    railReturn,
    railFirst,
    railAc,
    railPassMonthly,
    metroSingle,
    metroReturn,
    metroOfficial: official !== null,
    summary,
  };
}

/** Generates a shareable hash route URL path relative to current origin. */
export function routeShareUrl(tab: 'map' | 'route', fromId: string, toId: string): string {
  const params = new URLSearchParams({ from: fromId, to: toId });
  const hash = `#${tab}?${params.toString()}`;
  if (typeof window !== 'undefined' && window.location) {
    return `${shareBase()}${hash}`;
  }
  return hash;
}

/** Looks up transfer metadata (walk minutes, note) between two stations. */
export function transferMeta(
  idx: NetworkIndex,
  fromId: string,
  toId: string,
): { minutes: number; note?: string } | null {
  const transfers = idx?.data?.transfers;
  if (!Array.isArray(transfers)) return null;
  const found = transfers.find(
    (t) =>
      (t.from === fromId && t.to === toId) ||
      (t.from === toId && t.to === fromId),
  );
  if (!found) return null;
  return {
    minutes: safeMinutes(found.walkMin),
    ...(found.note ? { note: found.note } : {}),
  };
}

export function routeShareText(fromName: string, toName: string, plan: RoutePlan): string {
  const stops = Number.isFinite(plan?.totalStops) ? Math.max(0, Math.round(plan.totalStops)) : 0;
  const changes = Number.isFinite(plan?.changes) ? Math.max(0, Math.round(plan.changes)) : 0;
  const stopLabel = stops === 1 ? 'stop' : 'stops';
  const chgLabel = changes === 1 ? 'change' : 'changes';
  const minsPart =
    Number.isFinite(plan?.totalMinutes) && plan.totalMinutes > 0
      ? `About ${Math.max(1, Math.round(plan.totalMinutes))} min, `
      : '';
  return `STN. Mumbai. ${fromName} to ${toName}. ${minsPart}${stops} ${stopLabel}, ${changes} ${chgLabel}.`;
}
