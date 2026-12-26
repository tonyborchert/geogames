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

## Game feel (user feedback: "more satisfying, logical, and like a game")
It should feel like a game, not like a web form. Every design shares this behaviour; each gives it its own material.

**Everything answers at once.** Press: the control goes down within one frame and springs back. Hover and focus are visible. Nothing waits for an animation, and input is never blocked by one.

**Motion with a reason.** One small set of timings and springs as tokens (`--t-press`, `--t-pop`, `--t-move`, `--ease-spring`), used everywhere. Screens connect: the globe on Home is the globe you play on, so starting a game flies into it, and leaving flies out again. Cards come from where they belong. Transform and opacity only, 60 fps. Reduced motion gets fades.

**Winning and losing are felt.** Right: the answer locks in, the place lights up on the globe, points fly to the score and count up, the streak grows. Wrong: a short shake, the right answer shown clearly. Closer guesses in distance games get a bigger response, a perfect one a special one. A duel builds up: round intro, lead changes, last round marked, a real ending with the winner. A new record is celebrated. Never the same confetti for everything.

**Sound.** Short, soft sounds made in the browser (no files to load): press, right (rising with the streak), wrong, energy low, boost, win. On by default at low volume, with a mute button on Home and in Settings that is remembered; never before the first press.

**Logical.**
- One obvious main action per screen, always in the same place, always on Enter.
- The same thing looks and behaves the same everywhere; what can be pressed looks pressable, what cannot does not.
- You always know what is asked, how to answer, how it went, and what comes next, without reading a sentence.
- Back always goes one step back. Starting again after a game is one press.
- Phone: main actions within reach of the thumb, targets of at least 48 px, the globe never hidden by the keyboard or a card.

## One system (user feedback: "much better, consistent"; "the home button should not be different on each page")
Every page and every minigame is built from the same few parts, in the same places. A part that exists is used; nobody styles a second version of it. Pictures of the state before: `.cache/audit/` (D- desktop, P- phone).

**One frame for every menu page** (Home, Customize, Learn, Settings, Online, Room, Results, Review), one component `Page`:
- Same content width (max 1120 px), same side margins, same header height and position. Nothing jumps when pages change.
- Top left: **the Home button**, always the same globe symbol, size and place, on every page and in every game. No arrow, no ×, no extra "Home" buttons elsewhere. On Home it is the same symbol with the name beside it. In a running game or a room it first asks briefly.
- Then the page title in one size. Top right: design, sound, settings, the same three icon buttons on every menu page. The "?" goes.
- Behind every menu page lies the same globe as on Home, in the same place, calmer where there is content on top. Pages change with one and the same short motion.
- The main action is always the same large button at the bottom right of the content (phone: full width at the bottom), on Results too ("Again"). At most one filled primary button per screen.

**One frame for every game screen**, one component `Hud`: Home button left, in the middle the energy bar (Survival) or the timer bar (Versus) in the same place and height, on the right the count or score. Learn uses the same bar for its progress.

**One question card** for all twelve minigames, same width and position (Match up may be wider), always in this order:
1. the task in one line (question) or **the solution in the same line** (reveal): always the answer itself, large, with tick or cross. Never the repeated question ("Where is Guatemala City?", "Find Qatar" and "Which is which?" are wrong there).
2. the thing itself (flag, figures, legend) if there is one
3. the input
4. on reveal: the players' rows, always last, also in Match up and Figures
No sources, units or notes that are not needed to play ("mledoze/countries" goes to Settings).
- One submit button for all: same place in the card, same look, the word "Answer" everywhere ("Confirm", "Check" and "Place your pin" go). Skip is the same quiet button at the bottom right everywhere. There is no "Next": the game moves on by itself after the feedback (docs/PLAN.md, Fourth pass, 19).

**One language on the globe:** what is asked about = accent colour; the right solution = green, always, also for capitals and Figures; a wrong pick = red; start and end of a route = the two route colours; players = their colours. Labels have one style. The camera always frames the solution so that it fills a good part of the free space (routes and small countries were tiny).

**One set of parts:** button (primary, normal, quiet, each in one height plus one large), icon button, chip, tile, switch, field, panel, dialog, badge. One border strength, one radius scale, one shadow scale, spacing in steps of 4. The minigame tile is the same in Customize, Learn, Room and Review; Learn only adds its progress ring. Each design changes the material of these parts, never their position, size or behaviour.

**Loading** shows the calm globe without a marked country (it looked like a question) and only when something really takes longer than 300 ms.

## Minigame pictures instead of icons (user: "I don't like the icons, show a simplified version of how it looks in the game")
Each minigame tile shows a small, simplified scene of the game itself, drawn from real map shapes in the colours of the current design and mode: the same globe, the same highlight colours, the same pin, line and labels as in the game. Recognisable at 96 px, one idea per picture, no text except where the text is the game (a figure, a "?"). The scene fills the tile's upper part edge to edge, the name stands below. Selected: strong frame and tick, the picture keeps its colours. On hover or press the scene does its one move (the pin drops, the route draws itself, the country lights up); still with reduced motion.
Flags: a real flag waving slightly. Name it: globe with one country lit. Outline: one lone shape. Capitals: lit country with its marked city. Pin the city: globe with pin. On the line: city with the green fan. Find it: hand on a country lighting up. Border hop: chain of countries between two coloured ones. Short trip: two cities with a route across countries. Figures: country with a bar chart. Match up: three small shapes joined to three figures. Where am I?: a street with horizon and a small globe in the corner.
Where a small sign is needed in running text or in the review list, the same scene is used small, or nothing.

## On the line (user's reference)
A soft green fan opens from the city: strongest along the direction, fading smoothly to both sides without steps, closed by one thin green edge along its sides and its far arc. A fine, slightly darker line marks the exact direction. The city is a dark dot with a white ring and a dark label in small capitals. The rest of the globe steps back: land in one calm grey, no borders, pale sea, fine graticule. The legend with bands and percentages is gone; the picture explains itself. On reveal the answer city appears with its angle drawn as a thin line from the origin and the best city beside it. Every design uses its own green or accent, same shape.

**No second line under the task** (user: "we don't need the text"): the question card has its headline and nothing explaining it. "Where is Nairobi?" does not name the country, "Which city is on this line?" does not say "From Stockholm", since Stockholm is marked on the globe. The same for every other minigame: what the globe or the picture already shows is not written again. After the answer the country may stand beside the city ("Nairobi, Kenya").

## Match up and Figures (user: "the table is really ugly, way too much text for each column")
No table. Each unknown place is a card with its figures large and an obvious empty spot for the country; the country cards lie in a row below. At most one short word per figure ("people", "income"), none where the unit says it ("360,000 km²", "81 years"). No headings, grid lines, years or sources. Figures: the country, one word for what is asked, the input.

## Text budget (user, repeatedly: "generally less text")
A game, not a manual. Every visible word has to earn its place: if the player would do the same without it, it goes. What the globe, a picture, a colour or a position already says is never written as well.
- **Question card:** the task in at most five words, nothing else. No hints, no counts ("Link them with 2 countries"), no placeholder that repeats the task ("Type the country" under "Which country?").
- **Reveal:** the answer, and at most one figure ("412 km", "4°", "2 of 3"). No sentences.
- **Menu pages:** title, tiles with their names, one main button. Headings only where two groups would otherwise be confused. No descriptions, no notes, no "x of y finished" beside a bar that shows it.
- **Buttons:** one word, two at most.
- **Errors:** three or four words and one button.
- Longer texts live only in Settings behind a line one has to open (sources, key for Street View).
Limits, checked by a test that counts the visible words (without place names, player names and numbers): question 6, reveal 6, Home 8, Learn 20, Customize 25 beside the names of regions, results 8. Screen readers keep their full descriptions.

**No circles round countries** (user: "just zoom in a bit"). A country that is asked about, answered or shown is never ringed, however small. The camera goes close enough that the filled shape itself is easy to see (at least about 60 px across on desktop, 48 px on a phone), with enough of its surroundings to tell where it is: for a tiny one that means a clearly closer view, and the player can zoom out. The same on reveal and in the review.
