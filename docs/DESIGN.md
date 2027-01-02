# Design

How GeoGames looks and feels today. Why: [DECISIONS.md](DECISIONS.md).

## Principles
1. **A game, not a form.** Everything answers at once, and right or wrong is felt.
2. **As few words as possible.** What the globe, a picture, a colour or a position already says is never written as well.
3. **One system.** Every page and every minigame is built from the same parts in the same places.
4. **Nothing in the way.** One Enter answers, the solution shows briefly, the next question comes by itself.

## Eight designs, each light and dark
The player picks a design and a mode (light, dark, system). Both apply at once, the globe included, and are remembered. Default: Meridian, system.
In the page: `<html data-design="…" data-mode="light|dark">`.

A design changes colours, type, corners, borders, shadows, ornament and the globe. It never changes the position, size or behaviour of anything.

| Design | Character | Type | Shape | Colours |
|---|---|---|---|---|
| Meridian | modern, calm, precise; the default | Geist, Geist Mono | 12 px corners, hairlines, soft shadow | near-white or near-black with one cobalt accent |
| Orbit | playful, lively | Bricolage Grotesque, Onest | 20 px corners, chunky pressed-edge buttons | tangerine and teal on pale mint, or on aubergine |
| Signpost | road signs | Overpass, Overpass Mono | 6 px corners, thick inset borders | sign green, marker yellow |
| Autobahn | German motorway signs | Barlow Condensed, Barlow | 8 px corners, thin white inset line | motorway blue with white type; concrete or asphalt behind |
| Trailhead | hiking trail and national park | National Park | 4 px corners, routed-wood lettering | forest and bark, blaze orange accent |
| Expedition | printed atlas | Newsreader, Instrument Sans | 2 px corners, double rules, no shadows | cool paper and rust red, or night navy and pale brass |
| Survey | modern topographic map | Archivo | square corners, hairlines, contour lines | clean white with contour brown and signal red, or slate |
| Nautical | sea chart | Source Serif 4, Public Sans | 3 px corners, single rules, depth bands | chart blue, buff land and magenta, or red on black at night |

**Never** a dashed, dotted or chequered line, least of all as a frame round the globe or the page. A test checks this.

## Tokens
All colours come from `src/ui/theme.css`; components use nothing else.

| For | Tokens |
|---|---|
| surfaces and text | `--bg --surface --surface-2 --text --muted`; `--line` outlines controls, `--rule` divides |
| action | `--accent --accent-hover --accent-text --focus` |
| meaning | `--good --bad --warn`, each with `-text`; `--gold --gold-text` for perfect answers |
| Border hop and Short trip | `--path-start --path-end --path-none` |
| globe | `--map-space --map-atmosphere --map-sea --map-shelf --map-land --map-land-alt --map-border --map-highlight --map-shape --map-fan --map-label --map-label-bg` |
| shape and type | `--r --r-sm --border-w --shadow --gap`, `--font --font-display --mono` |
| spacing and motion | `--gap-1` to `--gap-6`, `--t-press --t-pop --t-move --ease-out --ease-spring` (in `app.css`) |

`tests/ui-contrast.test.ts` checks all sixteen combinations: text at least 4.5:1, controls 3:1, and colours that lie side by side on the globe must be easy to tell apart. Good and bad always differ by a sign as well, never by colour alone: bad has one, good has none.

## Page frame
Menu pages use the component `Page`, games the component `Hud`.

- Content is at most 1120 px wide and lines up with the header.
- **Top left: the Home button,** the same symbol, size and place on every page and in every game. In a running game or a room it asks first. There is no other way home and no back arrow.
- **Top right:** design, sound, settings.
- **Main action:** one large button at the bottom right, on a phone across the bottom. At most one filled button per screen.
- **In a game:** Home button left, energy bar (Survival), time (Versus) or progress (Learn) in the middle, score right. Skip sits at the bottom right.
- The same globe lies behind all menu pages.

## Question card
The same for all twelve minigames, always in this order:
1. **Headline:** the task, or after the answer the solution in the same place. Right is the normal case and has no sign, never a check mark; a star, a wave or a cross stand for perfect, fair and missed. Never the repeated question.
2. **The thing itself,** if there is one: flag, figures.
3. **Input.** On the reveal instead: how the players did.

There is an "Answer" button only where a pin has to be placed first and, on phones, beside a text field. There is no "Next".

## Text budget
A test counts the visible words. Names of places, players and minigames do not count. Match up may have one more, the names of its rows.

| Question | Solution | Home | Learn | Customize | Results |
|---|---|---|---|---|---|
| 6 | 6 | 8 | 20 | 28 | 8 |

- Buttons have one word, two at most. No descriptions, hints or notes on the pages.
- No second line under a task: "Where is Nairobi?" does not name the country. After the answer it may ("Nairobi, Kenya").
- Longer texts only in Settings, behind a line that has to be opened.
- Screen readers get full descriptions.

## Globe
| What | Colour |
|---|---|
| what is asked about | accent |
| the solution | good, always |
| a perfect, good, fair or missed answer | gold, good, neutral, bad |
| start and end of a route | the two path colours |
| players | their own colours |

- **No circles round small countries and no dots.** The camera goes close enough to see the shape itself: at least about 60 px across, 48 px on a phone. The player can zoom with the wheel, two fingers, a double click or the keys + and −; there are no buttons for it.
- The camera always frames the solution so that it fills a good part of the free space.
- Coasts and borders get finer while zooming in.
- **On the line:** a soft fan opens from the city, strongest along the direction, fading evenly to both sides, with one thin edge and a fine line for the exact direction. The rest of the globe steps back to one calm grey. Its colour always says exactly what an answer there would score.
- **Border hop and Short trip:** an empty globe apart from the two ends. Each named country pops up at its place; colours flow into it when it is linked. The last link is the moment: both colours run towards each other and the whole chain lights up.

## Energy bar
One plain, thick bar without icons or marks. **It never stands still:**
- Light always runs through the fill, faster the higher the boost.
- **The plus** rides on the tip of the bar, counts up and pours in for about 70 % of the time the solution shows. What quickness adds hangs on it as a gold flash and then merges into it. Each step of a path game is a short pour of its own.
- **A miss** knocks a chunk out that drains away as long as the solution shows.
- **The boost** is a badge at the end of the bar with two decimals (×1.46) that climb and cool as one watches. It fills up, turns gold, shakes when nearly full, throws sparks when it rises and breaks into pieces on a miss.
- In Versus the time that was left runs out of the bar while the points pop up and fly to the score.

 Below 30 % everything tightens: colour, pulse, heartbeat, a dark edge round the picture.

## The globe answers
Right: the land flashes up, waves run out from the place, the rim of the globe lights up, and sparks fly from there to the bar or the score (`src/minigames/effects.ts`, `react()` in `src/map/globe.ts`). Perfect and quick answers get more of it, in gold. Wrong: one short jolt and a red rim. A high boost makes the globe glow. Nothing of this in the review, and nothing with "reduced motion".

## Match up and Figures
Match up shows a card per unknown place with its figures large and an obvious empty spot; the place cards lie below. What a row is about stands **once** at its start with its unit ("People", "Area km²", "Income"), never on every card. On a phone each unknown is a line, with the names above the columns. Two meaningful digits, whole and short: "84M", "1.4B", "360K" km². Only money up to a million is written out, as on a payslip: "$61,000".

## Pictures of the minigames
Each tile shows a small scene of the game itself instead of an icon, drawn from real map shapes in the colours of the current design (`src/ui/scenes.tsx`). One idea per picture, recognisable at 96 px. On hover the scene makes its one move: the pin drops, the route draws itself.

## Motion and sound
- Pressing answers within one frame. No animation ever delays an input.
- Only transform and opacity. With "reduced motion" there are fades and plain colour changes.
- Short, soft sounds made in the browser (`src/ui/sound.ts`), on at low volume, muted with one button that is remembered. Never before the first press.

## Phones
Usable from 360 px wide. Main actions in reach of the thumb, targets of at least 44 px, nothing scrolls sideways, and the globe is never fully hidden by the keyboard or a card. Everything can be played by keyboard alone on a computer.
