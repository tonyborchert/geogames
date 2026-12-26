/** Territories whose flag file is just the parent state's flag: asking for them would be unfair. */
export const NO_OWN_FLAG = new Set(['BES', 'BLM', 'GLP', 'GUF', 'MAF', 'MYT', 'REU', 'SJM', 'SPM', 'WLF']);
/** flag-icons file names that are not simply the ISO alpha-2 code. */
export const FLAG_ICON: Record<string, string> = { XKX: 'xk', SHN: 'sh-hl' };
/** Countries whose subdivisions have no flags of their own in official use; Wikidata lists proposals and banners. */
export const NO_SUB_FLAGS = new Set(['CHN', 'IND', 'TUR', 'ZAF']);
/** Commons file names that replace Wikidata's choice; undefined = no real flag. */
export const SUB_FLAG_FILES: Record<string, string | undefined> = {
  'DE-BY': 'Flag of Bavaria (lozengy).svg', 'AT-9': 'Flag of Vienna (state).svg', 'AT-5': 'Flag of Salzburg (state).svg', 'AT-8': 'Flag of Vorarlberg (state).svg', 'AT-3': 'Flag of Lower Austria (state).svg',
  'SE-S': 'Värmlands län vapenflagga.svg', 'FR-973': undefined, 'FR-974': undefined,
  // Wikidata names no file for these states.
  'MX-AGU': 'Flag of Aguascalientes.svg', 'MX-BCN': 'Flag of Baja California.svg', 'MX-CAM': 'Flag of Campeche.svg', 'MX-CHP': 'Flag of Chiapas.svg', 'MX-COA': 'Flag of Coahuila.svg', 'MX-HID': 'Flag of Hidalgo.svg', 'MX-MIC': 'Flag of Michoacan.svg', 'MX-MOR': 'Flag of Morelos.svg', 'MX-NAY': 'Flag of Nayarit.svg', 'MX-NLE': 'Flag of Nuevo Leon.svg', 'MX-PUE': 'Flag of Puebla.svg', 'MX-SLP': 'Flag of San Luis Potosi.svg', 'MX-SIN': 'Flag of Sinaloa.svg', 'MX-SON': 'Flag of Sonora.svg', 'MX-MEX': 'Flag of the State of Mexico.svg', 'MX-TAM': 'Flag of Tamaulipas.svg', 'MX-ZAC': 'Flag of Zacatecas.svg',
  // Its Commons page states no licence.
  'JP-34': undefined,
  // Logos with the region's name, not flags.
  'FR-IDF': undefined, 'FR-HDF': undefined, 'FR-OCC': undefined, 'FR-976': undefined, 'FR-971': undefined, 'FR-PDL': undefined,
};

/**
 * Flags on which the region's own name can be read at the size the game shows them (170 px high, twice that on sharp screens).
 * They would answer the question they ask, so these territories get no flag. Found by text recognition on renderings and by eye.
 */
export const NAME_ON_FLAG = new Set([
  'GUM',
  'US-AR', 'US-CA', 'US-IA', 'US-ID', 'US-IL', 'US-KS', 'US-KY', 'US-ME', 'US-MT', 'US-ND', 'US-NE', 'US-NH', 'US-NV', 'US-OK', 'US-OR', 'US-SD', 'US-VA', 'US-VT', 'US-WA', 'US-WI', 'US-WV',
  'AR-S', 'BR-PR', 'BR-RJ', 'CO-CUN', 'ID-BA', 'ID-BB', 'ID-BE', 'ID-GO', 'ID-JI', 'ID-KI', 'ID-KR', 'ID-KU', 'ID-NT', 'ID-PA', 'ID-PE', 'ID-PT', 'ID-RI', 'ID-SA', 'ID-ST', 'ID-SU', 'ID-BT', 'ID-JT', 'ID-NB', 'ID-SG', 'ID-SN', 'ID-JA', 'ID-LA', 'ID-PB', 'ID-PD', 'ID-PS', 'ID-SB', 'ID-SR', 'ID-SS', 'ID-YO', 'IT-45', 'IT-62', 'IT-67', 'IT-75', 'IT-78', 'MX-BCN', 'MX-COA', 'MX-NLE', 'MX-PUE', 'MX-SIN', 'MX-SON', 'MX-TLA',
  'KR-26', 'KR-27', 'KR-28', 'KR-30', 'KR-31', 'KR-41', 'KR-42', 'KR-43', 'KR-44', 'KR-45', 'KR-47', 'KR-48', 'KR-49', 'KR-50', 'NO-03',
]);
