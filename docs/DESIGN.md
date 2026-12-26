# Design system: eight designs, each with light and dark

The player picks a design and a mode (Light / Dark / System) in the app. Both apply instantly, globe included, and are remembered.
`<html data-design="meridian|orbit|signpost|autobahn|trailhead|expedition|survey|nautical" data-mode="light|dark">`. Set before first paint (tiny inline-free script or first import), default design `meridian`, default mode System.

A design is more than a palette: it changes type, corner shape, borders, shadows, density of ornament and the globe itself. Layout and behaviour stay the same.

| Design | Character | Type | Shape | Colour idea |
|---|---|---|---|---|
| Meridian | modern, calm, precise; the default | Geist + Geist Mono | 12 px radius, hairlines, soft shadow | near-white / near-black neutrals with one confident cobalt accent; pale grey-blue globe in light, graphite globe in dark |
| Signpost | road signs | Overpass + Overpass Mono | 6 px radius, thick inset sign borders | sign green, marker yellow; daylight sky and paper land in light, deep sea ink in dark |
| Expedition | printed atlas | Newsreader headings, Instrument Sans text | 2 px radius, double rules, no shadows, **no dashed or chequered line round the globe or the page** (user dislikes it) | light: cool white paper, engraved blue sea, rust red accent; dark: night-chart navy with pale brass lines |
| Autobahn | a second take on road signs: German motorway | Barlow Condensed headings, Barlow text | 8 px radius, thin white inset line, white arrows and route numbers | motorway blue surfaces with white type; light: pale concrete with blue signs; dark: asphalt; yellow and white only as sign accents |
| Trailhead | a third take on signs: national park and hiking trail | National Park | 4 px radius, chunky routed-wood lettering, coloured trail blazes as markers | dark: deep forest and bark brown with pale lettering; light: cool lichen grey-green with brown signs; blaze orange accent |
| Survey | a second take on Expedition: modern topographic map | Archivo headings and text, tabular figures | square corners, hairlines, contour lines as quiet ornament, map-sheet numbers | light: clean white sheet, contour brown, forest green, water blue, one signal red; dark: slate with luminous contours |
| Nautical | a third take on Expedition: sea chart | Source Serif 4 headings, Public Sans text | 3 px radius, single rules, depth bands in the sea, compass rose used once | light: chart blue shallows, buff land, magenta accent as on real charts; dark: night-bridge red-on-black with dim blue |
| Orbit | playful, lively | Bricolage Grotesque headings, Onest text | 20 px radius, chunky pressed-edge buttons | saturated flat colour: tangerine and teal on pale mint in light, on aubergine in dark |

## Tokens (the only colours components may use)
Surfaces: `--bg --surface --surface-2 --line --text --muted`
Action: `--accent --accent-hover --accent-text` (text on accent) `--focus`
Meaning: `--good --bad --warn` and `--good-text --bad-text --warn-text` (text on them)
Path games: `--path-start --path-end --path-none`
Globe: `--map-space --map-atmosphere --map-sea --map-land --map-land-alt --map-border --map-highlight --map-label --map-label-bg`
Shape: `--r --r-sm --border-w --shadow --gap`
Type: `--font --font-display --mono`

Rules: text contrast at least 4.5:1 and controls 3:1 in all eight combinations; good and bad differ by more than hue (icon or label too); player colours stay readable on every globe; no literal colours outside the theme files.
The globe listens for changes of the two attributes (MutationObserver) and repaints without rebuilding the map or losing pins.

The picker groups them: Modern (Meridian, Orbit), Signs (Signpost, Autobahn, Trailhead), Atlas (Expedition, Survey, Nautical).
No design may put a dashed, dotted or chequered frame round the globe or the page.
