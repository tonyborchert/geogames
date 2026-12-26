/** Hand-made decisions for country subdivisions. */
export type Props = Record<string, any>;

const NO_MERGED: Record<string, string> = {
  '01': '31', '02': '32', '06': '33', '04': '34', '05': '34', '07': '39', '08': '40', '09': '42', '10': '42', '12': '46', '14': '46', '16': '50', '17': '50',
  '03': '03', '11': '11', '15': '15', '18': '18', '19': '55', '20': '56',
};
const PL_ISO: Record<string, string> = { DS: '02', KP: '04', LU: '06', LB: '08', LD: '10', MA: '12', MZ: '14', OP: '16', PK: '18', PD: '20', PM: '22', SL: '24', SK: '26', WN: '28', WP: '30', ZP: '32' };
const RENAMED: Record<string, string> = {
  'IN-OR': 'IN-OD', 'IN-CT': 'IN-CG', 'IN-TG': 'IN-TS', 'IN-UT': 'IN-UK', 'ZA-NL': 'ZA-KZN', 'ZA-GT': 'ZA-GP', 'MX-DIF': 'MX-CMX',
  // Tiny pieces Natural Earth lists on their own
  'AU-X02~': 'AU-NSW', 'AU-X03~': 'AU-TAS',
  // Gwangju and South Jeolla merged on 2026-07-01; ISO has not published a code yet, so the older one of the province is kept.
  'KR-29': 'KR-46',
  // Natural Earth has the city of Moscow and the region around it the wrong way round.
  'RU-MOS': 'RU-MOW', 'RU-MOW': 'RU-MOS',
};
const FR_CODES: Record<string, string> = { 'FR-COR': 'FR-20R', 'FR-GUF': 'FR-973', 'FR-MTQ': 'FR-972', 'FR-GUA': 'FR-971', 'FR-LRE': 'FR-974', 'FR-MAY': 'FR-976' };
const GB_REGIONS: Record<string, string> = {
  'North East': 'UKC', 'North West': 'UKD', 'Yorkshire and the Humber': 'UKE', 'East Midlands': 'UKF', 'West Midlands': 'UKG', East: 'UKH', 'Greater London': 'UKI', 'South East': 'UKJ', 'South West': 'UKK',
};

/** Natural Earth admin-1 feature → subdivision id, or null to leave it out. */
export function subId(country: string, p: Props): string | null {
  const iso: string = p.iso_3166_2 ?? '';
  switch (country) {
    case 'FRA': { const r = String(p.region_cod).trim(); return FR_CODES[r] ?? r; }
    case 'ITA': return p.region_cod;
    case 'ESP': return iso === 'ES-ML' ? 'ES-ML' : ({ 'ES.VC': 'ES-VC', 'ES.PM': 'ES-IB', 'ES.LO': 'ES-RI', 'ES.MU': 'ES-MC', 'ES.NA': 'ES-NC' } as Record<string, string>)[p.region_cod] ?? String(p.region_cod).replace('.', '-');
    case 'GBR': return p.geonunit === 'Scotland' ? 'GB-SCT' : p.geonunit === 'Wales' ? 'GB-WLS' : p.geonunit === 'Northern Ireland' ? 'GB-NIR' : `GB-${GB_REGIONS[p.region] ?? fail(`GB region ${p.region}`)}`;
    case 'NOR': { const n = NO_MERGED[iso.slice(3)]; return n ? `NO-${n}` : null; }
    case 'POL': return `PL-${PL_ISO[iso.slice(3)] ?? fail(iso)}`;
    case 'NLD': return iso.startsWith('NL-BQ') ? null : iso;
    case 'COL': if (p.name === 'Bogota') return 'CO-DC';
  }
  if (iso.startsWith('UA-')) return null;
  if (iso in RENAMED) return RENAMED[iso]!;
  return iso.includes('~') ? null : iso;
}
function fail(m: string): never { throw new Error(`Unmapped: ${m}`); }

/** Indonesia: provinces created after Natural Earth's edition, as lists of regencies (geoBoundaries ADM2 names). */
export const IDN_NEW: Record<string, string[]> = {
  'ID-KU': ['Nunukan', 'Malinau', 'Bulungan', 'Tana Tidung', 'Kota Tarakan'],
  'ID-PS': ['Merauke', 'Boven Digoel', 'Mappi', 'Asmat'],
  'ID-PT': ['Nabire', 'Puncak Jaya', 'Paniai', 'Mimika', 'Puncak', 'Dogiyai', 'Intan Jaya', 'Deiyai'],
  'ID-PE': ['Jayawijaya', 'Pegunungan Bintang', 'Yahukimo', 'Tolikara', 'Mamberamo Tengah', 'Yalimo', 'Lanny Jaya', 'Nduga'],
  'ID-PD': ['Kota Sorong', 'Sorong', 'Sorong Selatan', 'Raja Ampat', 'Tambrauw', 'Maybrat'],
};

export const EXPECTED: Record<string, number> = {
  DEU: 16, USA: 51, FRA: 18, ESP: 19, CAN: 13, MEX: 32, GBR: 12, ITA: 20, BRA: 27, ARG: 24, AUS: 8, IND: 36, CHN: 31, JPN: 47, CHE: 26, AUT: 9, NLD: 12, POL: 16, TUR: 81,
  RUS: 83, ZAF: 9, IDN: 38, COL: 33, SWE: 21, NOR: 15, KOR: 16,
};

/** Languages whose names count as local. */
export const LANGS: Record<string, string[]> = {
  DEU: ['de'], USA: ['es'], FRA: ['fr'], ESP: ['es', 'ca', 'eu', 'gl'], CAN: ['fr'], MEX: ['es'], GBR: ['cy', 'gd', 'ga'], ITA: ['it'], BRA: ['pt'], ARG: ['es'], AUS: [], IND: ['hi'], CHN: ['zh'], JPN: ['ja'],
  CHE: ['de', 'fr', 'it', 'rm'], AUT: ['de'], NLD: ['nl', 'fy'], POL: ['pl'], TUR: ['tr'], RUS: ['ru'], ZAF: ['af', 'zu'], IDN: ['id'], COL: ['es'], SWE: ['sv'], NOR: ['nb'], KOR: ['ko'],
};

/** Wikidata items that cannot be found by ISO code. */
export const QIDS: Record<string, string> = {
  'GB-SCT': 'Q22', 'GB-WLS': 'Q25', 'GB-NIR': 'Q26', 'GB-UKC': 'Q47983', 'GB-UKD': 'Q47967', 'GB-UKE': 'Q48063', 'GB-UKF': 'Q47994', 'GB-UKG': 'Q48038', 'GB-UKH': 'Q48006', 'GB-UKI': 'Q23306', 'GB-UKJ': 'Q48015', 'GB-UKK': 'Q48026',
  'KR-46': 'Q138870299',
};

/** Words that Wikidata labels carry but a player would not type. The full label stays as an alias. */
export const STRIP: Record<string, RegExp> = {
  POL: / Voivodeship$/, COL: / Department$/, KOR: / Province$/, SWE: / County$/, NOR: / County$/, JPN: / Prefecture$/, CHE: /^Canton of (the )?/i, TUR: / Province$/, ARG: / Province$/, NLD: / \(province\)$/,
};
export const STRIP_DE = /^(Kanton|Provinz|Region|Woiwodschaft|Präfektur|Departamento|Provincia de|Província de|Province of|Canton de|Canton du|Cantone|województwo|Oblast|Republik) | (Provinz|County|län|fylke|ili|Department|lääni|Province|Voivodeship)$/i;

export const SUB_NAMES: Record<string, string> = {
  'PL-02': 'Lower Silesia', 'PL-04': 'Kuyavia-Pomerania', 'PL-14': 'Masovia', 'PL-22': 'Pomerania', 'PL-24': 'Silesia', 'PL-28': 'Warmia-Masuria', 'PL-32': 'West Pomerania',
  'KR-46': 'Jeonnam-Gwangju', 'AR-B': 'Buenos Aires Province', 'AR-C': 'Buenos Aires City', 'IN-DL': 'Delhi', 'CN-XZ': 'Tibet', 'CO-SAP': 'San Andrés and Providencia' };
/** Names that belong to another subdivision in everyday use. */
export const NOT_ALIASES: Record<string, string[]> = { 'AR-C': ['Buenos Aires'] };
export const SUB_ALIASES: Record<string, string[]> = {
  'DE-NW': ['NRW', 'Nordrhein Westfalen'], 'DE-BW': ['BaWü', 'BW'], 'DE-MV': ['Meck-Pomm', 'McPomm', 'MV'], 'DE-RP': ['RLP'],
  'CA-BC': ['BC'], 'CA-PE': ['PEI'], 'CA-NL': ['Newfoundland'], 'CA-NT': ['NWT'], 'AU-NSW': ['NSW'], 'AU-ACT': ['ACT', 'Canberra'], 'AU-WA': ['WA'], 'US-DC': ['Washington DC', 'Washington, D.C.', 'DC'],
  'MX-CMX': ['CDMX', 'Distrito Federal', 'Mexiko-Stadt'], 'MX-MEX': ['Estado de México', 'México', 'Edomex'], 'ZA-KZN': ['KZN', 'Natal'], 'CO-DC': ['Bogota', 'Bogotá D.C.'], 'AR-C': ['CABA', 'Ciudad de Buenos Aires', 'Capital Federal'],
  'FR-PAC': ['PACA'], 'FR-20R': ['Korsika', 'Corse'], 'GB-UKI': ['London', 'Greater London'], 'KR-46': ['Jeonnam', 'South Jeolla', 'Gwangju', 'Jeollanam-do'],
  'CN-NM': ['Nei Mongol'], 'CN-XZ': ['Xizang'], 'ID-JK': ['Jakarta Raya', 'DKI Jakarta'], 'IT-32': ['Trentino-Südtirol', 'Trentino', 'Südtirol'], 'ES-PV': ['Euskadi', 'Pais Vasco'],
};
/** GeoNames id or city name inside the subdivision; null = has no capital. */
export const SUB_CAPITALS: Record<string, string | null> = {
  'GB-UKC': null, 'GB-UKD': null, 'GB-UKE': null, 'GB-UKF': null, 'GB-UKG': null, 'GB-UKH': null, 'GB-UKJ': null, 'GB-UKK': null, 'GB-UKI': 'London', 'KR-46': 'Gwangju',
  // Wikidata names the district with the town hall; for the game the city itself is meant.
  'CN-SH': 'Shanghai', 'CN-BJ': 'Beijing', 'CN-TJ': 'Tianjin', 'CN-CQ': 'Chongqing', 'JP-13': 'Tokyo', 'KR-11': 'Seoul', 'KR-26': 'Busan',
  // Planned seats that are not in use yet
  'ID-PS': 'Merauke', 'ID-PE': 'Wamena', 'ID-BA': 'Denpasar', 'ES-CL': 'Valladolid',
  // Shared or alternating seats: the larger or better known one
  'NO-42': 'Kristiansand', 'IN-LA': 'Leh',
};

/** NUTS codes where Wikidata has none or only part of the region. */
export const NUTS: Record<string, string[]> = { 'IT-32': ['ITH1+ITH2'], 'PL-14': ['PL9', 'PL91+PL92'] };
/** Census figures missing or outdated in Wikidata: Census of India 2011, Scotland's Census 2022. */
export const SUB_POPULATION: Record<string, { value: number; year: number } | null> = {
  'IN-DL': { value: 16787941, year: 2011 }, 'IN-CH': { value: 1055450, year: 2011 }, 'IN-AN': { value: 380581, year: 2011 }, 'IN-UP': { value: 199812341, year: 2011 }, 'GB-SCT': { value: 5436600, year: 2022 },
  // Still the figures from before the 2022 split
  'ID-PA': null, 'ID-PB': null, 'ID-PE': null,
};
/** City outlines here are generalised in the source, so the stated area is better than the drawn one. */
export const GEOMETRY_IS_COARSE = new Set(['KOR']);
/** Land areas (km²) where Wikidata includes the sea, other regions, or nothing, and the outline is too rough. */
export const SUB_AREA: Record<string, number> = {
  'US-HI': 16635, 'US-MA': 20202, 'AR-C': 203, 'ID-JK': 661, 'ID-PS': 117849, 'ID-PT': 61073, 'ID-PE': 51213, 'NO-03': 454, 'ES-CE': 18.5, 'ES-ML': 12.3, 'JP-47': 2282, 'RU-SPE': 1439, 'RU-ARK': 413103,
  'NL-FR': 3340, 'NL-FL': 1412, 'CO-SAP': 52, 'IN-CH': 114,
};
