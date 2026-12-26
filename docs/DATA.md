# Data

Everything in `public/data` is made by `npm run data` (`scripts/build-data.ts`, parts in `scripts/data/`) in the shapes of `shared/types.ts`. Do not edit the output by hand; change `scripts/data/config.ts`, `subconfig.ts` or `flagconfig.ts` and rebuild.

| File | Content |
|---|---|
| `world.json` | regions, stat definitions, 245 countries and territories |
| `geo/world.topo.json` | their outlines, object `territories`, feature id = `Territory.id` |
| `borders.json` | up to 40 points along each land border, from the unsimplified outlines |
| `cities.json` | about 26,000 cities, by population |
| `sub/<A3>.json`, `geo/sub-<A3>.topo.json` | first-level subdivisions of 26 countries |
| `flags/<id>.svg` or `.png`, `flags/credits.json` | flags; the credits name file, licence and author of each Wikimedia Commons flag |

## Sources and attribution

| Source | Used for | Licence | Attribution to show |
|---|---|---|---|
| [Natural Earth](https://www.naturalearthdata.com) 10m | outlines, borders | public domain | Made with Natural Earth |
| [GeoNames](https://www.geonames.org) cities15000, alternateNamesV2 | cities, their other names | CC BY 4.0 | City data © GeoNames, CC BY 4.0 |
| [World Bank](https://data.worldbank.org) API v2 | country stats, latest value of each, 2014 or newer | CC BY 4.0 | Statistics: World Bank, CC BY 4.0 |
| [Wikidata](https://www.wikidata.org) | subdivision names, capitals, areas, population; population of some territories | CC0 | Wikidata |
| [Eurostat](https://ec.europa.eu/eurostat) `demo_r_pjanaggr3` | population of European and Turkish regions | CC BY 4.0 | Regional population © European Union, Eurostat |
| [mledoze/countries](https://github.com/mledoze/countries) | country names, areas, UN membership | ODbL 1.0 | Country names and areas: mledoze/countries, ODbL |
| [geoBoundaries](https://www.geoboundaries.org) (BPS, WFP, OCHA) | Indonesia's 38 provinces | CC BY 3.0 IGO | Indonesian boundaries: BPS / OCHA via geoBoundaries, CC BY 3.0 IGO |
| [flag-icons](https://flagicons.lipis.dev) | country flags | MIT | Flags: flag-icons (MIT) |
| [Wikimedia Commons](https://commons.wikimedia.org) | subdivision flags | per file, see `flags/credits.json` | Regional flags: Wikimedia Commons contributors |

ODbL is share-alike for databases: `world.json` contains names and areas from mledoze/countries, so it may be reused under ODbL 1.0.

## Rebuilding

```
npm run data
```

Needs `unzip` and, the first time, about 300 MB of downloads. They are kept in `.cache/dl`, and later runs take well under a minute. A cached file is never refreshed on its own: delete it (or all of `.cache/dl`) to get newer data.
Wikimedia limits how many flag originals an anonymous client may fetch; the build waits as long as the server asks, so a first run can take a long time in the flag step. `OFFLINE_FLAGS=1 npm run data` uses only cached flags and leaves the others out.
The build stops if a country's subdivision count changes, if a shape has no territory or the other way round, or if an expected source polygon is gone. It prints differences between its sources (capitals, areas, borders) for a person to read. `npx vitest run tests/data` checks the shipped files.

SVG flags are refused if they hold scripts, event handlers, embedded images, `foreignObject`, entities, or references to anything outside the file. Refused or large (over 60 kB) ones are replaced by Commons' own PNG rendering.

## Decisions

**Who counts.** Tiers 1 and 2 are the 193 UN members, the Vatican, Palestine, Kosovo and Taiwan. Tier 3 has 48 dependent or disputed territories people could name, including Antarctica and Western Sahara. Uninhabited rocks (Bouvet, Heard, Clipperton, the US minor islands, Paracel and Spratly Islands, French Southern Lands, British Indian Ocean Territory) are left out.

**Disputed borders** are simplified to one line each. This is a game's choice, not a statement:
- Crimea is Ukraine, the Golan Heights are Syria, all of Western Sahara is one territory. Natural Earth draws the state in control instead.
- Somaliland is part of Somalia. Northern Cyprus, the UN buffer zone and the British bases are part of Cyprus. Baikonur is Kazakhstan, Guantánamo is Cuba.
- Kashmir, Aksai Chin and Arunachal Pradesh follow the lines of control, with the Siachen Glacier in India. The unsettled piece of the Patagonian ice field is drawn with Chile, Bir Tawil with Egypt.

**Overseas parts** with their own ISO code (French Guiana, Réunion, Greenland, Puerto Rico ...) are separate tier-3 territories, so France does not border Brazil. The Canaries, Azores and Madeira stay with Spain and Portugal. Spain borders Morocco at Ceuta and Melilla. Botswana–Zambia and China–Macau are added by hand because the source is too coarse for them.

**Capitals.** One per territory: Pretoria, Sucre, Amsterdam, Sri Jayewardenepura Kotte, Jerusalem, Ramallah, Laayoune, Ciudad de la Paz (Equatorial Guinea since 2026). Antarctica, Tokelau, Sejong and the regions of England have none. Chandigarh is the capital of Punjab and Haryana but lies in neither. Regions with two seats use the larger or better known one.

**Areas of continents.** Turkey, Russia, Cyprus and the Caucasus are in Europe and in Asia. Egypt and Turkey are also in the Middle East. Central America is the seven countries without Mexico. A few African countries are in two sub-regions.

**Subdivisions.** France 18 regions, Spain 17 communities and 2 cities, Italy 20 regions, UK 3 nations and 9 English regions (`GB-UKC` ... are ITL codes, ISO has none), Norway its 15 counties of 2024, Indonesia its 38 provinces of 2022, South Korea 16 units since Gwangju and South Jeolla merged on 1 July 2026 (ISO has no code yet; `KR-46` is kept). China is the 31 mainland units.

**Cities** have at least 18,000 people or are a capital. Districts, and suburbs within 18 km of a metropolis more than six times their size, are left out. Populations are GeoNames' and mix city and metropolitan figures; about 35 that held a whole district or province are corrected (`CITY_POP`), and districts entered as towns are dropped (`NOT_CITIES`). Both lists come from comparing every city over 200,000 with Wikidata, which has no figure for many of them, so smaller outliers can remain.

## Known compromises

- Subdivision populations come from different years; each value carries its year. India is mostly the 2011 census (the latest), Mexico partly 2010 and 2015. Papua's six provinces: five have no population, because published figures predate the split.
- Subdivision areas are the stated figure that best fits the drawn outline, so some include inland waters and some do not.
- Natural Earth generalises Korean city outlines (Incheon, Busan, Daegu).
- No highest elevation: no authoritative list was available, so `elevationMax` is not in `statDefs`.
- Taiwan has population, area and density only.
- No flags where the file is only the parent state's flag (French overseas parts, Svalbard, Caribbean Netherlands), and none for regions of China, India, Turkey and South Africa, which have no flags in common official use. The regions of England and Northern Ireland have none, and neither do nine French regions: French Guiana, Réunion, Grand Est, and those that only use a logo with their name (Guadeloupe, Mayotte, Île-de-France, Hauts-de-France, Occitanie, Pays de la Loire). Most Mexican state flags are the state's arms on white, as used in practice; few are fixed by law.
- Subdivision flags are incomplete until every file has been fetched from Commons; territories without one have no `flag`. The build log lists them as `not cached`, and `PENDING_FLAGS` in `tests/data.test.ts` names the countries concerned.
- Flags on which the region's name can be read at the size the game shows them have been left out, because they answer the question: 21 US states, Guam, seven South Korean regions, some Indonesian provinces, seven Mexican states, five Italian regions and a few others (`NAME_ON_FLAG` in `flagconfig.ts`). They were found with text recognition on renderings 340 px high and by eye. Lettering too small to read (Florida) and national flags (Nicaragua, El Salvador) stay.
- `fonttools/region-flags`, a public-domain copy of Wikipedia flags, was considered as a mirror. It is not used: of the countries here it covers only AU, CA, CO, DE, ES, GB, MX and US, and it was last updated in May 2024.
- Some national flags are nearly the same at small size: Chad and Romania, Indonesia and Monaco.
- Shapes that cross 180° (Russia, Fiji, Antarctica) are split there. A border drawn around each polygon shows a line along the 180th meridian unless segments with both ends at ±180° are skipped.
- Afghanistan has the flag used at the United Nations.
