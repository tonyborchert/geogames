/** Territories whose flag file is just the parent state's flag: asking for them would be unfair. */
export const NO_OWN_FLAG = new Set(['BES', 'BLM', 'GLP', 'GUF', 'MAF', 'MYT', 'REU', 'SJM', 'SPM', 'WLF']);
/** flag-icons file names that are not simply the ISO alpha-2 code. */
export const FLAG_ICON: Record<string, string> = { XKX: 'xk', SHN: 'sh-hl' };
/** Countries whose subdivisions have no flags of their own in official use; Wikidata lists proposals and banners. */
export const NO_SUB_FLAGS = new Set(['CHN', 'IND', 'TUR', 'ZAF']);
/** Commons file names that replace Wikidata's choice; undefined = no real flag. */
export const SUB_FLAG_FILES: Record<string, string | undefined> = {
  'DE-BY': 'Flag of Bavaria (lozengy).svg', 'AT-9': 'Flag of Vienna (state).svg', 'AT-5': 'Flag of Salzburg (state).svg', 'AT-8': 'Flag of Vorarlberg (state).svg', 'AT-3': 'Flag of Lower Austria (state).svg',
  'SE-S': 'Värmlands län vapenflagga.svg', 'FR-971': 'Flag of Guadeloupe (Local).svg', 'FR-973': undefined, 'FR-974': undefined,
  // Logos with the region's name, not flags.
  'FR-IDF': undefined, 'FR-HDF': undefined, 'FR-OCC': undefined, 'FR-976': undefined,
};
