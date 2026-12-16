export type VerifySource = 'datameet' | 'osm' | 'approx';
export type LineStatus = 'live' | 'partial' | 'upcoming' | 'suspended';

export interface Station {
  id: string;
  name: string;
  lat: number;
  lng: number;
  verified: VerifySource;
  mx: number; // schematic X coordinate
  my: number; // schematic Y coordinate
  lp?: 'r' | 'l' | 't' | 'b'; // schematic label anchor
}

export interface LineDef {
  id: string;
  code: string;
  family: string;
  name: string;
  color: string;
  kind: 'metro' | 'rail' | 'mono';
  avgSpeedKmh: number;
  fastSpeedKmh?: number;
  fastStops?: string[]; // ordered subset of station IDs served by Fast locals
  underground: boolean;
  status: LineStatus;
  statusNote?: string;
  stations: string[];
}

export interface Transfer {
  from: string;
  to: string;
  walkMin: number;
  note?: string;
}

export interface NetworkData {
  stations: Station[];
  lines: LineDef[];
  transfers: Transfer[];
}
