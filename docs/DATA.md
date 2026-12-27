# Data

Everything in `public/data` is made by scripts (parts of them in `scripts/data/`), in the shapes of `shared/types.ts`: `scripts/build-data.ts`, then `build-detail.ts` for the finer geometry, then `build-parts.ts` and `build-land.ts` for games about ways. Do not edit the output by hand; change `scripts/data/config.ts`, `subconfig.ts` or `flagconfig.ts` and rebuild.

| File | Content |
|---|---|
| `world.json` | regions, stat definitions, 245 countries and territories |
| `geo/world.topo.json` | their outlines, object `territories`, feature id = `Territory.id` |
| `geo/detail/`, `geo/detail-<A3>/` | finer outlines of the world and of each country's subdivisions, in cells that load while zooming in |
| `geo/small.topo.json` | fine, uncut outlines of the 67 territories below 3,000 km² |
| `geo/small-sub.topo.json` | the same for the 36 subdivisions below 1,000 km² |
| `land.json` | the land that ways in "Short trip" may use, cut into convex pieces (220 kB compressed); format in `shared/land.ts` |
| `cities.json` | about 26,000 cities, by population |
| `sub/<A3>.json`, `geo/sub-<A3>.topo.json` | first-level subdivisions of 26 countries |
| `flags/<id>.svg` or `.png`, `flags/credits.json` | flags; the credits name file, licence and author of each Wikimedia Commons flag |

## Sources and attribution

| Source | Used for | Licence | Attribution to show |
|---|---|---|---|
| [Natural Earth](https://www.naturalearthdata.com) 10m | outlines of the coarse maps, borders, Antarctica | public domain | Made with Natural Earth |
| [GeoNames](https://www.geonames.org) cities15000, alternateNamesV2 | cities, their other names | CC BY 4.0 | City data © GeoNames, CC BY 4.0 |
| [World Bank](https://data.worldbank.org) API v2 | country stats, latest value of each, 2014 or newer | CC BY 4.0 | Statistics: World Bank, CC BY 4.0 |
| [Wikidata](https://www.wikidata.org) | subdivision names, capitals, areas, population; population of some territories | CC0 | Wikidata |
| [Eurostat](https://ec.europa.eu/eurostat) `demo_r_pjanaggr3` | population of European and Turkish regions | CC BY 4.0 | Regional population © European Union, Eurostat |
| [mledoze/countries](https://github.com/mledoze/countries) | country names, areas, UN membership | ODbL 1.0 | Country names and areas: mledoze/countries, ODbL |
| [OpenStreetMap](https://www.openstreetmap.org/copyright): [land polygons](https://osmdata.openstreetmap.de/data/land-polygons.html); boundaries of microstates, eight North American lakes and the subdivisions of Argentina, Brazil, China, Indonesia, the Netherlands, Norway, South Korea, Sweden and the UK from [Nominatim](https://nominatim.org) | coasts, small states, lakes and these subdivisions on the finer maps | ODbL 1.0 | © OpenStreetMap contributors (with a link to openstreetmap.org/copyright) |
| [geoBoundaries CGAZ](https://www.geoboundaries.org) (borders: US Department of State) | borders and most other subdivisions of the finer maps | CC BY 4.0 | Boundaries: geoBoundaries, CC BY 4.0 |
| geoBoundaries gbOpen, national releases | finer maps of Italy (ISTAT) CC BY 3.0 and the USA (Census Bureau) public domain; Indonesia's provinces (BPS, WFP, OCHA) for neighbours and city regions CC BY 3.0 IGO | as listed | Boundaries: ISTAT and BPS / OCHA via geoBoundaries |
| [flag-icons](https://flagicons.lipis.dev) | country flags | MIT | Flags: flag-icons (MIT) |
| [Wikimedia Commons](https://commons.wikimedia.org) | subdivision flags | per file, see `flags/credits.json` | Regional flags: Wikimedia Commons contributors |

ODbL is share-alike for databases: `world.json` contains names and areas from mledoze/countries, so it may be reused under ODbL 1.0. The same holds for `geo/detail*`, `geo/small*.topo.json` and the coarse maps of South Korea, Norway and Indonesia, whose coasts are from OpenStreetMap.

## Rebuilding

```
npm run data
```

Runs five steps in order: the base data, the finer geometry (`npm run data:detail`, which also corrects centres and city regions and so must never be left out), the separate parts of countries, the land for routes, and the tables of playable combinations and outlines (`npm run playable`). Needs `unzip` and, the first time, about 300 MB of downloads, plus 1.2 GB for the finer geometry. They are kept in `.cache/dl`, and later runs of the first step take well under a minute. A cached file is never refreshed on its own: delete it (or all of `.cache/dl`) to get newer data.
Wikimedia limits how many flag originals an anonymous client may fetch; the build waits as long as the server asks, so a first run can take a long time in the flag step. `OFFLINE_FLAGS=1 npm run data` uses only cached flags and leaves the others out.
The build stops if a country's subdivision count changes, if a shape has no territory or the other way round, or if an expected source polygon is gone. It prints differences between its sources (capitals, areas, borders) for a person to read. `npx vitest run tests/data` checks the shipped files.

### Parts and ways

```
npx tsx scripts/build-parts.ts     # shared/landmass.table.ts, half a minute
npx tsx scripts/build-land.ts      # public/data/land.json, two minutes
```

`npm run data` includes both. They read the finished outlines, so when running them by hand do it after `data:detail`, whenever outlines or neighbours have changed, and `npm run playable` after them.

`shared/landmass.table.ts` lists the separate parts of countries and subdivisions (Kaliningrad is `RUS/1`), with boxes that say which outline belongs to which part, and which part touches which. A part needs a land border and 200 km², or 50 km² when it is a twentieth of the main part, or a neighbour that the main part does not have (Ceuta, Nakhchivan). Water up to 1.5 km across does not separate, and neither do the river mouths of Zeeland and Delaware. Islands without a border belong to the part they lie beside, so the Aleutians go with Alaska; only islands more than 400 km from every part count as the main part. Malaysia, Indonesia and Puducherry have no clear main part and are never a start or an end.

`land.json` is made in these steps:
1. Land counts where the coarse and the finer world map agree to within 2 km. They differ on the northern Caspian and the Nile delta.
2. Water up to about 3 km across is closed, unless it lies between separate parts of a country (the bay between Pelješac and the rest of Croatia). Straits up to 1.5 km between islands and the mainland are bridged; those of cities that only clipping made wider, up to 5 km.
3. The result is simplified by 2 km (less for small countries), without gaps between neighbours.
4. It is cut into triangles along great circles, which are joined to convex pieces. The build stops when a piece is bent inwards or overlaps another, or when the parts of countries that touch are not exactly those in `shared/landmass.table.ts`.

Islands without a land border are left out, except those with cities within 12 km of a mainland: they are there without a connection, so that their cities do not count as the mainland's.

### Finer geometry

```
npm run data:detail                    # everything
npm run data:detail -- world DEU       # only these; `small-sub` for the small subdivisions
```

`npm run data` includes this step. It also puts the true centre and box of small territories into `world.json` and `sub/*.json`, corrects the subdivision of about a hundred cities near a border in `cities.json`, and redraws the coarse maps of South Korea, Norway and Indonesia, where Natural Earth is too rough or out of date. The first run downloads about 1.2 GB (the OpenStreetMap land file) and needs several GB of memory. Finished steps are kept in `.cache/detail`; delete that directory after changing a source, a tolerance or a border decision.

1. Country areas from geoBoundaries, with the border decisions below and microstates from OpenStreetMap, are simplified as one topology and cut with OpenStreetMap's land. Land that the border lines miss goes to the nearest country. Lagoons and estuaries that the coarse map shows as water stay water.
2. A country's subdivisions divide exactly that land, so both maps have the same coast.
3. Each map is written at two levels: from zoom 5.5 with 300 m, from zoom 8 with 60 m tolerance (90 m for subdivisions above 10,000 km²), down to 1.5 m for the smallest states. Islands below about 0.08 km² are left out (0.004 km² in small island states).
4. The levels are cut into cells of at most 12,000 points. `geo/detail/index.json` (one per map) is `{ levels: [{ minZoom, maxError, cells: [{ file, bbox }] }] }`. A cell is TopoJSON with `territories` (id) and `lines` (`a`, `b`; without `b` it is a coast), the latter without the cut edges. What no territory covers is sea. Cells with sea only are not written, and none cross 180° or lie south of 60° S.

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

**Cities** have at least 18,000 people or are a capital. Districts, and suburbs within 18 km of a metropolis more than six times their size, are left out. Populations are GeoNames' and mix city and metropolitan figures; about 35 that held a whole district or province are corrected (`CITY_POP`), and districts entered as towns are dropped (`NOT_CITIES`). The Israeli settlements Ariel and Modiin Ilit are left out, because the map draws them in Palestine and the source lists them for Israel. Both lists come from comparing every city over 200,000 with Wikidata, which has no figure for many of them, so smaller outliers can remain.

## Known compromises

- Subdivision populations come from different years; each value carries its year. India is mostly the 2011 census (the latest), Mexico partly 2010 and 2015. Papua's six provinces: five have no population, because published figures predate the split.
- Subdivision areas are the stated figure that best fits the drawn outline, so some include inland waters and some do not.
- The coarse maps are Natural Earth's and generalise a lot (Monaco lies a kilometre off). When the finer cells appear, some borders move by up to a few kilometres, more in deserts and on disputed lines.
- No highest elevation: no authoritative list was available, so `elevationMax` is not in `statDefs`.
- Taiwan has population, area and density only.
- No flags where the file is only the parent state's flag (French overseas parts, Svalbard, Caribbean Netherlands), and none for regions of China, India, Turkey and South Africa, which have no flags in common official use. The regions of England and Northern Ireland have none, and neither do nine French regions: French Guiana, Réunion, Grand Est, and those that only use a logo with their name (Guadeloupe, Mayotte, Île-de-France, Hauts-de-France, Occitanie, Pays de la Loire). Hiroshima is missing because its file states no licence; the build refuses such files. Jeonnam-Gwangju, merged in July 2026, has no flag in Wikidata yet. Most Mexican state flags are the state's arms on white, as used in practice; few are fixed by law.
- Flags on which the region's name can be read at the size the game shows them have been left out, because they answer the question: 21 US states, Guam, all South Korean regions but Seoul, most Indonesian provinces, Oslo, seven Mexican states, five Italian regions and a few others (`NAME_ON_FLAG` in `flagconfig.ts`). They were found with text recognition on renderings 340 px high and by eye. Lettering too small to read (Florida) and national flags (Nicaragua, El Salvador) stay.
- `fonttools/region-flags`, a public-domain copy of Wikipedia flags, was considered as a mirror. It is not used: of the countries here it covers only AU, CA, CO, DE, ES, GB, MX and US, and it was last updated in May 2024.
- Some national flags are nearly the same at small size: Chad and Romania, Indonesia and Monaco.
- Shapes that cross 180° (Russia, Fiji, Antarctica) are split there. A border drawn around each polygon shows a line along the 180th meridian unless segments with both ends at ±180° are skipped.
- Afghanistan has the flag used at the United Nations.
