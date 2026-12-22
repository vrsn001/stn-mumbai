export type UiLang = 'en' | 'mr' | 'hi';

export interface UiStrings {
  local: string;
  metro: string;
  night: string;
  day: string;
  ticket: string;
  gpsOff: string;
  gpsLive: string;
  gpsLocking: string;
  tabHere: string;
  tabRoute: string;
  tabMap: string;
  tabLines: string;
  startGps: string;
  stopGps: string;
  demoRide: string;
  stopDemo: string;
  more: string;
  nearby: string;
  helplines: string;
  testAlarm: string;
  batterySaver: string;
  travelTips: string;
  travelBy: string;
  both: string;
  bus: string;
  tripTools: string;
  coachGuide: string;
  towardsTown: string;
  awayFromTown: string;
  routeTitle: string;
  from: string;
  to: string;
  startAlarm: string;
  showOnMap: string;
  shareRoute: string;
  localNearby: string;
  metroNearby: string;
  alarmChangeAt: string;
  alarmNextStop: string;
  alarmGetOff: string;
  alarmGotOff: string;
}

const EN: UiStrings = {
  local: 'Local',
  metro: 'Metro',
  night: 'Night',
  day: 'Day',
  ticket: 'Ticket',
  gpsOff: 'GPS off',
  gpsLive: 'GPS live',
  gpsLocking: 'Locking GPS…',
  tabHere: 'Here',
  tabRoute: 'Route',
  tabMap: 'Map',
  tabLines: 'Lines',
  startGps: 'Start GPS',
  stopGps: 'Stop GPS',
  demoRide: 'Demo ride',
  stopDemo: 'Stop demo',
  more: 'More',
  nearby: 'Nearby',
  helplines: 'Helplines & SOS',
  testAlarm: 'Test alarm',
  batterySaver: 'Battery saver',
  travelTips: 'Travel tips',
  travelBy: 'I travel by',
  both: 'Both',
  bus: 'Bus',
  tripTools: 'Trip tools',
  coachGuide: 'Coach guide (12-car typical)',
  towardsTown: 'Towards city',
  awayFromTown: 'Away from city',
  routeTitle: 'Route',
  from: 'From',
  to: 'To',
  startAlarm: 'Start trip alarm',
  showOnMap: 'Show on map',
  shareRoute: 'Share route',
  localNearby: 'Local nearby',
  metroNearby: 'Metro nearby',
  alarmChangeAt: 'Change at',
  alarmNextStop: 'Next stop',
  alarmGetOff: 'Get off',
  alarmGotOff: 'Got off',
};

const MR: UiStrings = {
  local: 'लोकल',
  metro: 'मेट्रो',
  night: 'रात्र',
  day: 'दिवस',
  ticket: 'तिकीट',
  gpsOff: 'GPS बंद',
  gpsLive: 'GPS सुरू',
  gpsLocking: 'GPS शोधत आहे…',
  tabHere: 'इथे',
  tabRoute: 'मार्ग',
  tabMap: 'नकाशा',
  tabLines: 'लाईन्स',
  startGps: 'GPS सुरू करा',
  stopGps: 'GPS थांबवा',
  demoRide: 'डेमो प्रवास',
  stopDemo: 'डेमो थांबवा',
  more: 'अधिक',
  nearby: 'जवळपास',
  helplines: 'हेल्पलाईन व मोफत माहिती',
  testAlarm: 'अलार्म तपासा',
  batterySaver: 'बॅटरी बचत',
  travelTips: 'प्रवास टिप्स',
  travelBy: 'माझा प्रवास',
  both: 'दोन्ही',
  bus: 'बस',
  tripTools: 'प्रवास साधने',
  coachGuide: 'डब्यांची स्थिती (१२ डबे अंदाजे)',
  towardsTown: 'शहराकडे',
  awayFromTown: 'शहराबाहेर',
  routeTitle: 'मार्ग',
  from: 'कुठून',
  to: 'कुठे',
  startAlarm: 'ट्रिप अलार्म सुरू करा',
  showOnMap: 'नकाशावर पहा',
  shareRoute: 'मार्ग शेअर करा',
  localNearby: 'जवळची लोकल',
  metroNearby: 'जवळची मेट्रो',
  alarmChangeAt: 'येथे बदला',
  alarmNextStop: 'पुढील थांबा',
  alarmGetOff: 'उतरा',
  alarmGotOff: 'उतरलो',
};

const HI: UiStrings = {
  local: 'लोकल',
  metro: 'मेट्रो',
  night: 'रात',
  day: 'दिन',
  ticket: 'टिकट',
  gpsOff: 'GPS बंद',
  gpsLive: 'GPS चालू',
  gpsLocking: 'GPS ढूँढ रहा है…',
  tabHere: 'यहाँ',
  tabRoute: 'रूट',
  tabMap: 'नक्शा',
  tabLines: 'लाइन्स',
  startGps: 'GPS शुरू करें',
  stopGps: 'GPS रोकें',
  demoRide: 'डेमो यात्रा',
  stopDemo: 'डेमो रोकें',
  more: 'अधिक',
  nearby: 'आसपास',
  helplines: 'हेल्पलाइन व मुफ्त जानकारी',
  testAlarm: 'अलार्म जांचें',
  batterySaver: 'बैटरी सेवर',
  travelTips: 'यात्रा टिप्स',
  travelBy: 'मेरी यात्रा',
  both: 'दोनों',
  bus: 'बस',
  tripTools: 'यात्रा टूल्स',
  coachGuide: 'कोच स्थिति (12 डिब्बे अनुमानित)',
  towardsTown: 'शहर की ओर',
  awayFromTown: 'शहर से बाहर',
  routeTitle: 'रूट',
  from: 'कहाँ से',
  to: 'कहाँ तक',
  startAlarm: 'ट्रिप अलार्म शुरू करें',
  showOnMap: 'नक्शे पर देखें',
  shareRoute: 'रूट शेयर करें',
  localNearby: 'पास की लोकल',
  metroNearby: 'पास की मेट्रो',
  alarmChangeAt: 'यहाँ बदलें',
  alarmNextStop: 'अगला स्टेशन',
  alarmGetOff: 'उतरें',
  alarmGotOff: 'उतर गए',
};

export const UI_STRINGS: Record<UiLang, UiStrings> = {
  en: EN,
  mr: MR,
  hi: HI,
};

/** Returns localized UI strings for English, Marathi, or Hindi. */
export function t(lang: UiLang = 'en'): UiStrings {
  return UI_STRINGS[lang] ?? EN;
}
