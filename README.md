# WINDOW SEAT

> The next station is somewhere you've never been.

[![One view through a train window in four strips, a season each: a cherry in bloom, a green paddy under tall clouds, ripe rice, and a village in the snow](public/share.jpg)](https://zeikar.dev/window-seat/)

**[Take a seat → zeikar.dev/window-seat](https://zeikar.dev/window-seat/)** · free, in your browser, nothing to install

A Japanese local train ride, drawn like an anime background. You sit by the window while rice paddies, villages, level crossings, small stations, the sea and mountain tunnels go by. The day turns to evening and night, it rains or snows now and then, and spring follows winter. No destination, no timetable. Just the next station.

**Every picture is drawn by code.** The ride loads no image, no texture and no 3D model: the land, the trees, the clouds, the seats and even the advertisements over the window are made in your browser, and so is every sound. (Nine of the advertisements' pictures were drawn in code after drafts from an image generator: [Assets and licences](#assets-and-licences) says how.) All of it, the four seasons and the sound included, is a download of about 1.2 MB.

[![The ride at golden hour: paddies, huts and utility poles sliding past the window](docs/images/ride.webp)](https://zeikar.dev/window-seat/)

## What goes by

| | |
|---|---|
| ![A small station in spring, cherries in bloom behind its fence](docs/images/station-spring.jpg) | ![The sea in summer: a beach, shallow turquoise water and towering clouds](docs/images/coast-day.jpg) |
| ![An autumn evening: a red maple by a hut, a shrine in its grove, ripe rice in the last sun](docs/images/grove-autumn.jpg) | ![A winter night at a small station, snow falling past its lit shelter](docs/images/station-winter.jpg) |
| ![A summer shower over the paddies, the cloud breaking open and light falling through](docs/images/paddies-rain.jpg) | ![A river from the bridge: a weir, gravel banks, a willow and a road bridge](docs/images/river-day.jpg) |

- **A day in half an hour.** A summer afternoon turns gold, then dark, and the windows and street lamps come on.
- **Four seasons.** The ride sets out in summer, and with each new day comes the next season, out of sight behind the wall of a tunnel. If you would rather not wait, choose one in the settings. These links set out from the place in the picture at the top, and stay in their season and by day until you choose otherwise: [spring](https://zeikar.dev/window-seat/?seed=42&at=12306&time=day&weather=clear&season=spring), [summer](https://zeikar.dev/window-seat/?seed=42&at=12306&time=day&weather=clear&season=summer), [autumn](https://zeikar.dev/window-seat/?seed=42&at=12306&time=day&weather=clear&season=autumn), [winter](https://zeikar.dev/window-seat/?seed=42&at=12306&time=day&weather=clear&season=winter).
- **Rain and snow** that come and pass, down the window glass and over the fields.
- **The sound of the train**, if you turn it on: the rail joints, the motors, station melodies, and in summer cicadas and frogs. Before each station the guard announces its name in Japanese and the side the doors open on, half understood over a poor loudspeaker; his voice is made by code too, with no recording and no ready-made text-to-speech. It all plays on in a background tab.
- **An endless line.** It is made up as you go, from a number called the seed, and no two stations in a row have the same name or look. The number is in the page's address (`?seed=`), so a link gives someone else the same line.
- **As you like it.** In the settings you can stay in one hour, weather or season, copy a link to the very place you are looking at, and save a picture of it.

[docs/THE-RIDE.md](docs/THE-RIDE.md) tells all of it at length, with other pictures.

## Controls

They show when you move the mouse, touch the screen or press a key, and hide again.

| | |
|---|---|
| Space | pause, go on |
| Up / Down | speed |
| M | sound |
| T, W | time of day, weather |
| Q | picture quality (it picks one that runs smoothly by itself) |
| F | fullscreen |

The season is in the settings menu.

## How it is made

TypeScript, [Three.js](https://threejs.org/) on WebGL 2 and Vite; no backend, and no other runtime library. The published page counts its visits with Google Analytics; the ride itself sends nothing. A ground-level sibling of [Elsewhere](https://github.com/zeikar/elsewhere).

- The line is laid out the way land is used, lanes, ditches and plots first and then what stands on them, by pure functions of the seed ([src/world/](src/world/)).
- Textures are painted in code at startup. The trees are painted too, as pictures on flat cards that bow in the wind, and painted again for each season. The cel shading sits on physically based materials, the ink lines are inverted hulls and edges found in the depth buffer, and the paddies mirror the sky, the woods and the hills without a second render of the scene ([src/render/](src/render/)).
- The train's sound is a model of two cars, wheel by wheel, rolling over the joints in the rails, played by an audio worklet ([src/audio/](src/audio/)).
- The guard's voice is a small formant synthesizer. It reads each made-up station name with a Japanese word's accent, and a model of a cheap loudspeaker blurs it ([src/audio/voice/](src/audio/voice/)).
- Four quality presets, Low to Ultra, each with a budget of draw calls and triangles that the tests hold.

The design and the roadmap are in [docs/PLAN.md](docs/PLAN.md), and [docs/VERIFICATION.md](docs/VERIFICATION.md) says which test or manual step checks what.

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

Run `npx playwright install chromium` once before the first survey or e2e run.

## Assets and licences

Every asset is original except those listed below, the fonts. The rest is procedural: the ride loads no image file, texture or model. The two pictures shipped beside the ride are our own too: [public/share.jpg](public/share.jpg), which a shared link shows, is four renders of the ride itself at one place (seed 42, 12306 m along, by day, High), a strip of each season, and [src/assets/icon.svg](src/assets/icon.svg), the tab's icon, is drawn by hand. (The pictures on this page are the ride's own.) The carriage's advertisements are drawn and set in code ([src/render/posters/](src/render/posters/)), and everything they name is made up: the places, the shops and what they sell. Nine of the pictures on them ([src/render/posters/figures/](src/render/posters/figures/)), six with a figure, are drawn in code after drafts we had made with OpenAI's image generator from our own written descriptions, which name no artist, work or character; the drafts are not in this repository, and none of them ships. The scenery comes from the generator ([src/world/](src/world/)), textures and their normal and roughness maps are painted in code at startup, the sky and the light are computed, scene colours live in [src/palette.ts](src/palette.ts) and material parameters in [src/materials.ts](src/materials.ts). Any open-licence asset added later is listed here with its source and licence.

| Asset | Source | Licence |
|---|---|---|
| [src/assets/fonts/station-names.woff2](src/assets/fonts/station-names.woff2): the station-name font, a subset of **Noto Sans JP** (version 2.004, Bold) holding only the characters the station name generator can produce | [`ofl/notosansjp/NotoSansJP[wght].ttf`](https://github.com/google/fonts/blob/1179807583d55291a13604e30b6affd988d08bb4/ofl/notosansjp/NotoSansJP%5Bwght%5D.ttf) in [google/fonts](https://github.com/google/fonts) at commit `1179807`, subset by [scripts/subset-font.ts](scripts/subset-font.ts) | [SIL Open Font License 1.1](src/assets/fonts/OFL.txt), © 2014-2021 Adobe, with Reserved Font Name 'Source' |
| [src/assets/fonts/poster-gothic.woff2](src/assets/fonts/poster-gothic.woff2): the advertisements' gothic, a subset of the variable **Noto Sans JP** (version 2.004) holding only the characters they set in it; and [seasons-gothic.woff2](src/assets/fonts/seasons-gothic.woff2), those that only the other seasons' set | [`ofl/notosansjp/NotoSansJP[wght].ttf`](https://github.com/google/fonts/blob/1179807583d55291a13604e30b6affd988d08bb4/ofl/notosansjp/NotoSansJP%5Bwght%5D.ttf), the same file, by the same script | [SIL Open Font License 1.1](src/assets/fonts/OFL.txt), © 2014-2021 Adobe, with Reserved Font Name 'Source' |
| [src/assets/fonts/poster-mincho.woff2](src/assets/fonts/poster-mincho.woff2): their mincho, a subset of the variable **Noto Serif JP** (version 2.003); and [seasons-mincho.woff2](src/assets/fonts/seasons-mincho.woff2), the other seasons' | [`ofl/notoserifjp/NotoSerifJP[wght].ttf`](https://github.com/google/fonts/blob/1179807583d55291a13604e30b6affd988d08bb4/ofl/notoserifjp/NotoSerifJP%5Bwght%5D.ttf) at the same commit, by the same script | [SIL Open Font License 1.1](src/assets/fonts/OFL-NotoSerifJP.txt), © 2017-2024 Adobe (as the font says), © 2012 Google Inc. (as the licence file published with it says) |
| [src/assets/fonts/poster-round.woff2](src/assets/fonts/poster-round.woff2): their round gothic, a subset of **Zen Maru Gothic** Bold (version 1.001); and [seasons-round.woff2](src/assets/fonts/seasons-round.woff2), the other seasons' | [`ofl/zenmarugothic/ZenMaruGothic-Bold.ttf`](https://github.com/google/fonts/blob/1179807583d55291a13604e30b6affd988d08bb4/ofl/zenmarugothic/ZenMaruGothic-Bold.ttf) at the same commit, by the same script | [SIL Open Font License 1.1](src/assets/fonts/OFL-ZenMaruGothic.txt), © 2021 The Zen Maru Gothic Project Authors |

## License

[MIT](LICENSE)
