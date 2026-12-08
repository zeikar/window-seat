# WINDOW SEAT

> The next station is somewhere you've never been.

**Document version:** v0.1
**Project:** A Japanese local train ride in the browser, drawn like an anime background
**Goal:** A small side project that stands on its own as something to watch, a ground-level sibling of [Elsewhere](https://github.com/zeikar/elsewhere)

## 1. Summary

You sit in the window seat of a two-car local train somewhere in rural Japan, and the line never ends. Rice paddies, utility poles, level crossings, small wooden stations, rivers, sea coast and mountain tunnels slide past outside, all procedurally generated from a seed, all shaded like a hand-painted anime background. Time of day, weather and season change slowly, so the view you left on in the afternoon is a dusk sea coast an hour later.

**Identity:** an ambient ride. Elsewhere is mostly empty space with an event every 40 seconds; Window Seat is the opposite, a view that is full every second. The interest is density and rhythm (poles ticking past, a crossing bell rising and falling, a station stop every few minutes), not encounters.

## 2. Principles

- **The train drives itself.** No steering, no game, no missions, no score.
- **Always something in the window.** Every frame has a near layer, a middle layer and a far layer. No empty plains.
- **Painted, not photographed.** The look is cel shading, flat colour bands, coloured shadows and big painted skies. Realism loses to mood whenever they conflict.
- **Japanese by detail.** Sagging power lines, crossing lights, vending machines, kanji station boards, flooded paddies reflecting the sky. The detail carries the setting, not a flag or a famous landmark.
- **Original art only.** Everything is drawn by code or made for this repo. No textures, models or art copied from an anime or a real line; stations and towns are fictional.
- **The screen is the star.** UI and cursor stay hidden and appear only on input.
- **Measure the GPU from day one.** Elsewhere's fan spun up because a per-pixel procedural surface ran every frame; here the per-frame shaders stay cheap and anything expensive is baked once.

## 3. Tech stack

| Area | Technology |
| --- | --- |
| Build | Vite + TypeScript |
| 3D | Three.js |
| UI | DOM + CSS (no framework) |
| Tests | Vitest (unit), Playwright with SwiftShader (e2e, soak) |
| Hosting | GitHub Pages (`zeikar/window-seat` → `https://zeikar.dev/window-seat/`) |

- The UI is a handful of buttons and auto-hide, so no React, no state library and no Tailwind.
- No backend, accounts, database or network calls after load.
- Vite's `base` is `/window-seat/`. Deploy with GitHub Actions; a check after `build` confirms every asset path resolves under that base.

## 4. Core experience

1. The page opens on the inside of a carriage: the lower window frame, the edge of a seat, and outside, the countryside already moving. No click needed.
2. The camera looks out sideways through the window. Near things (poles, fences, a platform edge) whip past, the middle distance (paddies, houses, trees) glides, the far mountains barely move, and the clouds almost not at all.
3. The carriage sways and bumps slightly with a rail-joint rhythm.
4. Every few minutes the train slows into a small station: the platform slides into view, the name board passes, the train stops for a few seconds, then pulls away.
5. Now and then the line enters a tunnel. The window goes dark and the glass shows a faint reflection of the carriage interior until daylight floods back.
6. Time of day, weather and the landscape biome drift over minutes, never cutting.
7. The screen stays on while the ride runs.

Ride states: `RUNNING → BRAKING → STOPPED → DEPARTING → RUNNING`

## 5. MVP features

### Required

- [ ] Full-viewport canvas, DPR cap, resize, 60 fps frame cap
- [ ] Carriage interior foreground (window frame, sill, seat edge) with the camera looking out sideways
- [ ] Infinite track along a gently curving path, generated in seeded chunks
- [ ] Three depth bands per chunk: near (poles and wires, fences, embankment), middle (paddies, fields, houses, trees), far (layered mountain ridges, sea)
- [ ] Toon shading with a shared gradient ramp and coloured shadows; aerial perspective that fades far layers toward the sky colour
- [ ] Painted sky gradient and large cumulus clouds
- [ ] Utility poles with sagging catenary wires
- [ ] Level crossings with alternating red lights
- [ ] Station stops with a procedurally named kanji board, platform, roof, bench and vending machine
- [ ] Tunnels with the interior reflection on the glass
- [ ] Day cycle: dawn, day, golden hour, dusk, night (lit windows, lit vending machines, crossing lights)
- [ ] Carriage sway and bump tied to speed
- [ ] Seed in the URL, so a copied link replays the same line
- [ ] Pause / Resume, Fullscreen, Speed, Time-of-day lock
- [ ] UI and cursor auto-hide and reveal
- [ ] Screen Wake Lock while riding
- [ ] Respect `prefers-reduced-motion`
- [ ] Stable over long runs: no heap growth, no slowdown

### Optional (after the MVP)

- [ ] Weather: rain with drops that run backwards across the glass, snow, overcast
- [ ] Seasons: flooded spring paddies with cherry trees, summer cumulonimbus, golden autumn rice and maples, winter snow
- [ ] Sea coast stretches, river bridges with the view dropping away
- [ ] Small shrines with a torii at the edge of a wood
- [ ] Procedural soundscape with Web Audio, muted by default: rail joints, crossing bell, cicadas in summer, rain
- [ ] Choose the seat side (sea side or mountain side)

### Out of scope for this version

- Real lines, real station names, real places
- Passengers, characters, dialogue
- Driving the train, timetables, a destination
- Photographic textures, downloaded 3D assets
- Multiplayer, accounts, any backend

Future ideas go in `IDEAS.md` and are not added to the current scope.

## 6. Rendering design

### The look

The target is the background painting of a slice-of-life anime: flat, saturated, readable shapes with a few clean light bands, not a 3D game with outlines added.

- **Cel shading.** One custom material family. Diffuse light is `N·L` mapped through a shared 3-step gradient ramp texture (shadow, mid, lit) with soft 1–2 px band edges, so the whole world shades from one ramp. The shadow band is hue-shifted toward blue or violet by the current sky palette, never multiplied toward black.
- **Rim light.** At golden hour and dusk, faces turned away from the camera but toward the sun get a thin warm rim, the backlit edge that makes anime skies glow.
- **Outlines.** Only near and middle objects with real silhouettes (poles, houses, station structures) get inverted-hull outlines, coloured as a darkened base colour, not black, and thinning with distance. Terrain and far layers have none.
- **Aerial perspective.** Every material mixes toward the sky's horizon colour by view distance. Far ridges become pale flat silhouettes in two or three steps, which gives the layered-depth feel of a painted background.
- **Palettes, not lights.** Each time of day is a palette entry: sky top and horizon colours, sun colour, shadow tint, ambient, fog, and the ramp. Changing the time blends two palette entries. A palette table is the one place colours live.
- **Painted textures, baked once.** Grass, paddy water, roof tiles, cloud shapes and wood grain are drawn at startup (Canvas2D or a one-off shader pass) as small tiling textures with brush-like strokes and posterised noise. Nothing procedural is evaluated per pixel per frame that could be baked.
- **Clouds.** Large cumulus as camera-facing billboards built from baked cloud textures with a lit top, a shaded underside tinted by the palette and a bright rim near the sun. They sit at the far layer and drift very slowly.
- **Bloom.** Subtle, threshold-gated, for the sun, crossing lights and lit windows at night only.

### Coordinates and the moving window

- The camera sits at the origin inside the carriage and looks along the train's side. Only the world moves.
- The train's distance along the line is a float64 `number` on the CPU. Chunk positions are computed on the CPU as `chunk start - train distance` before reaching the GPU, so float32 never sees large values.
- The line's heading stays fixed in camera space: the carriage always points the same way and the world is laid out along a path whose curves show only as the near ground curving away. (Elsewhere's slow heading drift turned its "fixed" backdrop and was removed; don't repeat it.)

### Chunks

- The line is split into chunks of fixed length. A chunk's content (biome, objects, whether a station or tunnel starts) comes from `hash(seed, chunk index)`, so the same seed gives the same line wherever you join it.
- A chunk is a pure description (data) produced by a generator with no Three.js dependency, then turned into meshes by a builder. The generator is unit-tested for determinism and for rules (no pole inside a station, no crossing inside a tunnel).
- Chunks are built ahead of the visible window and disposed behind it. Building is spread across frames so no single frame stalls.
- Repeated objects (poles, trees, rice plants, fence posts, houses by type) use `InstancedMesh`, one per kind per chunk pool, with instances recycled rather than reallocated.
- Biomes (paddies, village, forest, river valley, coast, mountain) blend over a transition length; they never switch at a chunk edge.

### Depth bands and speed

- Bands are placed at distances chosen so parallax reads clearly: near (5–15 m), middle (20–150 m), far (300 m–3 km), sky.
- Far mountain ridges are a few layered silhouette strips generated from 1D noise, not terrain, at aerial-perspective steps.
- Cruise speed is a setting (default around 60 km/h, the speed of a rural local), with exponential easing toward the target.

### Stations, crossings, tunnels

- A station is a multi-chunk feature placed by the generator. The ride planner knows the stop position the moment the station chunk is generated, so braking follows the remaining distance and the train stops with the window at the platform's middle, never past its end.
- Station names are generated from a small set of kanji parts (place elements like 浜, 谷, 原, 川, 坂, 野 combined with prefixes), with a hiragana reading and romaji below, the way real boards show them. The font is a subset of an open-licence Japanese font (for example Noto Sans JP, OFL) built at build time from exactly the characters the generator can produce, so the download stays small.
- A crossing's lights alternate while the train is within a set distance, and its barrier is down while the train passes.
- In a tunnel, the outside darkens toward the tunnel wall colour with passing lamps, and the glass shows a low-opacity reflection of the carriage interior (a second render of the interior from a mirrored camera into a small target, or a baked interior image; pick the cheaper after measuring).

### Time and frames

- All motion is driven by delta time with a 0.1 s cap. The clock stops when the tab is hidden and resumes without a jump.
- The renderer is capped at 60 fps; a 120 Hz display draws every other refresh.
- The ride simulation (speed, distance, state transitions, time of day) is a pure update separate from rendering, so it is testable by feeding dt values.

### Performance

- A GPU timer overlay (`EXT_disjoint_timer_query_webgl2`, with a CPU-side estimate where the extension is missing) exists from the first phase, behind a URL flag.
- DPR cap 2, kept as a setting.
- Reuse geometry, materials and textures; dispose what leaves. No allocation inside the render loop.
- The aim is 60 fps on a recent MacBook without the fan spinning up; trust measurement over the aim.

## 7. Screen and input

- **UI:** Pause / Resume, Fullscreen, Speed, Time (auto or locked to one time of day). Shown on mouse move, touch or key press; hidden after 2.5 s without input.
- **Cursor:** hidden whenever the UI is.
- **Keyboard:** Space pauses, F toggles fullscreen, Up / Down change speed, T cycles the time setting.
- **Touch:** a tap shows the UI. Mobile works correctly; optimisation targets desktop.
- **Fullscreen:** hide the button where the Fullscreen API is missing.
- **Wake Lock:** held while riding and visible, re-requested on return, released on pause; failures are logged, not shown.
- **Reduced motion:** under `prefers-reduced-motion: reduce`, start slower, turn off carriage sway, and make near poles less frequent. The user can still raise the speed.
- **Seed:** each load without a seed picks one and writes it into the URL (`?seed=`), so the link replays the same line.

## 8. Module layout

```text
index.html
src/
├── main.ts              # Bootstrap: wires the engine to the UI
├── config.ts            # Speeds, distances, chunk length, timings, DPR cap
├── palette.ts           # Time-of-day palettes; the one place colours live
├── sim/
│   ├── Ride.ts          # Distance (float64), speed, ride states (pure update)
│   ├── Clock.ts         # Time of day progression (pure)
│   └── random.ts        # Seeded hash and PRNG
├── world/
│   ├── generate.ts      # Chunk descriptions from (seed, index), no Three.js
│   ├── biomes.ts
│   └── stationNames.ts
├── render/
│   ├── Engine.ts        # Renderer, resize, frame loop, dt, visibility, fps cap
│   ├── toon.ts          # Cel material, ramp, outlines, aerial perspective
│   ├── bake.ts          # Startup texture painting
│   ├── ChunkBuilder.ts  # Chunk description → meshes and instances
│   ├── Sky.ts
│   ├── Carriage.ts      # Interior foreground, sway, glass reflection
│   └── gpuTimer.ts
└── ui/
    ├── controls.ts
    └── wakeLock.ts
```

Create only the files the implementation needs. The world generator knows nothing about Three.js, the engine knows nothing about the DOM UI, and the UI calls a small engine API (`pause`, `resume`, `setSpeed`, `setTimeMode`).

## 9. Phases

### Phase 1: The ride

**Goal:** Opening the page feels like sitting at a train window in the countryside at golden hour.

- Project setup (Vite + TS + Three.js, Vitest, Playwright e2e, CI on pull requests), GitHub Pages deploy with the base-path check
- Engine: frame loop, dt cap, visibility, 60 fps cap, GPU timer overlay
- Ride simulation and seeded chunk generation, deterministic
- Carriage foreground, sideways camera, sway
- Paddies and fields, poles with sagging wires, embankment, far ridges, sky gradient and clouds, one fixed golden-hour palette
- Toon material, ramp, aerial perspective, outlines on poles
- Pause / Resume, Fullscreen, Speed, keyboard, auto-hide, Wake Lock, reduced motion, seed in URL

**Done when:**

- The window shows near, middle and far layers moving at visibly different rates, with no gaps or popping at chunk boundaries.
- The same seed produces the same chunk descriptions in a unit test, and the same first frames in an e2e screenshot comparison within tolerance.
- The look is clearly cel-shaded and painted, not default Three.js lighting.
- A closest-to-worst frame measured with the GPU timer is reported in the PR.

### Phase 2: The line

**Goal:** It's recognisably a Japanese local line.

- Station stops with the ride state machine, named boards, platform props
- Level crossings with lights and barriers
- Villages with tiled-roof houses and vending machines, forests, river valleys with bridges, coast
- Biome blending
- Tunnels with the glass reflection

**Done when:** within about five minutes the ride passes a crossing, a village and a tunnel and stops at a station; the train never stops past the platform end; no object intersects the track.

### Phase 3: Time and weather

**Goal:** A view worth leaving on for an evening.

- Day cycle across all palettes, night lighting, bloom
- Time setting in the UI
- Rain on the glass, snow, overcast (optional list)
- Seasons (optional list)

**Done when:** a full day cycle runs without a visible cut, night is readable and lit, and a 30-minute soak stays flat.

### Phase 4: Polish

- Soundscape (muted by default)
- Performance pass driven by the GPU timer
- More station, house and biome variety

## 10. Verification checklist

- [ ] The ride starts on page load with no interaction.
- [ ] Near, middle and far layers move at different speeds, and nothing pops in or out at chunk edges.
- [ ] The same seed in the URL produces the same line.
- [ ] Refresh-rate independence: feeding the ride update `dt = 1/60` 60 times and `dt = 1/120` 120 times gives the same distance within tolerance.
- [ ] Coming back to a tab hidden for a long time doesn't jump the world.
- [ ] The train stops at stations with the window inside the platform, never past its end.
- [ ] No generated object intersects the track or the train's path.
- [ ] Fullscreen, pause, speed change, time setting and keyboard shortcuts work.
- [ ] UI and cursor hide without input and come back on input.
- [ ] The screen stays on while riding, and the Wake Lock is released on pause.
- [ ] With reduced motion set, the ride starts slower without sway.
- [ ] The aspect ratio is correct after resizing.
- [ ] After 30 minutes, heap, frame time and renderer resource counts have not drifted.
- [ ] Asset paths, including the font subset, resolve at `https://zeikar.dev/window-seat/`.

Each item maps to a test or a manual step in `docs/VERIFICATION.md`, and a unit test fails if a file or test title that map cites goes missing.

## 11. Instructions for AI coding agents

You are a senior frontend and graphics engineer. Using this spec:

1. Work phase by phase. A phase's "done when" holds before the next phase starts.
2. Start with Vite + TypeScript + Three.js. Add no UI framework.
3. Keep the world generator free of Three.js, and the engine free of the DOM UI.
4. The floating train distance, seeded chunks, baked textures, fps cap and GPU timer in section 6 are required design. If you find a reason to do any of them differently, say so in the issue before implementing.
5. The look matters as much as correctness. A PR that changes what is on screen includes a screenshot from the e2e run.
6. Don't build ahead of the current phase. Record new ideas only in `IDEAS.md`.
7. Every asset is original or under an open licence recorded in the README.

**First target:** a train window at golden hour, paddies and poles sliding past, drawn like a still from an anime.

---

**No destination. No timetable. Just the next station.**
