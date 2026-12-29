# WINDOW SEAT

> The next station is somewhere you've never been.

[![The ride at golden hour: a village and its utility poles sliding past the window of a local train](docs/images/ride.webp)](https://zeikar.dev/window-seat/)

**[Take a seat → zeikar.dev/window-seat](https://zeikar.dev/window-seat/)**

A Japanese local train ride in the browser. You sit at the window while rice paddies, utility poles, level crossings, small stations, sea coast and mountain tunnels slide past, procedurally generated from a seed and shaded like a hand-painted anime background. No destination, no timetable. Just the next station.

A ground-level sibling of [Elsewhere](https://github.com/zeikar/elsewhere). Built with Vite, TypeScript and Three.js.

**Status:** Phases 1 (the ride) and 2 (the line) are complete and live at **<https://zeikar.dev/window-seat/>**, and the look overhaul ([#44](https://github.com/zeikar/window-seat/issues/44)) is under way.

| | |
|---|---|
| ![A small station on a summer afternoon, towering clouds behind it](docs/images/station-day.jpg) | ![A river from the bridge: a weir, gravel banks, willows and a road bridge](docs/images/river-day.jpg) |
| ![Flooded paddies and a farm track in the evening light, silver grass by the line](docs/images/paddies-evening.jpg) | ![The sea at golden hour: an islet with pines and a red gate in the water](docs/images/coast-evening.jpg) |
| ![Another train standing across the platform, the station's name board seen through its windows](docs/images/meeting.jpg) | ![A village in the evening rain, drops running back across the window](docs/images/village-rain.jpg) |
| ![The same village at dusk, a few windows lit](docs/images/village-dusk.jpg) | ![A station at night, lit by its vending machine](docs/images/station-night.jpg) |

- **The ride.** Opening the page puts you on the bench of a commuter car on a summer afternoon, with a row of advertisements above (a fireworks night, a day ticket, barley tea, a mosquito coil), hanging straps, sunlight across the moquette seats and a big window. The train stands at a small fictional station, its name board in kanji with the reading in hiragana and romaji above a bench, a vending machine and a notice board, and pulls away on its own; it slows into the next ones, stops with the window on the platform and departs again. At some of them the doors open on the other side, and the window looks across a second track at the platform there, with its little waiting hut. No two stations in a row are alike: one has a long roof, the next is bare under the sky, or has a wooden shelter, a station house, flower beds or an old goods wagon to wait in. The car sways and knocks over the rail joints. Within about five minutes of loading, every ride has passed a crossing, a village and a tunnel and stopped at a station.
- **The line.** Generated from a seed: a bank that climbs over the paddies and by the sea and comes down to the stations, utility poles with insulators, transformers and sagging wires, level crossings with hooded lamps that flash red in turn and striped barriers, a small truck waiting behind some of them, tunnels where the glass shows a faint reflection of the carriage, river valleys crossed on bridges, and the coast: a pine windbreak, a small harbour, a breakwater with its light, an islet with a red gate, or a plain beach. Now and then there are birds: egrets in the paddies, crows on the wires, a kite, swallows, and at dusk crows going home. On a clear night there may be a summer festival's fireworks far off, over the sea or behind a village, each heard seconds after its light. The stretches blend into each other. The seed is written into the URL (`?seed=`), so a link replays the same line.
- **The day.** It passes as you ride: two minutes in, the afternoon starts to turn, and over some five minutes the white clouds go gold, the shadows grow and the low sun comes round to the window. Then the sun goes down, the windows, street lamps and vending machines come on one by one, and the moon comes out over the paddies. The night lasts until the next long tunnel, which comes out into another afternoon, or, where none comes, until a dawn; a whole day takes about half an hour. The settings menu (or T) holds the day, the evening, dusk or the night instead, and remembers the choice; `?time=auto`, `day`, `golden`, `dusk` or `night` does it for one visit.
- **The weather.** Now and then the sky closes over along the line: soft layers of cloud come up, the sun and its shadows go, the hills sink into mist and the greens turn deep. Every hour of the day has its rainy counterpart. Then it rains: drops run down the window at a stop and back across it at speed, streaks fall in front of the hills, rings spread on the paddies, and the roads lie wet, with the sky and by night the lamps in them. The settings menu (or W) holds it clear or rainy instead, and remembers the choice; `?weather=auto`, `clear` or `rain` does it for one visit.
- **The horizon.** Low wooded hills behind the fields, and along some stretches a range of blue mountains behind them, one peak over its foothills, sliding past over minutes.
- **The land.** Laid out the way land is used before anything stands on it: lanes from the crossings, farm tracks with irrigation ditches, paddy blocks with levees, dry fields, orchards, groves and forests. Between bright mixed woods stand dark cedar plantations and bamboo, with now and then a mossy cutting or a clearing; every river has its own mix of gravel, reeds, willows, dykes, weirs and road bridges. A hamlet has lanes and lots with yards and gardens, block walls, hedges and a shrine grove. Every house faces its lane, and neighbours differ: farmhouses, houses of two storeys and storehouses under tiled or sheet roofs, their walls plastered, boarded or mortared, with washing out and a window lit here and there. Trees, vending machines, farm sheds and marker stones stand in gardens, by roads and at corners, never out on a field.
- **The look.** Soft cel shading on physically based materials, a painted sky with towering clouds, light from that sky, paddies, rivers and a sea that mirror it, and an evening colour grade; Medium and up add ink lines on silhouettes and creases, sun shadows, ambient occlusion, bloom, and grass, rice and leafy trees that sway in the wind. Low to Ultra quality presets are picked from the measured frame time or chosen in the settings menu (Q cycles them).
- **The sound.** Off until you turn it on with its button or M; the settings menu has it too, with its volume, and the choice is remembered. With the sound on, the ride goes on in a hidden tab or behind another window, so it can keep you company while you do something else. The train as it sounds from the seat, made in code: every wheel of the two cars over the rail joints and the turnouts of a passing loop, the rolling, the motors singing up as the train pulls away and down as it brakes, the sigh of the brakes, and a creak or a rattle now and then. Before a station the guard announces it over the carriage's poor loudspeaker, half understood, in a voice made in code too. At a stop the doors open and shut, most stations play a short melody of their own, and the insects of the hour sing outside. The train met at a passing loop goes by from one ear to the other, or is heard to stop beside you or pull away. On the way a crossing's bell comes and goes in time with its lamps, a tunnel closes over with a roar, a bridge hums underneath, and when the train goes slowly the land is heard: cicadas by day, crickets and the frogs of the paddies by night, the sea along the shore. Rain patters on the roof and ticks on the window, the insects fall silent, and in a tunnel it is gone.
- **The controls.** They appear on mouse move, touch or key press and hide again: pause and resume (Space), fullscreen (F), speed (Up / Down), the sound (M), quality (Q), the time of day (T) and the weather (W). The settings menu copies a link that begins at the very place you are looking at. The screen stays on while riding. Under `prefers-reduced-motion` the ride starts slower, without sway and with fewer near poles, the rain is thinner and slower, and the sun goes round more slowly. The published page counts its visits with Google Analytics; the ride itself sends nothing.

The design and the phased roadmap are in [docs/PLAN.md](docs/PLAN.md), and [docs/VERIFICATION.md](docs/VERIFICATION.md) maps each item of its verification checklist to the tests or manual steps that check it.

## Development

Requires Node 22.

```sh
npm install
npm run dev         # local dev server at http://localhost:5173/window-seat/
npm run typecheck   # TypeScript, strict
npm test            # Vitest unit tests
npm run build       # production build into dist/
npm run survey      # photographs the line at a hundred places, onto sheets in survey/
npm run test:e2e    # Playwright (Chromium + SwiftShader) against an e2e build in dist-e2e/
```

Run `npx playwright install chromium` once before the first e2e run.

## Assets and licences

Every asset is original except those listed below, the fonts. The rest is procedural: the ride loads no texture, model or other image file. The two pictures shipped beside it are our own: [public/share.jpg](public/share.jpg), which a shared link shows, is a render of the ride itself (seed 12, 3230 m along, golden hour, High), and [src/assets/icon.svg](src/assets/icon.svg), the tab's icon, is drawn by hand. (The pictures on this page are the ride's own.) The advertisements in the carriage are drawn in code ([src/render/posters/](src/render/posters/)), and all they name is made up: the places, the shops and what they sell. The scenery comes from the generator ([src/world/](src/world/)), textures and their normal and roughness maps are painted in code at startup, the sky and the light are computed, scene colours live in [src/palette.ts](src/palette.ts) and material parameters in [src/materials.ts](src/materials.ts). Any open-licence asset added later is listed here with its source and licence.

| Asset | Source | Licence |
|---|---|---|
| [src/assets/fonts/station-names.woff2](src/assets/fonts/station-names.woff2): the station-name font, a subset of **Noto Sans JP** (version 2.004, Bold) holding only the characters the station name generator can produce | [`ofl/notosansjp/NotoSansJP[wght].ttf`](https://github.com/google/fonts/blob/1179807583d55291a13604e30b6affd988d08bb4/ofl/notosansjp/NotoSansJP%5Bwght%5D.ttf) in [google/fonts](https://github.com/google/fonts) at commit `1179807`, subset by [scripts/subset-font.ts](scripts/subset-font.ts) | [SIL Open Font License 1.1](src/assets/fonts/OFL.txt), © 2014-2021 Adobe, with Reserved Font Name 'Source' |
| [src/assets/fonts/poster-gothic.woff2](src/assets/fonts/poster-gothic.woff2): the advertisements' gothic, a subset of the variable **Noto Sans JP** (version 2.004) holding only the characters they set in it | [`ofl/notosansjp/NotoSansJP[wght].ttf`](https://github.com/google/fonts/blob/1179807583d55291a13604e30b6affd988d08bb4/ofl/notosansjp/NotoSansJP%5Bwght%5D.ttf), the same file, by the same script | [SIL Open Font License 1.1](src/assets/fonts/OFL.txt), © 2014-2021 Adobe, with Reserved Font Name 'Source' |
| [src/assets/fonts/poster-mincho.woff2](src/assets/fonts/poster-mincho.woff2): their mincho, a subset of the variable **Noto Serif JP** (version 2.003) | [`ofl/notoserifjp/NotoSerifJP[wght].ttf`](https://github.com/google/fonts/blob/1179807583d55291a13604e30b6affd988d08bb4/ofl/notoserifjp/NotoSerifJP%5Bwght%5D.ttf) at the same commit, by the same script | [SIL Open Font License 1.1](src/assets/fonts/OFL-NotoSerifJP.txt), © 2017-2024 Adobe (as the font says), © 2012 Google Inc. (as the licence file published with it says) |
| [src/assets/fonts/poster-round.woff2](src/assets/fonts/poster-round.woff2): their round gothic, a subset of **Zen Maru Gothic** Bold (version 1.001) | [`ofl/zenmarugothic/ZenMaruGothic-Bold.ttf`](https://github.com/google/fonts/blob/1179807583d55291a13604e30b6affd988d08bb4/ofl/zenmarugothic/ZenMaruGothic-Bold.ttf) at the same commit, by the same script | [SIL Open Font License 1.1](src/assets/fonts/OFL-ZenMaruGothic.txt), © 2021 The Zen Maru Gothic Project Authors |

## License

[MIT](LICENSE)
