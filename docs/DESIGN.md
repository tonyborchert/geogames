# Design system: four designs, each with light and dark

The player picks a design and a mode (Light / Dark / System) in the app. Both apply instantly, globe included, and are remembered.
`<html data-design="signpost|meridian|expedition|orbit" data-mode="light|dark">`. Set before first paint (tiny inline-free script or first import), default design `meridian`, default mode System.

A design is more than a palette: it changes type, corner shape, borders, shadows, density of ornament and the globe itself. Layout and behaviour stay the same.

| Design | Character | Type | Shape | Colour idea |
|---|---|---|---|---|
| Meridian | modern, calm, precise; the default | Geist + Geist Mono | 12 px radius, hairlines, soft shadow | near-white / near-black neutrals with one confident cobalt accent; pale grey-blue globe in light, graphite globe in dark |
| Signpost | road signs | Overpass + Overpass Mono | 6 px radius, thick inset sign borders | sign green, marker yellow; daylight sky and paper land in light, deep sea ink in dark |
| Expedition | printed atlas | Newsreader headings, Instrument Sans text | 2 px radius, double rules, no shadows | light: cool white paper, engraved blue sea, rust red accent; dark: night-chart navy with pale brass lines |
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
