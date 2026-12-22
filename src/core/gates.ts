import { platformExitGuide } from './everyday';

/**
 * Numbered metro gates, only where a source names them. Nothing here is guessed.
 * Sources, checked December 2026: OpenStreetMap (numbers, sides), Wikipedia station layouts
 * (Line 1 and Marol Naka), and operator posts reported by the Free Press Journal (Cuffe Parade,
 * Worli, Mumbai Central, Acharya Atre Chowk).
 */
export interface Gate {
  no: string;
  /** Landmark, or the side of the station. Empty when only the number is known. */
  near: string;
  stepFree?: boolean;
  closed?: boolean;
}

interface GateLink {
  gates: string[];
  /** `signed`: the gate is named for the connection. `nearest`: closest gate on the map. */
  basis: 'signed' | 'nearest';
}

const g = (no: string, near = '', extra: Partial<Gate> = {}): Gate => ({ no, near, ...extra });
const SF = { stepFree: true };

const GATES: Record<string, Gate[]> = {
  m1_versova: [g('1', 'West side'), g('2', 'East side'), g('3', 'East side'), g('4', 'South-east side'), g('5', 'South-east side')],
  m1_dnnagar: [
    g('1', 'Westside store'),
    g('2', 'Heritage Plaza, Bank of Baroda'),
    g('3', 'Link Road, towards Apna Bazaar'),
    g('4', 'Towards ISKCON temple'),
    g('5', 'Indian Oil building'),
    g('6', 'Towards Four Bungalows, Gurudwara'),
  ],
  m1_andheri: [
    g('1', 'Nagardas Road'),
    g('2', 'Ganesh temple, towards Vishal Hall'),
    g('3', 'Andheri Court'),
    g('4', '', SF),
    g('5A', 'Pay and park'),
    g('5B'),
    g('5C'),
    g('5D', 'Prasadam Hotel'),
    g('5E', 'Towards Agarkar Chowk bus depot'),
  ],
  m1_westernexpresshighway: [
    g('1', 'Landmark Building, Suren Road'),
    g('2', 'Gurunanak petrol pump'),
    g('3', 'Baba House, Summit Business Bay', SF),
    g('4', 'Mehta Industrial Estate, Holy Family Church'),
    g('5', '', { closed: true }),
    g('6', 'Hotel Laxmi Punjab', SF),
    g('7', 'Metro Avenue building'),
    g('8', 'Towards the highway, Maharaja Restaurant'),
  ],
  m1_marolnaka: [
    g('1A', 'Towards the fire brigade, SevenHills Hospital'),
    g('1', 'WeWork, Pearl Academy'),
    g('2', 'SM Centre'),
    g('3', 'Towards Mittal Industrial Estate'),
    g('4', 'Medicare Hospital, Aqua Line'),
    g('5', 'Towards the international airport'),
  ],
  m1_ghatkopar: [
    g('1A', 'Towards LBS Marg, Sarvodaya Hospital', SF),
    g('1B', 'Bata showroom'),
    g('2A', 'Bhau Vadapav'),
    g('2B/3', 'Ghatkopar railway station', SF),
    g('4', 'Khot Gali market'),
  ],
  m2a_andheriwest: [g('A1', 'North side'), g('A2', 'North side')],
  m2a_loweroshiwara: [g('B1', 'South side'), g('B2', 'South side', SF)],
  m2a_oshiwara: [g('A2', 'East side'), g('B1', 'West side'), g('B2', 'West side', SF)],
  m7_aarey: [g('A', 'North side'), g('B', 'South-west side')],
  m7_rashtriyaudyan: [g('B', 'South-west side')],
  m3_marolnaka: [
    g('A1', 'Line 1, Andheri-Kurla Road'),
    g('A2', 'Andheri-Kurla Road, international airport'),
    g('B1', 'Line 1, Pearl Academy'),
    g('B2', 'Marol fire brigade, Marol-Maroshi Road'),
  ],
  m3_csmiat1: [g('A1', 'Airport Terminal 1')],
  m3_santacruz: [g('A1', 'South end', SF), g('A2', 'South end', SF), g('B1', 'North end', SF), g('B2', 'North end', SF)],
  m3_bkc: [g('A1', '', SF), g('A2', '', SF), g('A3'), g('A4'), g('B1')],
  m3_shitaladevimandir: [g('A1', 'South end'), g('A2', 'South end'), g('B1', 'North end'), g('B2', 'North end'), g('B3', 'North end')],
  m3_dadar: [g('A1', '', SF), g('A3'), g('A4')],
  m3_worli: [
    g('A1', 'Worli Police Station'),
    g('A2', 'Kamala Mills Compound'),
    g('B1', 'GlaxoSmithKline'),
    g('B2', 'Dr Ravindra Kulkarni Chowk', SF),
    g('B3', 'Worli Fire Station'),
    g('B4', 'Aditya Birla Centre'),
  ],
  m3_acharyaatrechowk: [g('A1', 'MCGM Engineering Hub'), g('A2', 'MCGM Engineering Hub'), g('A4')],
  m3_mumbaicentral: [g('B4', 'Maratha Mandir')],
  m3_girgaon: [g('B1', 'Girgaon Chowpatty, Kranti Nagar')],
  m3_kalbadevi: [g('A1'), g('B1')],
  m3_csmt: [
    g('A2', 'CSMT, General Post Office'),
    g('A3', 'Ballard Estate, Fort, Bombay Gymkhana', SF),
    g('B1', "Cama and Albless Hospitals, St Xavier's College", SF),
    g('B2', 'Metro INOX cinema, Bombay Hospital'),
  ],
  m3_hutatmachowk: [g('A3', '', SF), g('B2', '', SF), g('B3'), g('B4')],
  m3_churchgate: [g('A2'), g('A4', 'Cricket Club of India, Yashodhan'), g('B1'), g('B2')],
  m3_cuffeparade: [
    g('A1', "St Francis Xavier's Chapel"),
    g('A2', 'Dhobi Ghat, Dr Ambedkar Nagar'),
    g('B1', 'Hotel Ozone Inn'),
    g('B2', 'G.D. Somani School, President Hotel'),
  ],
};

const LINKS: Record<string, GateLink> = {
  'm1_ghatkopar>r_ghatkopar': { gates: ['2B/3'], basis: 'signed' },
  'm1_marolnaka>m3_marolnaka': { gates: ['4'], basis: 'signed' },
  'm3_marolnaka>m1_marolnaka': { gates: ['A1', 'B1'], basis: 'signed' },
  'm3_csmt>r_csmt': { gates: ['A2'], basis: 'signed' },
  'm3_santacruz>r_santacruz': { gates: ['B2'], basis: 'nearest' },
};

const own = <T>(table: Record<string, T>, key: string): T | null =>
  Object.prototype.hasOwnProperty.call(table, key) ? table[key] : null;

/** Gates we can name at this station. Often not the full set. */
export function stationGates(stationId: string): Gate[] {
  return own(GATES, stationId) ?? [];
}

/** All stations that have at least one named gate. */
export function gateStationIds(): string[] {
  return Object.keys(GATES);
}

/** Which gate to use when changing from one station to another. Null when no source says. */
export function changeGateNote(fromId: string, toId: string): string | null {
  const link = own(LINKS, `${fromId}>${toId}`);
  if (!link) return null;
  const names = link.gates.join(' or ');
  return link.basis === 'signed' ? `Leave by gate ${names}` : `Gate ${names} is nearest on the map`;
}

const MY_GATES_KEY = 'stn-my-gates';
export const MY_GATE_MAX = 24;

function readMyGates(): Record<string, string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(MY_GATES_KEY) ?? '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    return Object.fromEntries(
      Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1].length <= MY_GATE_MAX),
    );
  } catch {
    return {};
  }
}

/** The gate the rider saved for this station. */
export function myGate(stationId: string): string | null {
  return own(readMyGates(), stationId) || null;
}

/** Saves the rider's gate, or forgets it when empty. */
export function setMyGate(stationId: string, gate: string | null): void {
  const all = readMyGates();
  const value = (gate ?? '').trim().slice(0, MY_GATE_MAX);
  if (value) all[stationId] = value;
  else delete all[stationId];
  try {
    localStorage.setItem(MY_GATES_KEY, JSON.stringify(all));
  } catch {
    // Storage full or blocked: the choice lasts until the sheet closes.
  }
}

/** "gate B2" for numbered gates, or the rider's own words such as "West exit". */
export function gateLabel(gate: string): string {
  return /^[A-Z]?-?\d{1,2}[A-Z]?(\/\d+[A-Z]?)?$|^[A-Z]$/i.test(gate) ? `gate ${gate}` : gate;
}

/** One line for the alarm and the route: the change gate, else the rider's gate, else the usual note. */
export function exitTip(stationId: string | null, nextId: string | null = null): string | null {
  if (!stationId) return null;
  if (nextId) return changeGateNote(stationId, nextId) ?? platformExitGuide(stationId);
  const mine = myGate(stationId);
  return mine ? `Your exit: ${gateLabel(mine)}` : platformExitGuide(stationId);
}
