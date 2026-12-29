# WINDOW SEAT

> The next station is somewhere you've never been.

**Document version:** v0.4 (an idealised anime background and a passing day, epic #133: section 6, "The look test")
**Project:** A Japanese local train ride in the browser, drawn like a modern anime film background, in real-time 3D
**Goal:** A small side project that stands on its own as something to watch, a ground-level sibling of [Elsewhere](https://github.com/zeikar/elsewhere)

## 1. Summary

You sit in the window seat of a two-car local train somewhere in rural Japan, and the line never ends. Rice paddies, utility poles, level crossings, small wooden stations, rivers, sea coast and mountain tunnels slide past outside, all procedurally generated from a seed, and drawn like a modern anime film background, in real-time 3D: stylised anime light and colour on semi-realistic, physically lit surroundings. Time of day, weather and season change slowly, so the view you left on in the afternoon is a dusk sea coast an hour later.

**Identity:** an ambient ride. Elsewhere is mostly empty space with an event every 40 seconds; Window Seat is the opposite, a view that is full every second. The interest is density and rhythm (poles ticking past, a crossing bell rising and falling, a station stop every few minutes), not encounters.

**The bar:** a page someone opens and then sits with for half an hour, doing nothing. Less a game than the memory of a trip, rendered. The seated, sideways view helps: the camera never goes where the world is unfinished, so every effort goes into what the window shows.

## 2. Principles

- **The train drives itself.** No steering, no game, no missions, no score.
- **Always something in the window.** Every frame has a near layer, a middle layer and a far layer. No empty plains.
- **Anime light, real materials.** The look is a hybrid of anime non-photorealistic rendering and physically based environments:
  - Shading, silhouettes and colour are stylised: a soft ramp diffuse, coloured shadows, clean outlines and a vibrant but natural palette.
  - Light transport is physically motivated: cast shadows, sky ambient, reflections, atmosphere.
  - Where they conflict, stylisation wins for shape and colour, and physics wins for where light and shadow fall. Mood still beats realism: a physically correct frame that loses the golden-hour colour is wrong.
- **Photographs say what, the picture says how.** Photographs of the real thing tell what stands where: how rice is planted, how a farmstead lies in its fields, how a carriage is fitted out. How it is drawn (the sky, the colours, what is left out) comes from the picture we want, an idealised anime background, not from measuring a photograph.
- **A place, not props.** The countryside is laid out the way land is used, before anything stands on it: roads and farm tracks, irrigation ditches, paddy blocks and their levees, then a hamlet's lanes, lots, gardens, walls and hedges, and only then houses, trees and props in the places that layout made. Nothing is scattered over an open field. A better house generator can't fix a house standing alone on grass; a village generator can.
- **One hour at a time, each done beautifully.** Golden hour over paddies and a farming hamlet is drawn first, then a high summer afternoon, and only then does the day pass between them. An hour is accepted by eye while it is held still, before anything moves into or out of it.
- **Japanese by detail.** Sagging power lines, crossing lights, vending machines, kanji station boards, flooded paddies reflecting the sky. The detail carries the setting, not a flag or a famous landmark.
- **Original art only.** Everything is procedural or made for this repo, apart from open-licence fonts recorded in the README (subsets for the station names and the carriage's advertisements). Stations, towns and everything advertised are fictional.
  - VISION.md forbids copying from an anime, a game or a real railway. This plan goes further and also excludes open-licence image data: no third-party textures, models, HDRIs (CC0 ones included), LUTs or noise textures (blue noise included), and no game assets.
  - Reference titles (modern anime open-world games, anime films) are for mood and quality only, never copied 1:1, and no reference screenshots are committed.
  - The one exception is the art targets (section 6): concept frames made for this repo from its own screenshots. They are references to compare against, never loaded or shipped by the app, and the prompts that make them describe qualities (light, colour, density, line), never a title, a studio or an artist.
  - Two pictures are shipped beside the ride, neither loaded by it: the card a shared link shows, a render of the ride itself, and the tab's icon, drawn by hand in the palette's colours.
  - Open-source code is fine as code under its licence (three.js addons are MIT). Published techniques (split-sum image-based light, GTAO, coverage-antialiased wires) are implemented here, not copied as assets.
  - Why: so the look stays our own and needs no licence bookkeeping. A downloaded image is also the wrong tool here: a captured HDRI or a fixed LUT can't follow the palette, so it would fight the art direction and a later day cycle, while a baked one changes with the palette entry. Generated data also keeps the download small and the look reproducible from the code alone.
- **The screen is the star.** UI and cursor stay hidden and appear only on input, and for some seconds at the start.
- **Measure the GPU from day one, per preset.** Elsewhere's fan spun up because a per-pixel procedural surface ran every frame; here the per-frame shaders stay cheap and anything expensive is baked once. The look scales through four quality presets (Low, Medium, High, Ultra), and each has a committed budget: a p90 GPU frame time on its reference hardware, and draw call, triangle, program, texture and render-target counts checked in CI (section 6, "Quality presets and budgets"). A feature that doesn't fit a preset's budget is off on that preset, not made cheaper by looking worse everywhere.

## 3. Tech stack

| Area | Technology |
| --- | --- |
| Build | Vite + TypeScript |
| 3D | Three.js, WebGL2 through `WebGLRenderer` |
| UI | DOM + CSS (no framework) |
| Tests | Vitest (unit), Playwright with SwiftShader (e2e, soak) |
| Hosting | GitHub Pages (`zeikar/window-seat` → `https://zeikar.dev/window-seat/`) |

- The UI is a handful of buttons and auto-hide, so no React, no state library and no Tailwind.
- No backend, accounts, database or network calls after load, but for Google Analytics on the published site (section 7).
- Vite's `base` is `/window-seat/`. Deploy with GitHub Actions; a check after `build` confirms every asset path resolves under that base.

### Renderer: WebGL2, not WebGPU

The renderer stays three's `WebGLRenderer` on WebGL2. The look overhaul (#44) does not move to `WebGPURenderer` or TSL, because:

- CI renders the e2e tests with SwiftShader through WebGL2.
- About 30 hand-written GLSL `ShaderMaterial`s, the `?gpu` timer (`EXT_disjoint_timer_query_webgl2`) and the e2e pixel probes are all WebGL-specific. A TSL port would be an epic of its own with no visual gain.
- Everything section 6 plans fits WebGL2: half-float MSAA render targets, depth textures, 3D textures, instancing and `gl_InstanceID`.

The design works within these WebGL2 limits:

- **Texture units.** The guaranteed minimum is 16 per fragment shader. A surface can sample base, normal, ORM, ramp, two shadow maps, the environment and the sky's table, so every child that adds a sampler counts them.
- **Float render targets.** Half-float colour needs `EXT_color_buffer_float`. Without it, the renderer falls back to the Low path.
- **Timer queries.** Safari and Firefox lack them, so frame-time measurement falls back to `requestAnimationFrame` timing.
- **No compute shaders.** Placement happens in vertex shaders, and raymarching is amortised in fragment shaders.
- **Compile hitches.** Every program and texture of the ride is made by the first frame, in view or not, and a preset switch makes its own at the switch: with `renderer.compile`, an upload of every surface's texture, and a shadow pass that binds every depth material. None is made on first use. The one that comes later is the advertisements' printed texture (#285), made between frames and sent in pieces of a sheet; what is drawn of the platforms (#292) goes a piece at a time into the station's atlas, which is there already.

The lighting maths lives in shared GLSL chunks, so a later port is mechanical. Revisit the decision after Phase 4.

## 4. Core experience

1. The page opens on the inside of a carriage: the lower window frame, the edge of a seat, and outside, the train standing at a station, its name board in view: the last one before the line's distance 0, whose opening stretch (section 9, Phase 2) so lies ahead of every ride (#279). After a few seconds, much sooner than from any later station, it pulls away on its own. No click needed. (A frozen view, `?freeze=`, keeps its distance.)
2. The camera looks out sideways through the window, on the train's right-hand side: the train travels towards frame left, so the landscape slides past to the right, and on a left-hand double track the opposite track (and, later, trains passing on it) lies right in front of the window. Near things (poles, fences, a platform edge) whip past, the middle distance (paddies, houses, trees) glides, the far mountains barely move, and the clouds almost not at all.
3. The carriage sways and bumps slightly with a rail-joint rhythm. The rails are 50 m long: the train is 36 m from its first axle to its last, so the whole of it crosses a joint, two knocks, four, two, and then there is a short rest. 25 m is Japan's standard length. Rails of 50 m are rolled too, and longer ones than the standard are laid here and there for their fewer joints and less upkeep; that rural lines have them in particular we have not found written.
4. Every few minutes the train slows into a small station: the platform slides into view, the name board passes, the train stands for some 18 seconds, then pulls away. At some stations the doors open on the other side, behind the rider: the window then looks across a second track at the platform on its far side.
5. Now and then the line enters a tunnel. The window goes dark and the glass shows a faint reflection of the carriage interior until daylight floods back.
6. Time of day, weather and the landscape biome drift over minutes, never cutting.
7. The screen stays on while the ride runs.

Ride states: `RUNNING → BRAKING → STOPPED → DEPARTING → RUNNING`

## 5. MVP features

### Required

- [ ] Full-viewport canvas, DPR cap, resize, frame cap (about 60 fps, even)
- [ ] Carriage interior foreground (window frame, sill, seat edge) with the camera looking out sideways
- [ ] Infinite track along a gently curving path, generated in seeded chunks
- [ ] Three depth bands per chunk: near (poles and wires, fences, embankment), middle (paddies, fields, houses, trees), far (layered mountain ridges, sea)
- [ ] Hybrid surface shading: a soft ramp diffuse with coloured shadows and clean outlines, over physically based specular, normal and roughness maps, a shadowed sun and image-based light from the sky
- [ ] A painted sky from the palette's few colours, aerial perspective and height fog that take their light from it, and towering cumulus painted as masses of light
- [ ] Quality presets picked from measured frame time, with an override
- [ ] Utility poles with sagging catenary wires
- [ ] Level crossings with alternating red lights
- [ ] Station stops with a procedurally named kanji board, platform, roof, bench and vending machine
- [ ] Tunnels with the interior reflection on the glass
- [x] Day cycle: dawn, day, golden hour, dusk, night (lit windows, lit vending machines, crossing lights) (#138, #139)
- [ ] Carriage sway and bump tied to speed
- [ ] Seed in the URL, so a copied link replays the same line
- [ ] Pause / Resume, Fullscreen, Speed, Time-of-day lock
- [ ] UI and cursor auto-hide and reveal
- [ ] Screen Wake Lock while riding
- [ ] Respect `prefers-reduced-motion`
- [ ] Stable over long runs: no heap growth, no slowdown

### Optional (after the MVP)

- [ ] Weather: the sky closes over and opens again along the line, each hour with its rainy counterpart, and the rider can choose clear or rain (#189, done); the rain itself, its drops on the glass and what is wet (#190, done); its sound; snow
- [ ] Seasons: flooded spring paddies with cherry trees, summer cumulonimbus, golden autumn rice and maples, winter snow
- [ ] Sea coast stretches, river bridges with the view dropping away
- [ ] Small shrines with a torii at the edge of a wood
- [x] Procedural soundscape with Web Audio, muted by default: the train's own sound with the rail joints (#161), the guard's announcements (#163), the stops with their doors, melodies and insects (#164) and what passes outside, from a crossing's bell to the sea (#162), with the train met at a passing loop (#184), and the rain (#191)
- [ ] Choose the seat side (sea side or mountain side)

### Out of scope for this version

- Real lines, real station names, real places
- Passengers, characters, dialogue. The guard over the loudspeakers (§6, Sound) is a sound of the carriage, not a character: nobody is seen, and nobody is spoken to
- Driving the train, timetables, a destination
- Photographic textures, downloaded 3D assets, HDRIs, LUTs and other downloaded image data, and any game's assets
- Multiplayer, accounts, any backend

Future ideas go in `IDEAS.md` and are not added to the current scope.

## 6. Rendering design

### The look

The target is a modern anime film background, in real-time 3D: readable stylised shapes, clean silhouettes and a vibrant but natural palette, lit by a physically motivated sun and sky with real shadows, reflections and atmosphere. It is neither a flat toon shader nor a photoreal game with outlines added. The world, the line and the ride are unchanged by the look; only how they are drawn changes.

- **Shading model.** One surface material family (`render/surface.ts`) shades every lit surface: world, carriage, ground and water.
  - The diffuse is `N·L × shadow` mapped through the palette ramp, with a soft band edge whose softness is set per surface. Cast shadows land in the same shadow band as faces turned away from the sun, so both read as one painted shadow.
  - The shadow band is lit by the SH sky irradiance × the palette's shadow tint, so shadows stay cooler than the lit band and never go black. The tint is nearly neutral and little of the sky's own colour goes into the product (#128): a surface keeps its own colour in the shade, and white stays a cool white.
  - Specular is GGX (Smith-correlated visibility, Schlick Fresnel) from the sun and from a PMREM of the sky. A per-surface option steps the highlight into a hard-edged anime highlight.
  - A sun-side rim lights silhouettes turned towards the sun.
  - Normal mapping is tangent-free, from screen-space derivatives, so no geometry needs tangents.
  - Materials use the metalness and roughness workflow.
- **Outlines.** Ink lines of about a pixel, never black: a darkened version of the colour they lie on, thinning with distance and gone by 150 m, so they fade with the haze and the far view stays quiet. Line work is one of the cheapest and strongest parts of the anime read (section 6, "The mid-epic review"), so the depth edges are not optional on Medium and up. The sky, clouds, ridges, ground, water, wires, grass and rice have none.
  - *Inverted hulls* (`render/surface.ts`) are moved out in clip space by 1.5 CSS px, whatever the distance. On Low they are the only outlines: poles and fence posts, crossings, houses, stations, portals, the sea wall and the carriage's poles and straps.
  - *Depth edges* (Medium and up, `render/post/edges.ts`) ink houses, stations, portals, bridges, walls and hedges, whose large objects drop their hulls there, so no line is drawn twice; the poles, posts, crossings and carriage keep theirs. What hangs on a pole has no line but its transformer: at a few pixels across, a line would swallow the rest. They are a variant of the final pass, after the AO and under the shafts and the bloom. Each inked surface says so in the HDR target's alpha, which holds its coverage of the pixel after the MSAA resolve: that antialiases the silhouettes and keeps them still in motion. Creases are where two faces' planes meet, found in inverse depth (linear over a flat face at any slant), strong on outer corners and faint on inner ones. Trees take no line: it would ring every mass of a crown and cost its leaves their soft edge, and a painted background leaves foliage unlined. (The mask still tells foliage, for silhouettes only, from solid shapes.)
- **Wires** (#67). "Phone-wire" antialiasing on every preset: a wire is drawn at least one pixel of the target wide and paler by as much as it is widened, so a far wire fades and never breaks into dashes. It is a ribbon moved apart in the hulls' own shader, so it costs no program. The wires blend after the opaque scene and the clouds and under the window's glass (`WIRE_RENDER_ORDER`), test the depth without writing it, and leave the target's alpha, the ink's mask, alone.
- **Sky and atmosphere** (#134). The sky is painted: six colours of the palette from the horizon up, mixed round towards the sun's side, in one small table (`render/atmosphere/luts.ts`) that is drawn again only when the palette or the sun changes. No scattering is simulated. What is physical is the air in front of things: the palette scales Earth's Rayleigh, Mie and ozone terms, and they dim the sun's disc and set how fast distance fades. Aerial perspective and exponential height fog (`render/atmosphere/aerial.ts`) come from that air and the hour's colours, through one GLSL chunk that every material outside the carriage includes. An evening's ground haze starts 15 m out and builds up through the middle band, so its rows step back: a house at 30 m fades about 3% into the sky's light, at 70 m 11% and at 120 m 21%, while the fence and the poles stay crisp. The light it scatters in is chosen for the hour (#135; `hazeAway` and `hazeSunward`), blue away from the sun and gold towards it, and where the haze is thickest it becomes the painted sky's at the horizon. That is four colours, made on the CPU for each palette and sun, so no surface reads a texture for it. The far ridges are painted too, in one colour away from the sun and one towards it; they keep their stepped, layered fade, and the plain runs into the tree line's foot without an edge.
- **Clouds** (#134). Painted, on every preset alike, with one draw and one texture. `render/cloudPaint.ts` paints towers, banks, wisps and streaks once at startup, as masses of light with no colour in them: the light under a high sun and under a low one, the depth of the shade, and the outline. The shader (`render/Sky.ts`) mixes the two lights by the palette's sun, and only then cuts the mix into shade, a crisp edge, body and highlight in the palette's colours. So one cloud serves every hour, and between two hours the light's edge travels over it. `render/cloudField.ts` places them from the line's seed on lanes that slide past at their own speeds with the ride and the wind. The wind hardly moves the far heaps, while the wisps and streaks high up go before them fast enough to see, at a stop too (#229), and large and many enough that one is nearly always in the window (#233). A ride always opens with a tower in the window, high over the hills and never cut to a stump. Which of the five it is (two broad heaps, two tops apart, an anvil, a long wall), where it stands and how high it reaches are the seed's (#274), and none of the next few is of its shape. It keeps to the left and the middle of the window, as the night's moon, on the right, would sink it to the hills. The later ones differ more in size, now and then one is huge, and now and then there is none. They never hide the sun, or the light on the land would belie the sky: a tower that drifts near it sinks, whole and slowly, until it passes under it, paling into the bright air there, and a wisp fades. Only the clouds in view are drawn, as strips trimmed to their shapes, since clear sky costs as much to shade as cloud.
  - Their shadows drift over the land (#250, `render/light/cloudShadows.ts`), from Medium up: about a sixth of it at a time, in soft-edged patches some hundred metres long that take the sun off the fields, the woods, the hamlets and the near ridges, and go by with the land and the wind. They are a pattern of their own, not the shapes in the sky, which stand at no distance: six sines a pixel, with no texture, draw or program more. The ground by the train stays in the sun, as the light in the carriage is. No shadow falls at dusk, by night or under a closed sky.
- **Water.** One shared chunk (`render/water/waterShading.ts`) shades the flooded paddies, the ditches, the rivers and the sea (#62), inside the ground's and the waterside's own programs: baked wave normals, Schlick's Fresnel, the sky's reflection (its PMREM, clouds included and captured again as they drift, from Medium up; on Low none) and HDR sun glints for bloom. Close by one looks down into the mud, the river's bed or the sea's own blue; with distance the sky takes over. The waves keep their apparent size with distance, as a painter draws them, so they stay broad bands and never strobe. From Medium up a paddy mirrors the whole of the clouds close by as well as far off, so its water is the brightest thing on the ground (`PADDY_MIRROR` in `src/materials.ts`). Most of what any water mirrors is painted (#135): four colours of the hour, away from the sun, across, towards it and looking down, broken into strokes by the waves (`WATER_PAINT`), since the true mirror of a sky blue on one side and gold on the other is a lavender in between. The rest is the true reflection, for which the haze's light stands in on Low, so the sea is one colour on every preset. Planar reflections by preset are #63. By day a calm paddy also mirrors the nearest cloud towers, drawn from the clouds' own painting on every preset (`render/water/cloudMirror.ts`; the hour says how strongly, `waterCloud`), mixed well down into the water's blue, broken into strokes by the waves and thinning out before the banks; hills don't hide them there. Close round the sun's own direction the painted sea is deeper, so that the sun's path still shows on it when the sun stands in the frame.
- **Terrain.** The land's relief is shaded, not modelled (#70, `render/relief.ts`), on every preset, with no draw call, program or texture of its own. One baked tile of slopes, a second layer of the wave texture, gives the verge, the levees and the sand their clumps, and the ridges their spurs; furrows, wheel ruts and the levees' rounded tops are worked out in the ground's shader. A forest's floor is the same shader's: moss and drifts of leaf litter, with the low sun lying in pools between the trunks. No ground ends on a ruled line where grass meets it (#194): the verge's creeps in under a forest's first trees and the meadow's down a river valley's sides, in tongues, painted on every preset (`render/relief.ts`, `creep`) and with blades that thin out along them from Medium up. A slope leans the light either side of flat ground's own level, rather than bending a normal through the ramp, so the ground stays clear of band noise. A dry field lies in broad patches of stubble and bare earth; about half have furrows as well, faint and uneven, which run out before the field's middle. The two nearer ridges are wooded ("Vegetation" below), with their relief on the slope between the crowns from Medium up; the two farther ones are plain silhouettes but for their mountains (section 9). All four stay low, their skyline about 3° over the horizon and seldom over 5°, so that the clouds stand clear above them (#136); a range's leading peak reaches some 6°. A mountain stands clear of the haze at its foot (`config.ts`, `RIDGE_CLEAR`) in colours each hour has for it (`palette.ts`, `mountain`), darker than the sky it reaches up into: with the ridges' own it was paler than that sky and read as glass. It has the crest's warm rim right before the sun alone, and from Medium up its flanks show faint spurs. The nearest ridge swells over long stretches from a tree line into a wooded slope of 20 m and sinks back (#128), so in places it closes the fields with a dark hill and in others lets the far layers stand over them. To the sea each layer comes down in headlands (#194, `world/coast.ts`): over hills and saddles, the farther layer over the longer stretch, since the window shows kilometres of it and a short fall looks sawn off. At dusk the far layers' own colours are nearly as dark as the near ones', so that through all their haze they still stand darker than the afterglow. Of the clumps, Low keeps only the forest floor's. The ground and then the far band are drawn after all that stands on them, so their relief is shaded only where it shows, which also saves Low the ground under a village.
- **The railway's verge** (#196, `world/verge.ts`), the strip under the window. It goes by in stretches of 100 to 400 m, each a kind of neglect: mown short (a third of the way, bare but for grass, perhaps a fence, and the low weeds at the feet of its posts, where no mower reaches, #253, so that the rest counts), a shoulder of ballast with the cables' concrete trough, wild flowers, silver grass, kudzu. A pure function of the seed and the place says which, weighed by what lies beyond, and no two stretches running are alike. Each has a fence of its own, or for nearly half the way none: concrete posts and wire, old sleepers, mesh in the villages, seldom the ranch's rails. Hydrangeas stand by the crossings and stations, orange daylilies along the paddies (all of it midsummer's, as the ride is), a distance post every 500 m and a gradient post now and then.
  - *It passes at half a metre a frame*, so nothing there is fine, bright and regular: the plants are painted as masses, a lit crest over a dark foot, in drifts of uneven spacing; their light and shade are held nearer each other than the trees'; no fence's posts stand at a beat, and a mesh has its horizontals alone. None comes above the window's lower third.
  - *It costs no program, texture or draw.* The plants are trees of a kind: pictures in the painted trees' atlas, on cards in the same draw, bowing in the same wind, on every preset. The fence, the line's posts and their figures are boxes of one draw with one outline, the fence's wires are in the overhead wires' mesh, and the ballast, the straw and the trough are the ground's own shader and mesh.
- **Vegetation.** Instanced grass and rice. The rice is planted as by machine (#126, `render/vegetation/riceRows.ts`): small tufts in straight rows that run away from the line, leaning a little by field, so one looks down between them to the water; rows along the line would hide it behind one another. They sweep past, so their spacing is what keeps them from strobing: at 60 km/h and 30 frames a second a frame moves them 0.556 m, and that must stay well under half a row, even when a frame comes late, so they stand 1.35 m apart and not a real paddy's 0.3 m. At 100 km/h and 30 frames a second they pass the half; a full field's uneven tufts still pair the frames up right there, while a young field's rows may seem to stand or run back, a known limit of slow devices at the top speed. By its parcel and its place along the line a paddy is still open water, just planted (a few thin leaves) or full (tufts that reach over to the next row and close up), so a minute's ride passes all three. Low draws no tufts: faint, broken lines on the near water and a breath of green. A paddy's levees are low banks of two grassy slopes, uneven along the top near the line (`render/parcels.ts`). Trees are painted (#136). A tree is a picture, stamped at the start by the GPU from a few clumps of painted leaves (`render/vegetation/treePictures.ts` says what goes where, `treePainter.ts` paints it): masses of light and no colour, which the palette's five greens of the hour then colour by where the sun stands. The window never turns, so a picture facing the line is enough. From Medium up a tree within 48 m is two of them, its wood and the masses behind on a flat card and its leaves before them on one that bulges towards the line, so that the crown turns as the train passes and stays one crown; a tree farther off, and every tree on Low, is one flat card (`treeCards.ts`). A hash of its place picks its picture, its tone and which way round it stands. A conifer turns the light round its trunk as one, tier over tier nearly to the ground; every tree's foot stands in its own shade, and drifts of undergrowth stand at the feet of a wood's trees. The grass's wind bends the cards, the sun's shadow falls on them where they stand in the world, and coverage is taken by the MSAA samples from Medium up. The pictures of the trees in view, and of those whose shadows are, are painted before the first frame and the others one a frame, the first to be needed first, so none ever stands unpainted. The two nearer ridges are woods: rows of treetops from the same pictures, each row before the last, smaller and quieter on the farther ridge (`ridgeCrowns.ts`); the slope between and below them is laid with the same treetops, row over row, in the ridges' own shader, so Low needs only the rows at the crests. No two cards that overlap stand at the same depth (#240, `render/depthSteps.ts`): the GPU's rounding would choose which is in front, another at every pixel and frame, and the woods would crackle. The same holds for the houses' faces (#244, `houseMesh.test.ts`). Half of the dry fields are under soybeans (#223), low bushes in the same rows over dug soil, a deeper green than the rice, so that neighbouring fields differ. Of the other half some are under sweet potatoes (#238), low and dark over their ridges in the same rows, and now and then, every few kilometres, one is a field of sunflowers in flower (`world/crops.ts`): rows of the garden sunflowers' cards along the line, each standing for more plants the farther out it is, over shaded ground without blades. The rest stay grass. The wind crosses the crops in waves (`render/vegetation/wind.ts`): long crests over which the leaves turn their pale sides up.
- **Post chain.** Everything renders linear HDR, in this order: scene (HDR, MSAA) → GTAO (tinted towards the palette's own AO tint) → sun shafts → bloom → one final pass (exposure, tone mapping, vignette, sRGB output, the grading LUT, dither). Each pass is gated by preset. The LUT comes after the sRGB encoding, as its even steps are even to the eye there, and the dither last, so neither the LUT nor 8 bits band the sky.
- **The carriage's light** (#66, `render/light/cabin.ts`). The interior is lit by its own room, on every preset alike, with nothing captured, sampled or baked for it, so it costs no texture and no pass, and its fragments leave out the world's terms (the sky light, the shadow maps, the haze).
  - The ceiling lights go through the ramp, dimmer than the window (#128), so the view stays the brightest thing. They fall off towards the floor and into the contacts: each vertex holds how open the room is there, worked out once as the carriage is built, which darkens the wall down to the bench and under the rack, the seats' crease and the kick plate under the cushion.
  - The sun comes in through the window: a point is lit where the way to the sun leaves by the opening, so the window frame, the mullion and the bench's back cast soft shadows with no shadow map. The true 12° sun passes over the bench to the floor, out of the frame, so the bench alone sees it lifted to 34° on the same bearing, as a painter would, and its light falls across the seats. The window frame, the grab poles and the straps take the true sun. It fades out in tunnels and as the sun sets.
  - What the light alone leaves flat is painted (#131): the window's reveal falls off from the glass into the room by its vertex colours, and the sash bar has a lit top and a shaded underside. The bar crosses the narrow pane alone, over the horizon, so the wide pane keeps the clouds, the road and the station's name board clear.
  - Stainless reflects the room worked out from its planes: the window ahead, brightest, then the windows across the aisle, the ceiling, the dim floor and the dimmer length of the car.
  - The moquette is one small woven figure; the seats' rounding, seams, wear and the sheen of the pile are drawn over it. In the sun it turns amber: the pile scatters the light in a colour the hour chooses (`cabinPile`), for the cloth's own blue would turn the sun's gold grey, the light yarn glints gold, and the patch softens and fades away from the window, each seat's crown catching it a little differently.
  - Its colours are palette entries of their own (`cabin*`), and none of it is bright enough to bloom.
- **The summer afternoon** (#137) is the palette's second hour, `?time=day` (the golden hour is `?time=golden`): a deep blue sky, white cumulus, saturated greens and white light. Its sun stands high, 37° up, and to the side and behind the seat's view (152° round from straight out of the window), so that what one looks at is lit from the front and its shadows are short; with the sun in front, as at the golden hour, a noon scene would show its shaded sides. At that height a station's roof would keep the whole platform dark, so the sun is just low enough, and the roof's front edge drawn back just enough, for it to reach the platform, the machine and the lower part of the name board. Coming from behind, it enters the car by the windows across the aisle and lands white on the seats, which stay darker than the view. The shade is deep and close to neutral: it is what sells a high sun under eaves and roofs, while white in it still reads as white. Only the palette's entries differ between the hours.
- **Dusk and night** (#139) are two more palettes, `?time=dusk` and `?time=night`, and the lamps are their subject.
  - At dusk the sun is just under the horizon (−2°): its last light lies on the low sky, deep blue above it, and nothing low is lit from the side. The shadow maps are laid for a sun of 3° at least (`SUN_SHADOW_LEAST_ELEVATION_DEG`), or a light from below the ground would run along the feet of walls. By night the moon is the key light. The ground is dark, but never black.
  - Between the two the light in the sky changes its place, and a light that went from the one to the other would sweep its shadows over the land. So the sun's light goes out first, then its place changes while it lights nothing, then the moon comes out at its height (`render/hours.ts`, `handOver`).
  - No shader has a loop over lamps, and no surface is told of one. A lit window is a second picture in the atlas that its corners switch to: a corner's `u` carries which kind of lamp it is and when in the evening it comes on (`render/surface.ts`, `lampU`), so the hour's `lampsOn` lights them one after another. A vending machine's front has one picture, whose alpha says how much of each part shines (its window, its head, its poster), and shines a third as strongly by day (#292), to show its drinks under a roof. A few windows come on before the evening does: they are lit at the golden hour, when no lamp casts light yet, and none is by day (#194). Greenhouse film is no lamp: the day shines through it and goes with the hour's sky, and now and then a faint lamp is left on behind it. What a lamp casts is painted: a pool that brings up the colours of what it lies on, a halo round it, a streak down the water, and the train's own windows on the grass beside it, all one instanced square and one program with the tunnel lamps' (`render/lampGlow.ts`), two draws a slot and none at an hour without lamps. A dark pane mirrors the hour's sky.
  - Street lamps (`world/lamps.ts`) stand by day too: on the line's own poles near houses and crossings, and on posts along a hamlet's lanes.
  - The window mirrors the carriage by night as in a tunnel, fainter than the view behind it. On Low it comes only as night falls: at dusk it would be two or three steps of 255.
  - On Low the dark hours cost within 4% of the golden hour's frame at the village, a stop and a forest crossing. A slot lays the train's light over its own ground alone, the sky looks for a star only in the cells that hold one, and the glass's tint and its reflection are drawn at once.
- **Shadows on the ground** (#159) have one clean edge: on every preset with shadows the ground smooths the shadow map over nine texels, only where its first tap finds an edge, and cuts it once, where half the sun is gone, so the map's texels don't show as steps. Their shade is the hour's tint in the sky's light from straight up, but never in less than the fields have: by day the painted zenith is so deep against the horizon that the embankment's shadows would be all but black.
- **Palettes drive lights.** A palette entry (`palette.ts`) holds everything a time of day needs:
  - colours (sky targets, sun, shadow tint, ambient, ramp, albedos; distance fades into the sky itself, so there is no fog colour)
  - the sun's direction and intensity
  - exposure
  - the air (Rayleigh and Mie scale, ozone, fog density, falloff and maximum)
  - grade parameters

  The hour can change while riding (#152, `render/LiveHour.ts`): one call puts a palette in force everywhere, making no texture, program, geometry or render target. What is cheap (the look's uniforms and ramp, the haze's light, the sun and its shadows, the carriage, the exposure, bloom, shafts and occlusion) changes in the next frame. What is dear is renewed a step a frame, the old one in use until the new one is whole: the sky's light (one face of the captured sky, or an eighth of Low's sum), the grading LUT (4 of its 32 layers), then the interior's reflection in the glass when it is next seen. That takes 9 frames; the hours asked for meanwhile wait, and the last one wins. `render/LiveHour.test.ts` fails for a palette field that nothing follows, and `e2e/hour.spec.ts` holds a changed frame to a loaded one, pixel for pixel. Two hours mix channel by channel (`render/hours.ts`): what is gold in the one and blue in the other, the air and what mirrors it, passes through a pale haze, and everything else keeps its colour on the way. Mixing round grey instead was tried, and turns the low sky green half way.
- **The day passes** (#138). `sim/DayClock.ts` is the pure clock: a list of hours it rests in (`DAY_STATIONS` in `config.ts`), and the way from each to the next. `render/PassingDay.ts` puts what it tells in force. A ride begins with the last two minutes of the summer afternoon.
  - In the open the afternoon takes 4½ minutes to become the golden hour, that and dusk three minutes each to become the next. The colours go evenly. From the afternoon to the golden hour the sun keeps its own time, because between the two it passes along the train, where it lights neither the seats nor the platform: it stays near one end and crosses to the other over 800 m of line, as if the line took a bend. It crosses in a tunnel if one comes in time, and never at a stop. While the train stands at a platform the light stands too, for there the eye would find a creeping shadow.
  - The night turns into the next afternoon in a tunnel, the next that is long enough, and the train comes out into another day. At 60 km/h a night so lasts some eight minutes. Where no tunnel has come 12 minutes after its rest, a dawn comes in the open: the evening run backwards, through dusk and the golden hour without a rest, some five minutes in all, its stops among them. On 40 lines of three hours, 35 nights of 211 ended so. A whole day takes about half an hour.
  - Each thing moves as often as it must: the sun and its shadows in every frame of the crossing, the colours some ten times a second, the captured sky and the grade's table about every ten seconds, which the drifting clouds ask for anyway. The colours hold still for the few frames in which those two are made, so nothing is drawn half made.
  - Shadows keep their texel grid as the sun moves a little (`render/light/Sun.ts`): a point of the ground before the window stays in its place in a texel.
  - The toon ramp's bands blend between the hours, and only there (`DAY_RAMP_SOFT`). All flat ground has one angle to the sun, so with a crisp edge the whole land changed band within a second, a tenth darker.
  - Under `prefers-reduced-motion` the sun crosses over twice the line, and a chosen hour comes at once.
- **The weather closes the sky over** (#189). `sim/Weather.ts` is the pure clock: spells of rain lie along the line by its seed, and it tells how far the sky is closed over, how hard it rains and how wet things are. This bullet is the sky's.
  - Each hour has a rainy counterpart, a palette entry of its own (`RAINY_DAY`, `RAINY_GOLDEN`, `RAINY_DUSK`, `RAINY_NIGHT`), not the hour with grey over it: a bright silver sky over vivid wet greens, a pale warm light under the cloud's edge, a deep blue in which the lamps are strong, and a night that they carry alone. The air is near and pale, so the ridges sink into it, and the water mirrors a pale sky. Under a closed sky the light has no direction: the ramp's bands go out, and with them every cast shadow, and what is left is the sky's own light from above. The interior and a crossing's lamps keep theirs, as their light is not the sun's.
  - An hour comes to the live hour as two, under a clear sky and under a closed one, and the picture is as far between them as the sky is closed. So hour and weather each go their own way, also both at once, and the colours move, the light is renewed and nothing is made as when the day passes. The sun stands in the rain where it stood, unseen, so the weather turns no shadow: it only puts them out. A clear sky draws exactly what it drew before there was weather.
  - The cloud that closes the sky is more of the same clouds (`RAIN_LANES` in `config.ts`): the painted banks and wisps again, one and a half to four times as large, lain flat and soft all round, darker overhead and lighter towards the horizon. They come one by one, the high ones first, in the clouds' one draw, and the towers go behind them. Under a clear sky they are not there at all.
  - By itself the sky takes 1.8 km, nearly two minutes, to close over before the rain, and as long to open after it. The rider's choice (the settings menu, W, `?weather=`) comes in six seconds, and at once where an hour would. A frozen or a measured view is clear unless `?weather=` asks.
- **The rain itself** (#190; `render/rain/`) is the drops on the window, what falls outside, and what is wet. All of it follows `Weather.rain` and `.wet`; in clear, dry weather its meshes are left out of the frame and its shader terms stand behind branches on the look's uniforms, so the picture is the same to the pixel.
  - The drops are simulated (`sim/GlassRain.ts`, pure and seeded): they land, some in clusters, sit, merge and dry, and now and then a plump one lets go, takes up those in its way, leaves a lane wiped behind it and a wake that breaks into beads. Standing they run down and wander; the train's wind bends their way back along the glass, nearly level at a line's speed, and rail joints jolt them. It steps 60 times a second whatever the frame rate, so 30 and 60 frames a second show the same rain. In a tunnel none land and those there dry.
  - They are painted, not refracted: one instanced draw that reads no picture of the scene. A drop shows the hour's low sky at its foot and its land at its head, upside down as a small lens does, with a line of shade round it and a speck of light; by night the carriage's light warms it and the few brightest lamps outside, wherever they stand (`lampsSeen` in `render/lamps.ts`), light its far side. It lies on the outside of the glass, so the frame, the mullion and the sash bar hide it by depth.
  - Outside, fine streaks fall in eight depths, 4 to 55 m out, one instanced draw whose buffer is never written: each layer slides past by the ride's time, and a drop comes in somewhere else each time it has fallen through. They slant with speed, always less than the drops on the glass run, and are the low sky's colour laid on thinly: light against what is dark, all but lost against the sky. The train's own air carries them, so they pass slower than the land.
  - None falls, and nothing is wet, under what a station has over its platform, or in a tunnel: `world/shelter.ts` gives the one box before the window, a station's by its look (#195): a roof, a hut or a shelter, a house's eaves, a wagon; none at one open to the sky, whose platform gets wet and mirrors its lamps.
  - Wet ground (`render/rain/wet.ts`, a chunk the surface family, the ground and the waterside share) is darker and richer, mirrors the low sky at a glancing look, most in the puddles that lie on roads, yards and platforms and shrink as it dries over some minutes; on a farm track they stand in its two wheel ruts, long and broken (#232). Drops ring on paddies, ditches, rivers and the sea, and on wet ground close by, drawn in doublings of the distance as the waves are. By night lamps, lit windows and vending machines lie in it as streaks (`GLOW.wet`).
  - Low has all of it with fewer streaks. Under reduced motion under half as many streaks fall, and slower, and a third as many drops run, at under half their speed.
- **Colours live only in `palette.ts`** (guard-tested, unchanged).
- **Material parameters live only in `src/materials.ts`.** One row per surface (concrete, wood, roof tile, plaster, stainless, moquette, glass, grass, foliage, water, …) holds roughness, metalness, F0, normal strength, rim, ramp softness and outline settings, and names its albedo by a `palette.ts` key. Material factories accept only a surface key, never numbers, and a unit test checks that every row's key resolves.
- **Baked once.** Grass, roof tiles, clouds and wood grain are still drawn at startup, and so are:
  - normal and ORM (occlusion, roughness, metalness) maps, baked once when a preset that draws them first comes into force (Low never pays for them)
  - slopes of the waves and of the land's relief (two layers of one texture, on every preset)
  - the trees' pictures, stamped by the GPU from a few clumps of leaves (#136)
  - blue noise
  - the grading LUT

  The Phase 1 textures (128 px, posterised) pixelate next to physically lit surfaces, so the baked maps are higher resolution and less posterised. Nothing procedural is evaluated per pixel per frame that could be baked. Startup bake budget: 500 ms of CPU or less on the CI runner, for all that the CPU paints and works out: the clouds, the canvases, the maps and the lists of the trees' stamps. The trees' pictures are the GPU's work and have a budget of their own there (`TREE_PAINT_BUDGET_MS` in `e2e/budgets.ts`): 300 ms before the first frame on High and 200 ms on Low, and no later step over 50 ms. CI's GPU is a software one, so those say how much is painted, not how long a real GPU takes; that is unmeasured.
- **Bloom** belongs to this look: threshold-gated, for the sun, the glints on water, the bright sky and a crossing's lit lamp, whose red is past the threshold (#67). Bloom tuning for night emissives (lit windows, crossing lights at night, vending machines) stays in Phase 3.

#### The look test (v0.4)

A throwaway branch (`spike/anime-look`, `?look=golden` and `?look=summer`) drew the four outside views as an idealised anime background, twice: at golden hour, and on a high summer afternoon. The maintainer chose that look, with both hours joined by a passing day (epic #133). Its frames are the target for the work that follows.

**What made the difference, in order:** the painted sky, the chosen colours (shade, haze, ridges, grass), the painted trees and wooded ridges, the water in chosen colours, the light in the carriage. The houses, stations and fields already held up.

**What it settled:**

- **The sky is the lead.** One towering cloud with clear masses of light and shade and crisp lit edges, over a gradient of a few chosen colours. A cloud lit by the sun's true place fell to patches; a painted light, higher and more in front, held it together.
- **Baked pictures hold masses of light, not colours.** The palette colours and mixes them, so one cloud and one tree serve every hour and can pass from one into the next.
- **An hour is one palette entry,** and nothing else knows what time it is.
- **Shade carries a clean colour,** never grey, and white still reads as white in it.
- **Water mirrors chosen colours.** The true reflection of an evening sky mixes blue with peach to lavender.

**What it left open:** painting the pictures took 4 to 5 s at startup against a budget of 0.5 s, Low was 3 to 20% slower, and only stills were judged, so whether painted trees hold up as they slide past was left to #136. Its answer: they do with the crown on a card of its own that bulges, and the pictures are stamped by the GPU.

#### The mid-epic review (v0.3)

Halfway through #44 (17 of 27 children merged), the look was reviewed against three code-built anime cities on GitHub and against an outside critique of the screenshots. Its findings re-order the rest of the epic (section 9).

**What works.** The carriage interior already reads as a Japanese commuter train (straps, blue long seats, ad frames, station board, vending machines) and is not rebuilt. The sky, the lit clouds, the shadowed sun and the sky light are in place.

**What is weak, in order of cost to the frame:**

1. **Layout** (addressed: section 9, "The place"). Houses and trees stood on a big grass plane: every middle-band field took its cover on its own, and village houses sat in lots cut from a field, facing the line. No lanes, farm tracks, ditches, walls or gardens related them, so the parts looked placed, not lived in. This was the largest gap, and no amount of detail on the objects would have fixed it. The land is now laid out first, and everything in the middle band stands in a place that layout made.
2. **Light coherence** (addressed: #59, "Tone mapping and the grade" below). The sky was a pink golden hour, but the ground, roofs and trees didn't carry its warmth: they were lit a neutral pink, and shaded a cold periwinkle. The lit band now sits in the sun's amber, the low band the level ground lies in too, and the shadows on the sky's cool side, and a unit test holds both hues.
3. **Depth** (addressed: #53). The far ridges stepped back, but the middle and near distance had little aerial perspective, so the scale of the land didn't read: a house at 100 m had nearly the contrast of one at 25 m. The haze now builds up through the middle band, and a unit test holds its steps at 30, 70 and 120 m.
4. **Vegetation** (addressed: "Vegetation" above). Tree crowns were uniform lumps. A crown is now several masses of different size, lean and colour, and trees differ from each other.
5. **Life.** Stations and villages need the small things that say people use them: tactile paving, stained and patched concrete, roof structure, drainpipes, timetables, weeds in cracks.

**What the comparable projects do.** Three walkable anime cities built purely in code with Three.js (a level-crossing suburb, a small street, and a reconstruction of a real district) all converge on the same recipe:

- stepped light with the shadow bands shifted towards a cool blue, not only darkened
- screen-space ink lines from depth (and normals), fading with distance
- a strong cool fill opposite the sun, so shadows are coloured, never dark
- a split-tone grade (violet darks, warm paper-white lights, lifted blacks)
- density: painted signs, props and clutter everywhere the camera looks

None of them leans on bloom, reflections or volumetric clouds for the look. So for the rest of #44, line work, the grade, aerial perspective and density come before the expensive physical features, which move to the end or out (section 9).

**Art targets (optional).** Each outside reference view (paddies, village, station, coast) may get a concept frame at the window's default framing, made for this repo from its own screenshot with the carriage and window kept in place: the target quality for that view. They live in `docs/art/` and are never loaded by the app (section 2, "Original art only"). Each screen-changing PR from here on puts its screenshot beside the target for the view it changes, and #71 compares with those that exist. Nothing waits for them: the look is signed off by the maintainer's own eye, on the live page.

#### The sun: three-quarter backlight, just off frame

The default golden-hour sun sits at **azimuth 60° and elevation 12°**: 60° from the view axis towards frame right, 12° above the horizon. The train travels towards frame left, so the sun lies towards the rear of travel, behind the train's shoulder.

- At the default 16:9 view (50° vertical, about 79° horizontal field of view) the disc is about 20° beyond the right edge of the frame, and its glow fills the right-hand sky. On the widest windows the streaming plans for (3.7:1) it reaches the edge.
- Faces turned to the camera are on the shadow side (`N·L` about −0.5), faces towards frame right (the rear of travel) are lit (about 0.85), and the ground is lit at a grazing 0.2. So every frame shows both cel bands, sun-side rims on silhouettes, and long cast shadows that rake along the line towards frame left and the viewer (an 8 m pole casts about 38 m).
- The ground at `N·L` about 0.2 sits in the mid band, close to the shadow edge (about 0.05 above it), so a normal map can tip its pixels back and forth across the band edge. #50 and #51 keep the ground's ramp softness and normal strength low enough that the paddies and fields don't break into band noise, and #70's relief moves the light level itself instead of the normal.
- Why not full contre-jour: the Phase 1 palette's sun, about 22° off the view axis and 9° up with the disc in frame, washed the view out with glare in the reference spike, and more of the visible faces sat in the shadow band.
- Why not front light: a sun behind the viewer flattened the world. Faces were lit head-on and the shadows hid behind their casters.
- The spike settled on 60° and 12°, and its shadowed-sun result there was the single biggest visual gain.

Consequences for the children of #44:

- The palette's `sunAzimuthDeg` and `sunElevationDeg` move from 22° and 9° to 60° and 12° in #50, the first change that lights by the new model. They stay palette values, tuned in #71 if needed, and the debug sun-elevation hook moves the sun, shadows, sky, ambient and reflections together.
- The sky's clouds already keep clear of the sun's azimuth from the palette, so they follow the move.
- Sun shafts (#58) take the sun's screen position even when it is just off frame, so the shafts fall in from the right edge. They are skipped only beyond that margin (they fade out from 10° to 30° beyond the frame, so the default sun draws them at about half strength), with the sun on or below the horizon, or when the sun is behind the camera on the carriage wall's side. With the sun in frame they draw at 0.4 of that strength, rising to full 10° beyond the edge: in frame, bloom spreads the sun's glow, and the shafts' blurred sky at full strength would wash over the view. The sun's disc counts for no more than the bright sky round it (the mask clamps it). The carriage itself (nearer than its window wall) neither occludes nor takes them: they are in the air beyond the glass.
- Shadow cascades (#55) extend their fit towards the sun for casters outside the view.

#### Tone mapping and the grade (#59)

- **The operator is Khronos PBR Neutral's highlight compression without its toe** (`soft`, `render/post/toneMapping.ts`), on every preset. A linear clamp, Neutral and AgX were compared on High at the six reference views. ACES was never a candidate: it shifts hues and crushes the palette.
  - Below its start (0.8 of white) every colour shows as painted. Above, it holds the hue, so the clouds and the streaks near the sun, and the sun's path on the sea, which the clamp cut to flat white, keep their cream and gold. Only light far over white whitens (by the square of what is compressed away, where Neutral goes by the light itself): the sun's disc is white, and a crossing's lit lamp stays red, where Neutral showed it pink.
  - Neutral itself also takes up to 0.04 off every channel, to cancel the 4% that a physically lit dielectric reflects at any angle. The painted albedos have no such share, so the toe only crushed them (a grey of 0.25 showed as 0.13), and a grade strong enough to undo it veiled the sky.
  - AgX greyed the carriage's cream panels, washed the sky to a dusty pink and took the green out of the fields. Bringing the palette back would have been the grade's whole work.
- **The grade** (`render/post/grade.ts`) is one formula from the palette: lift, gamma and gain, saturation about the luma, and a split tone each for the darks (blue-violet) and the lights (warm). At golden hour it is light: black lifts to a dark violet, the lights warm, and the colour comes up a little. It works on the tone-mapped image in sRGB. Medium and up read it from a 32³ half-float LUT, baked in about 10 ms on the CI runner when a preset first draws through the final pass and again only for another palette. The final pass's dither comes after it.
- **Low folds the same formula into its materials** as they encode their output, through the shader chunks they all include, with no texture or program more. Every fragment runs it, so the sRGB curve, the tone curve and the saturation are fitted as one, a√x + bx + c, in place of three.js's power: about 2 levels of 255 from the LUT's grade, and never 6. A see-through surface is graded before it is blended rather than after. Added light (the tunnel lamps' glow, the glass's reflection) skips it, or the lift would add light where there is none.
- **The light carries the evening, not the albedos.** A grade can't warm the land without warming its shadows, so the palette's light was changed first: a more amber sun (no further than the sea still reads blue under it), a ramp whose middle band (the level ground's, at `N·L` 0.2) takes most of the sun, and a shadow tint moved from periwinkle to violet, which #128 then took back to a cool near-neutral. The clouds' tints are creamier and their sun stronger, and the sky's colour a little fuller, so the sky keeps its glow over the warmer land.
- **The shade** (#128) is what sets the land dark against the bright sky, so nothing may lift every dark alike or colour every white.
  - The window glass is drawn unlit over the whole view: a dark tint at 1%, next to nothing. A pale one at 7% laid a veil that no dark could get under, and greyed the greens.
  - Violet shade was blue taken twice, the shadow tint times the sky light's own colour. The tint is a cool near-neutral now and the sky lends a tenth of its colour, so white in the shade has under half the chroma it had; unit tests bound it.
  - The veils that are left are small: the shadow lift, the ambient, and the haze at the nearest ridge's foot, which is enough to hide the edge of the plain and no more.
  - The carriage's lamps are dimmer than the evening outside, so the window stays the brightest thing in the frame.
- **Fidelity.** Every albedo stays within ΔE2000 6 of its swatch after tone mapping and the grade, under white light at full strength: neither repaints the palette (the worst is under 3). The sun's own colour is left out of that, because no warm sun passes with it in: a pale blue-grey under amber light must look amber. With the sun in, and discounted as the eye does, the mean stays under 5 and the worst under 10.

#### Quality presets and budgets

Four presets scale the look. One table in `config.ts` holds every per-preset flag and size, so each feature reads only its own entry. The numbers below are the plan's starting point: #71 measures them on the maintainer's Mac and tunes them, and the table here is updated with it. The hardware in the table is what each preset aims at; only High's budget is a gate, on that Mac, and the other presets' readings there are recorded beside it.

| | Low | Medium | High | Ultra |
|---|---|---|---|---|
| Reference | CI SwiftShader, old iGPU | Iris Xe / Apple M1 | recent MacBook | RTX 4070-class desktop, 1440p |
| p90 budget | frame time (whole-frame wall time): ≤ 125% of the pre-epic SwiftShader p90 | GPU: 10 ms | GPU: 10 ms | GPU: 8 ms |
| DPR cap (and at most 3200 × 1800 px in a large window, #212) | 1 | 1.25 | 1.5 | 2 |
| MSAA samples | canvas MSAA (browser default, 4 on SwiftShader; direct path) | 2 | 4 | 4 |
| Sun shadows | off | 1 × 2048 to 60 m | 2 × 2048 to 150 m | 2 × 4096, soft PCF |
| IBL | SH + analytic sky specular | PMREM 64 + SH | PMREM 128 + SH | PMREM 256 + SH |
| Normal and ORM maps | off (flat rows) | on | same | same |
| Outlines | hulls | depth edges; hulls on thin things | same | same |
| GTAO | off | ½ res, 8 samples | ½ res, 12 | ½ res, 16 |
| Bloom / shafts | off / off | on (4 levels) / off | on (5 levels) / ¼ res, 32 taps | on (6 levels) / ¼ res, 48 taps |
| Grade LUT, lens | the grade in the materials, no lens (no post on the direct path) | LUT, vignette | same (no film grain: over a still carriage it flickers, #212) | + subtle CA |
| Clouds | painted, one draw | same | same | same |
| Clouds' shadows | none | yes | same | same |
| Water reflection | env only | planar ¼ res (far + sky) | planar ½ res (+ middle band) | planar ½ res (+ vegetation) |
| Grass / rice | shader rows (today) | to 50 m | to 100 m | to 150 m, denser |
| Trees | solid crown masses | alpha cards + wind | same | + denser foliage |
| Advertisements (width of each, texels) | 240 | 336 | 432 | 576 |

"Same" and "+" read from the column to the left. CA is chromatic aberration. Planar water reflections (#63) are deferred until after #71's sign-off and may be dropped: until then High and Ultra draw the environment reflection, and the table keeps their row as the intended scaling. A raymarched cloud layer (#61) was planned for High and Ultra and is dropped: every preset draws the painted sky (#134). Render scale = the DPR cap: each preset renders at `min(devicePixelRatio, DPR cap)` × the CSS size, with no separate scale factor. #46's Low path is (b), the HDR target plus the final pass, if it costs no more than 8% over the baseline, otherwise (a), direct to the canvas with canvas MSAA and no post. #46 measured (b) at about 24% (p50 and p90) over the baseline on SwiftShader, so Low draws direct (a): every material tone maps and encodes sRGB itself, and the sky dithers its own gradient. Medium and up draw through the HDR target. Both candidates' numbers are in `e2e/budgets.ts`.

**Ultra's post** draws its AO at half resolution and its shafts at a quarter since #263 (they were full and half). On an Apple M4 (Chrome 159, 3397 × 1695 px, 2026-12-27, #71) Ultra rode at 31 fps, its frames one and two refreshes apart in turn, which the eye sees as flicker. The AO alone read 432 M texels a frame there, now 108 M, and the shafts 82 M, now 20 M, for a picture that differs by 1 level of 255 on average.

High's 10 ms, split by subsystem (p90, ms):

| Subsystem | ms |
|---|---|
| shadows | 1.2 |
| opaque world and interior | 3.0 |
| vegetation | 1.5 |
| water and planar reflection | 1.2 |
| sky and clouds | 0.8 |
| depth edges | 0.3 |
| GTAO | 1.0 |
| bloom and shafts | 0.6 |
| final pass | 0.4 |

Definitions the budgets use:

- **Reference views:** seed 7, frozen at the paddies, a village, a station stop, the coast, a tunnel portal and an interior close-up (the six screenshot views of #48), and, since #168, at the first stop with the doors on the left (`facing`).
- **Pre-epic baseline:** main at the Phase 2 sign-off (8f513e6), measured as #46 records it in `e2e/budgets.ts` at the six reference views of then (`REFERENCE_VIEWS` in `src/referenceViews.ts`; the interior close-up is `?view=interior`): SwiftShader frame-time p10, p50 and p90 at 1280×720, and `renderer.info` counts. The CI Chromium's SwiftShader has no timer queries, so `?gpu` shows only a CPU estimate there: a frame's time is measured as the frame drawn and waited for with a 1-pixel readback (the method is in `e2e/budgets.ts`). Low's budget compares its p90 with the baseline's p90 at 1280×720. The counts at `facing` were read later, from the same commit (`BASELINE_COUNTS`), and its frame times are held to the station's.
- **Draw calls** (shadow passes included), against the pre-epic baseline at the reference views: Low 1.15× or less, Medium 2× or less, High and Ultra 3× or less. Low draws no more than the baseline at any view. From Medium up the station stop draws the most: a hamlet stands behind it, and every shadow cascade redraws the casters in it (28 of Medium's calls there, 58 of High's and Ultra's). It draws 87 calls on Low, 117 on Medium, 152 on High and 154 on Ultra; the platform, its roof and its furniture are one mesh (#69), so a fitting there adds triangles and no draw, and a slot's houses are one mesh and a second draw for their thin fittings (#68). Medium's, High's and Ultra's limits leave room above that (262 on Medium, 393 on High and Ultra there), so that detail isn't given up for a few draws; they are provisional until #71 measures real GPUs. Each caster still costs a draw in every cascade, so a change that adds draws reports how many. The post adds only full-screen triangles (GTAO 2, bloom 6 to 10 by its levels, the shafts 2; the depth edges none, as part of the final pass), the grass and rice one instanced draw per middle slot in view, a slot's trees another (in each cascade too), and a slot's block walls, hedges, shrine and props are one mesh. The lanes, tracks, ditches, levees, yards and gardens draw in the ground's own mesh.
- **Programs and textures**, against the same baseline: Low 1.2× and 1.25×, Medium 2× and 2.92×, High 2.08× and 3.34×, Ultra 2.08× and 3.42×. Every view has the same programs: 30 on Low, 50 on Medium and 52 on High and Ultra, all of each limit, the rain's two (#190) among them whatever the weather. Every view has the same textures too, as the first frame uploads all of the ride's (#42): 14 on Low, 34 on Medium, 39 on High and 40 on Ultra (the grading LUT and the trees' pictures among them), one under each limit at the interior close-up, whose baseline has the fewest. Low draws no baked maps, no post and no grass, and projects its SH on the CPU, so none of them adds to it.
- **Triangles** hold the look's factors (Low 1.15×, Medium 1.6×, High and Ultra 1.9×) without the grass and the trees, which have their own allowances per preset: a middle slot's whole instanced draw counts wherever any of it is in view, so the checks take the grass's and the trees' triangles out of the frame's and hold each to its worst reference view, rounded up to 10 000. The factors are tightest at the village on Low (44 782 triangles) and Medium (64 403) and at the station on High and Ultra (69 896 and 69 898, whose frame is High's but for the grass and its post), rounded up to 0.1 from Medium up. At `facing` the village alone, with more houses in view than the `station` view's, was over the factors from Medium up before the platform across the loop came (#168), so that view has an allowance of its own (`FACING_TRIANGLES`: 2 000 on Medium, 9 500 on High and Ultra). A frame with another train before the window (#177) may draw some more for those few seconds (`MEETING_TRIANGLES`: 1 700 on Low, 1 800 on Medium, 2 000 on High and Ultra), and one in the rain (#190) two draws and some more again (`RAIN_TRIANGLES`: 4 000 on Low, 7 000 on Medium, 8 000 on High, 9 000 on Ultra), the views' own limits staying as they are. A house within 46 m of the line takes 330 triangles on average and 533 at most, from Medium up, and one past 82 m about 60. The grass (`GRASS_TRIANGLES` in `e2e/budgets.ts`), worst at the paddies: Medium 190 000, High 270 000, Ultra 1.32 M, at most three slots of its clump cap (39 445 clumps a slot). The trees (`TREE_TRIANGLES`), the ridges' crowns and the hedges' leaves (#222) among them, worst at the village on Low and from Medium up at the tunnel portal, where the mountain's woods stand and every shadow cascade redraws them: Low 10 000, Medium, High and Ultra 20 000. High draws at most 1.5 M at the paddies, frame, grass and trees together.
- **What the place cost** (section 9): `PLACE_FRAME` in `e2e/budgets.ts` holds every preset's counts at every view before and after it. It adds no program, texture or render target. Its worst added draws are at the portal, the woods on its hill (#149) among them (3 calls on Low, 1 on Medium, 4 on High and Ultra); from Medium up no other view draws more calls than before. The hamlet's walls and hedges and the mountain's woods are the triangles it adds, and its yards and gardens grow no grass, so from Medium up the village and station draw fewer triangles in all.
- **Counts gate, timing trends.** Draw calls, triangles, programs, textures and render targets per preset are deterministic, committed in `e2e/budgets.ts` and checked in CI. Timing on shared runners is noisy, so it is a non-gating trend job, and real-GPU budgets are measured by the maintainer (#71).
- **No allocation per frame** on any preset. A preset switch reallocates targets and compiles programs outside the frame callback.

### Coordinates and the moving window

- The camera sits at the origin inside the carriage and looks along the train's side. Only the world moves.
- The carriage fills the picture at any shape of window (#278). A wide one, from about 3.2:1, has more of the wall, the bench, the racks, the straps and the advertisements at each side; an ordinary one draws none of it. The view opens to 4.2:1 (`VIEW_WIDEST`), a little more than a browser's window on a 32:9 monitor. A still wider strip shows no more to the sides, and less above and below.
- **The advertisements** (#285, `render/posters/`) are 22 sheets of one summer of the line's own country, drawn and set in Japanese by code at the start, on Canvas2D: a fireworks night, the railway's day ticket and its notices, an inn, a weekly, a barley tea, a clinic. Everything on them is made up, no person is drawn, and none gives a telephone number or a web address. An ordinary window shows the lower half of the row over it, so what a sheet is and who sells it stands there, whole; the rack and the strap rail lie one behind the other as the eye sees them, and the poles in the row's gaps, so that nothing crosses the type. The line's seed hangs them (`hang.ts`): every place has a sheet of its own, out to the widest window, and beside each other hang no two of a kind or of a tone. They share one texture, sized by the preset (`posters` in the table of presets). It holds small wordless sheets from the first frame; once the three faces have come they are printed in idle moments, a sheet or a few at a time, each sent as it is done into a second texture that takes the first one's place when it is full, so that no step is long. Where a face fails, or is not there two seconds after the first picture, they are printed at full size without words, and with them when it comes; a failed one is asked for again as the station names' is.
- The train travels towards frame left (`TRAVEL_SCREEN_X` in config.ts). The streamed world is laid out with the line running towards +x, as the generator describes it, and drawn as its mirror image (the world group's `scale.x = -1`; three.js turns the faces' winding for a negative determinant). Text is counter-mirrored where it is painted: the faces of the name boards, the vending machines and the notices run their `u` along −x, and the name board puts the next station on its left, towards the direction of travel. Whatever moves with the direction of travel (the carriage's pitch, the straps' swing along the line, the clouds' sway) takes its sign from the same constant; the sun keeps its place on screen.
- The train's distance along the line is a float64 `number` on the CPU. Chunk positions are computed on the CPU as `chunk start - train distance` before reaching the GPU, so float32 never sees large values.
- The line's heading stays fixed in camera space: the carriage always points the same way and the world is laid out along a path whose curves show only as the near ground curving away. (Elsewhere's slow heading drift turned its "fixed" backdrop and was removed; don't repeat it.)

### Chunks

- The line is split into chunks of fixed length. A chunk's content (biome, objects, whether a station or tunnel starts) comes from `hash(seed, chunk index)`, so the same seed gives the same line wherever you join it.
- A chunk is a pure description (data) produced by a generator with no Three.js dependency, then turned into meshes by a builder. The generator is unit-tested for determinism and for rules (no pole inside a station, no crossing inside a tunnel).
- Chunks are built ahead of the visible window and disposed behind it. Building is spread across frames so no single frame stalls.
- Repeated objects (poles, trees, rice plants, fence posts) use `InstancedMesh`, one per kind per chunk pool, with instances recycled rather than reallocated. A slot's trees are one draw, and from Medium up a second for the near ones' crowns.
- Biomes (paddies, village, forest, river valley, coast, mountain) blend over a transition length; they never switch at a chunk edge.

### Depth bands and speed

- Bands are placed at distances chosen so parallax reads clearly: near (5–15 m), middle (20–150 m), far (300 m–3 km), sky.
- Far mountain ridges are a few layered silhouette strips generated from 1D noise, not terrain, at aerial-perspective steps. Their slopes are only painted on, from the same noise and a baked tile, and the two nearer ones' woods are rows of cards over a slope laid with the same painted treetops (on Low one row, at the crest).
- Cruise speed is a setting (default around 60 km/h, the speed of a rural local), with exponential easing toward the target.

### Stations, crossings, tunnels

- A station is a multi-chunk feature placed by the generator. The ride planner knows the stop position the moment the station chunk is generated, so braking follows the remaining distance and the train stops with the window at the platform's middle, never past its end.
- Station names are generated from a small set of kanji parts (place elements like 浜, 谷, 原, 川, 坂, 野 combined with prefixes), with a hiragana reading and romaji below, the way real boards show them. The font is a subset of an open-licence Japanese font (for example Noto Sans JP, OFL) built at build time from exactly the characters the generator can produce, so the download stays small. Where it does not load it is asked for again, after 5 s and then more and more seldom, and the boards paint their names when it comes (#278). Any three stations in a row have different names, for a board shows its neighbours' beside its own (#279).
- A station's platform, roof and furniture are one mesh over one painted trim atlas, with their outlines and the name boards beside it, so a fitting costs triangles and no draw. The atlas holds a few differently worn panels of deck, face and roof (the wear layer, `render/wear.ts`), and each place along the line draws one of them by its world position. From the seat the bench's back hides the platform's edge, with its white line and tactile paving, even at the stop; the tactile guide path across the platform to the exit is what shows of the paving.
- **What stands on a platform is drawn** (#292, `render/fronts/`): three makes of vending machine with their rows of bottles, cans, cartons and glass over tags and buttons, their coin slot, card pad and flap; two boards of notices (the trains' times, a walk, a lost cat; a festival, a field of sunflowers, the line's map and fares); the bin; a clock's dial; the plants, a clump a kind (geraniums, marigolds and petunias in the planters, a hedge, hydrangeas and a flower border, each a mound down to the soil, and sunflowers with their leaves and buds); and the cats asleep on the benches, a picture a coat. Each has a painter in millimetres on Canvas2D, with the advertisements' pen and their faces, whose subsets hold every character it sets. They lie under the painted bands in the station's atlas, which is 512 × 2304 texels for them (6.3 MB on the GPU with its smaller levels, 1.4 before), so none costs a draw, a program or a texture. The bake lays a flat colour for each; once the first picture stands they are drawn in idle moments, one at a time, into that texture (`Fronts.ts`), without words while the faces are late. Only the bands have a relief: the maps are of them alone, and what is drawn takes one plain spot of theirs. A machine's window stands back in its front, and a plant or a cat is cut along the outline of the very shapes its painter fills (`outline.ts`), as nothing in this mesh is see-through; round it in its cell lie some texels of its own ink, and at the hedge's ends of its own next copy, for the smaller levels. A village's row of machines is the same drawings by turns, over the same atlas, a slot's in one mesh.
- **No two stations in a row are alike** (#195). `world/stationLooks.ts` deals every stop a make from the seed and its place in the line, none the same as the last two on its own side, and then its fittings: the frame's paint, the paving, the roofing, what stands at the back (rails, pickets, a hedge, bricks with flowers), the bench, the machine, the planter, a cat asleep. Beside the train a platform is one of six: under a long roof, bare under the sky with a lamp post, with a small wooden shelter, before a wooden station house with a passage through it, an old one of gravel and brick among flower beds, or one with a retired goods wagon for a waiting room. Across a loop it is one of three: the hut, a concrete waiting room, or a flower garden. Only the first is `roofed` over the seat's window (the look says so, for the rain and its sound). The name board stands in the same place at all of them with nothing before it. Behind some lies a yard (`world/forecourt.ts`), on the railway's ground between the bank and the lane: a bicycle shed, a post box, a parked kei car, a palm or a few trees. All of it is written into the station's one mesh over its one atlas (`render/stationMakes.ts`), in whose bands a last free corner took a brick and a table of flat paints, so a make costs triangles and no draw, program or texture.
- **Doors on the left** (#168). `StationFeature.doors` says which side a stopped train's doors open on: the left at two stations in every five, never the same at more than three in a row, from a random stream of its own, so nothing else on the line moves. On the right, the platform in the window is the train's own. On the left, that one is behind the rider and isn't made; the line has a passing loop there (`loop`, `world/loop.ts`), a second track 4 m out on the window side from 30 m before the platform to 30 m after, within the spacing the features keep, and the window looks across it at a barer platform: name boards, a waiting hut, a vending machine, lamp posts, and the sky over it. By dusk and night its lamps come on as the other platforms' do, and the hut's tube lights the boards behind its seat (`render/lamps.ts`). The hut's roof has one of three colours, its front is open or half boarded, and it stands on either side of the board, by the station's hash. The guard names that side, and the doors, the melody and the insects are heard from it, behind the seat (`src/audio/`). The board, 4 m further off, still reads at the stop on Low at 720p. The bench hides all of the loop: its rails, its turnouts and the bank lie under the line from the eye over the backrest, and an overhead wire would hang above the window. None of them is drawn; a test holds that none could be seen, and the loop's track and gauge are kept free for the train met there. They are felt and heard, though (#180): see §6, Sound.
- **Another train** (#177). At three in four of the stations with a loop, by the station's hash and never the last one before distance 0, where a ride opens, or the next, two cars of a railway of our own are met, running the other way (`world/meetings.ts`). One runs through at 47 to 58 km/h while we stand; one comes in and stands beside us, and we leave first; one waits as we come in, and pulls away. Where it is, is a function of the seed, the station and how long we have stood (`Ride.stood`), so it pauses and steps with the ride. The name board stays open for five seconds or more of every stop. Under reduced motion the one that runs through comes in and stops instead. Where the ride has gone by without its stop (only the tests and tools do that) none is met but the one that waits, so none is ever held in the middle of its run. It is drawn over the station's atlas with the station's program (`render/otherTrain.ts`), its two sides with real openings, so that the platform shows through both, and only the bays before our window. By night its windows light its own side, the platform beyond it and, faintly, our seats; when the sun is on its far side it keeps that off them. Both sweep over the bench with its ends as it runs. One thing is a painter's choice and not the sun's: by day the sun is behind us and our own train's shadow would lie on all of its side, so it is taken off, sinking away and rising again while the other train is out of sight.
- **Each hamlet has a character** (#252, `world/hamletCharacter.ts`): farming, of farmhouses and storehouses behind clipped hedges; newer, of homes of the last fifty years close together behind block walls; fading, with lots gone empty, hedges grown out and few windows lit; or mixed. Segment 0's, the reference views', is mixed, and no two in a row are alike. The seed and the segment say which, and `HAMLET_CHARACTERS` how far each leans: only shares differ, the houses and what stands about them are the same.
- **Houses** (#68) are drawn from a description: `world/houseLooks.ts` gives each lot's house a form (eleven, within the boxes of the three types), finishes for its walls, foot and roof that go together by age, and fittings, from a random stream of its own, so a look moves nothing else. `render/houseMesh.ts` writes them, no two alike, into one mesh a chunk over the village atlas (`render/houseAtlas.ts`): the body, which alone casts shadows and carries Low's hull; the windows and eave ends; from Medium up the relief (hoods, shutter boxes, a veranda); and the thin fittings (gutters, pipes, air conditioners, washing), a second draw with no ink (each drawn as a single instance, for the instanced programs), as a pipe two pixels wide would be nothing but its line. Only what the train can see is built, and less of it further out. A window is part mirror (`materials.ts`, `windowPane`) under a painted sky. A few are lit, by the atlas's alpha times `WINDOW_GLOW`: a map's own light, for any material that asks, with no program of its own.
- **Each coast has something of its own** (#198, `world/coastFeatures.ts`): a windbreak of black pines leaning from the wind, the sea between their trunks; a small harbour with a mole, two or three boats, a net shed and nets drying; a breakwater among tetrapods, with a small light at its head; an islet with a few pines and a red gate; or the plain beach. The kinds come from a deck shuffled every few segments, and each is laid out as one picture about its middle, clear of the crossings: its big shape to one side, what is small or tall to the other, and open sea between. All but the trees are flat colours of the village atlas in the hamlet boundaries' mesh (`render/coastShapes.ts`), which no coast had a use for, so a feature is one draw and no program; a pine is one more style of the painted trees, in four shapes, no two neighbours alike, each with an outline of its own for Low's card. The harbours' lights and a net shed's lamp are the lamps' (`render/lamps.ts`), and by night fishing boats' lights stand along the horizon (`render/fishingLights.ts`).
- **The shore is alive** (#220): its waterline wanders in and out of the coast's own line, the water pales over the sand, waves come in one after another, break in a white edge with torn foam behind it, and run up the beach as a film that leaves the sand dark and shining (`render/watersideMaterial.ts`; the numbers are `SHORE` in `config.ts`). It is all in the one waterside program, from the ride's time and the place alone. A harbour and what lies behind a breakwater stay calm. On the open sand lie skiffs drawn up, a bleached trunk, a row of old piles running into the surf or a heap of floats, with beach grass under the wall (`world/beachThings.ts`), in less than half of its stretches: the rest is bare. Where a coast ends and the shore turns away, the sea wall sinks into the bank and the land's grass comes down over the sand in tufts (#234).
- **Each river is its own** (#197, `world/river.ts`, `world/riverside.ts`): pale bars of gravel that swell and thin along the water and show through its shallows, boulders on them, reeds at the edge, and by the seed a mix of willows or bamboo on the bank, dykes with a path on top, a low weir with white water below it, or a road's bridge farther off. The valley's meadow is rough, with belts of silver grass and weeds along the line. The stones, the weir's ends and the bridge are parts in the hamlet boundaries' mesh, the plants cards among the painted trees, and the gravel, the foam and the path the waterside's own shader, so a river costs triangles and no program. Low draws the greater plants of each clump, and a plainer meadow and river bed. A weir is not heard.
- **Woods that close like a wall** (#197, `world/woods.ts`). Every other stretch of wood, of a few hundred metres, is the bright mixed one, and the longer. Between them, over a third of the way, stand sugi plantations and bamboo groves: a rank or two of bare trunks by the line, ferns at their feet, and behind them, *in place of* every tree farther in, a wall: cards with trunk behind trunk in the dark painted on them (`render/vegetation/standPictures.ts`). The wall is low enough to leave sky or lit crowns over it, for that sky is the best of a dusk. A plantation seen whole across the fields has an edge instead of bare trunks (#221): two ranks of cedars with their boughs to the ground, the taller behind, their tops over the wall's. Clearings open in the woods on paddies and a farm. The trunks pass at up to 0.9 m a frame, so they stand some six metres apart and unevenly, in the shade but for streaks of light along their bark.
- **Yards and hedges** (#222, `world/yards.ts`). A hedge's leaves are painted cards over a dark body: clipped level on some lots, let go in humps on others, light green or a dark evergreen's. A lot may have a kitchen garden, its rows on the garden's own, low crops before tall, all of midsummer in the west of Japan: sweetcorn, cucumbers on canes, tomatoes, aubergines, taro, sunflowers. About a house stand a few of a kei truck or van, a storage shed, a bicycle, a water butt, empty drying poles where no washing hangs, a trained pine, clipped shrubs, morning glory by the door. All go by the lot's hash, some lots stay bare, and everything keeps off the house, its washing and porch, the way in, the walls, the trees and each other (`world/yards.test.ts`). The plants are the trees' cards in pictures of their own (`render/vegetation/yardPictures.ts`) and the things go into the houses' mesh: no program, texture or draw more.
- **Cuttings** (#197, `world/cutting.ts`), a few in an hour's ride: the line runs along the foot of a wooded hillside, a wall of field stones or bare earth close by the window under a slope of ferns and moss. At its ends it runs out into the verge over some metres (#273): patch by patch it is the same grass in the same shadows, and it stops in ragged tongues. Drawn by the program of the tunnels' hills, and wet in the rain.
- **The line rises and falls** (#256, `world/rise.ts`): its bank lies 1.2 m above the land at everything built to that height, the stations with their loops, the crossings, the bridges, the tunnels and the cuttings, and climbs up to 3 m more between them, most over the paddies and by the sea, least in the woods. From up there the flooded paddies lie open under the sky, the sea fills more of the window, and a hamlet shows its lanes and its farther roofs. It is a function of the seed and the place, climbs over 220 m, never steeper than 3 in a hundred, and bends without a jolt. Only the bank, the poles, which stand taller with it, and the eye go by it; the land keeps its datum. The shadow maps hold what is seen from either height, and go down with the land.
- **Mountains** (#272, `world/mountains.ts`): along stretches of some six kilometres, four in five of the line's 13 km cells having one, the two farthest ridges rise into a range; for the rest of the way the plain stays open. The farthest is a cone with a shoulder, a long broken crest or twin peaks, always with one leading peak and lower ones and saddles beside it; the ridge before it stands as foothills across its flanks, leaning to a side of its own, so that blue layers lie over each other and the peak looks out over them. A range has its middle where the land before it is open and the woods behind the fields are low, for behind a forest nobody would see it (a cell with no open land has none), and clear of the coasts, to which it comes down in headlands with the rest. Its tip stays under the middle of the night's moon. The wooded ridges are as they are anywhere. It is only the ridges' own height, so it costs no draw, only the finer steps of the two silhouettes.
- **Birds** (#198, `world/birds.ts`): egrets in the flooded paddies, crows on the wires, a black kite circling, swallows low over water, and at dusk crows going home. A cell of the line has one group at most, about one every two or three minutes at the cruise speed. Where each bird is, is a function of the seed, its place and the ride's time, and whatever flies keeps to a closed way about one place, so that it is there whenever the train comes by. In the rain nothing flies and fewer stand about, the crows hunched; a group comes or goes with the hour and the weather only out of sight. Under reduced motion nothing beats a wing. All in view are one small mesh written anew each frame in the pole fittings' material (`render/birds.ts`): one draw while there are any, and none otherwise.
- **Fireworks** (#254, `world/fireworks.ts`): on a clear night a town far off keeps its summer festival, over the sea or behind a village: about one show every ten to twenty kilometres of the line, 1.3 to 2 km out, met again wherever the same night comes round. Peonies, chrysanthemums, willows and rings go up one or two at a time, with a quick round now and then and a dark pause after it. Which shell opens when is a function of the seed, the show and the ride's time alone. The stars are instances of the lamps' glow (`render/fireworks.ts`), so a show is one draw while it is in view and none otherwise, with no program more; over the sea their light lies on the water. Each is heard as a dull thump as many seconds after its light as the air is wide (`audio/fireworks.ts`), and not in a tunnel. Under reduced motion one goes up now and then, and nothing flashes. There are none in the rain, or before the stars are out.
- A crossing's lights alternate while the train is within a set distance, and its barrier is down while the train passes. At about half of them a kei truck, van or small car waits behind the far barrier (#195, `world/vehicles.ts`, `render/vehicleMesh.ts`), its glass dark and nobody in it; by dusk and night its headlamps are on, their pool on the road among the lamps' light (`render/lamps.ts`). It is part of the signal's mesh, so it costs no draw.
- In a tunnel, the outside darkens toward the tunnel wall colour with passing lamps, and the glass shows a low-opacity reflection of the carriage interior (a second render of the interior from a mirrored camera into a small target, or a baked interior image; pick the cheaper after measuring). A lamp's light lies on the lining as one soft pool, uneven with the concrete's stains and grain, added over the wall (`render/tunnelLayers.ts`).
- **A tunnel's hill is wooded** (#149, `world/hillWoods.ts`): painted trees, most of them sugi, with undergrowth at their feet and a joined band of scrub where the hill meets the field, on a slope laid with the ridges' painted treetops, darker on the side away from the sun. By the portal they thin out to a grassy bank with a few young trees, held back by a wing wall beside the portal's face (#194): courses of stone under a coping, streaked and mossy, which the hill's shader draws on both, so the portal has no material of its own. A crown is a flat card and the slope is steep, so on a hill it is drawn as if nearer the eye by about its own width, clear of the slope, though never before the portal's face. Only the trees the train can see are made. They are in the draw of the chunk's other trees. Low draws three tenths of the near ones and a fifth of those farther up, left out evenly over the hill, and the painted treetops stand for the rest. Low's tree cards are also cut to their trees' outlines, everywhere: on a software renderer a card's empty corners cost nearly as much as its leaves.

### Time and frames

- All motion is driven by delta time with a 0.1 s cap. The clock stops when the tab is hidden and resumes without a jump, unless the ride is heard (below).
- **A lost graphics context comes back whole** (#153). When the browser takes the context away and gives it back, `Engine.restoreContext` puts the page as it was at its start before the next frame, riding, paused or hidden. three.js sends its textures and buffers again; what is drawn on the GPU once (the sky's table, the trees' pictures, the captured sky with its ambient light, the interior in the glass) implements `DrawnOnce` (`render/drawnOnce.ts`) and is handed to the engine in `main.ts`. `drawnOnce.test.ts` fails for a new render target that does neither this nor is drawn every frame, and `e2e/restore.spec.ts` holds the picture, pixel for pixel.
- **The frame cap** (`render/frameClock.ts`): about 60 pictures a second, and every one held as long as the next. On a display whose refresh is a multiple of 60 Hz it is a grid of 60 a second, so a 120 Hz display draws every other refresh. That grid holds pictures unevenly on others, and a view sliding sideways stutters. There (#276) each picture is held for the fewest whole refreshes that keep to 75 a second: 75 at 75 Hz, 72 at 144, 55 at 165, 50 at 100, 45 at 90. An even 45 slides more smoothly than a 60 whose pictures stand for one refresh and two in turn, and costs the GPU less.
  - The refresh is measured only while the page has nothing to do: over ten empty callbacks (a sixth of a second at 60 Hz) before the first picture, or, where those disagree because the page is still busy starting, the first ten in a row that agree, for 0.4 s at most; and, where it is in doubt, as the loop starts again after a hide or a pause, or at a preset switch, a stall already. Callbacks that follow work are never read for it: Safari stamps them when they start and not at the refresh, so they tell of the work.
  - The grid of 60 is the answer to every doubt: while the refresh is unknown, and at once, until the next measurement, when the page is hidden, when the screen's size or the pixel ratio changes, when more callbacks come than the refresh has room for, or when pictures keep missing their slots (a slower display, or a load too heavy). It errs on that side: from 90 Hz up, where a browser stamps its callbacks at their start, a quarter of them starting 2 ms late can be enough to lose the hold, and the ride goes on unevenly on the grid.
  - The price of an even 42 to 50 at 85 to 100 Hz: where every second to fourth picture takes longer than a refresh or two, that load shows fewer pictures than the grid would, and no evener (90 Hz, every fourth 22 ms: 40 a second for 54).
- The ride simulation (speed, distance, state transitions, time of day) is a pure update separate from rendering, so it is testable by feeding dt values.

### Sound

- **Made in code, off by default** (#161). No recording and no sample: `src/audio/` makes the train's sound from its motion alone. Its few numbers were chosen after measuring real trains on jointed track; nothing of those recordings is kept.
- **Nothing is loaded or run until the rider turns it on.** Only the setting (`SoundSetting.ts`) is in the page's first load; the rest is a lazy chunk and an audio worklet. A browser lets a page sound from a gesture alone, so a sound left on last time is fetched once the ride is drawn, and waits for the first one, whatever it is for. Where there is no audio, the ride goes on without it.
- **The knock is the bump's.** Each frame tells the audio thread where the train will be (`motion.ts`), and there every wheel finds its own crossing of a joint (`joints.ts`), from the same rails and axles the carriage bumps to (`sim/sway.ts`). A frame that comes late moves no knock. After a stall the joints passed are dropped, never played in a burst. The turnouts at the ends of a passing loop (#180) go the same way: `strikesOf` (`world/loop.ts`) lists the blades and the frog of each, the frog where the loop's rail crosses ours, 10 m in, and the sway and the sound both read that list. The train keeps to the straight way, so it only brushes the blades and knocks over the frog, a little harder to the ear than a joint and softer to the eye, with a nudge of a few millimetres to the side. While the ride is paused the sound fades, and the audio sleeps.
- **Heard out of sight** (#207). With the sound on, the ride goes on in a hidden tab, behind another window or on another desktop: it is something to have on while working. Browsers slow or stop a hidden page's own clocks, so the audio thread counts the time, and each step it has played (`SOUND_UNSEEN_STEP_S`) takes the ride, the day and the weather on by as much (`Engine.rideUnseen`). Nothing is drawn until the page is seen again. With the sound off the ride rests while hidden.
- **The sound looks after itself** (#246). Another output device, a call or a closed lid may put a page's audio to sleep, or leave it running dead. Once a second it is woken if it sleeps, and made anew in a new context if its clock stands or nothing goes out for three looks in a row (`SOUND_WATCH`); the console says so. The sound button brings back a sound that fell silent by itself rather than turn it off.
- **What is heard**, from the seat, windows shut: the wheels of both cars, the four at the coupling loudest; the rolling, whose bands drift with the track; the motors as the train pulls away and brakes, tones that climb and fall with the speed and hand over to one another, as measured in three real trains but with numbers of our own (`inverter.ts`); the brakes' rub and sigh; now and then a low thump, a rattle or a creak of the body, placed by the seed. A joint has its own strength for every wheel, and no two blows are alike, so nothing repeats but the joints.
- **The guard's voice** (#163) is made in code as well, `src/audio/voice/`: no text-to-speech, no recording. A small formant voice speaks the station's own reading (`stationNames.ts`) with a word's accent and a guard's drawn-out tune, through a cheap loudspeaker that lets it be only half understood. Its amplifier evens his words out, so that the half swallowed one and his opening still come over the train; and he says that the doors shut as a live guard does, in one line that sinks to a short ください (#178). It is a sound of the carriage, as the joints are, not a person in the scene, so "no characters, dialogue" stands. He names the next station and the side of its doors before the brakes, and says that the doors shut before the train starts; before some stations there is a burst of the crew's radio. The lines are made in a worker while the train is on its way, one station ahead; when each is due is worked out from the ride (`timetable.ts`). One whose moment was missed (a pause, a hidden tab, a jump, a sound just turned on) is not said late. Only the station's name waits, for a radio that is speaking as it falls due, as when the rider speeds up on the way, and it is left out if it would no longer be over before the train stands (#277). The rest of the sound goes down a little under it.
- **A stop is a small scene** (#164), `src/audio/stop/`: the doors open, a melody over the platform's loudspeaker at some two stations in three (none where another train runs through, see below), the guard, his whistle, the door chime, the doors shut; where the ride opens they stand open and only shut. The melodies are our own, made from the station's hash, so each station keeps its own. Outside sing the insects of the hour in force: cicadas by day, higurashi at the golden hour, crickets at dusk and by night; shut doors dull them. When each is due counts from the moment the train stands and the moment it starts (`scene.ts`), so none falls on another, a sound turned on in the middle joins the stop where it is, and no door sounds while the train moves. A stop's sounds are made in a worker, with their places round the seat in them, once the train has left the last station, and again if the hour changes on the way.
- **What passes outside is the world's** (#162), `src/audio/outside/`: nothing sounds that does not stand there. A worker looks over the line some 900 m ahead (`survey.ts`, the same crossings, tunnels, bridges, platforms, land and shore the window shows) and the audio thread is told of it (`Lookout.ts`), which then hears it from the train's own place on the line (`OutsideSynth.ts`), beside the train's sound and behind the same shut windows: the train stays plainly the nearest thing.
  - A crossing's bell strikes as its lamps change, in the ride's time. What is heard now left the horn the air's way ago, so the fall in pitch as it passes, and the strokes' own pace, need no effect of their own. Behind shut windows it falls off faster than in the open: at 60 km/h it is over the train's own sound for some four seconds.
  - A tunnel gives back the train's own sound off its lining, and the roar that is lost in the open: some 4 to 8 dB, the mild side of what recordings from inside have. It closes over from the side the train goes to, with the push of air at its mouth, and shuts out everything else. A bridge hums only while a bogie is on it. A platform gives back a little of the wheels' rush; across a passing loop (#168) it does so more softly, its echo later by the way over the loop's track and back, and a little of our own platform's is heard from behind the rider.
  - Along the line sing the insects of the hour, by the same makers as a station's, and by night the frogs of the paddies; the sea breaks where its shore is near. Each singer has its place, and all are lost under a fast train. Their songs are made in the worker, each when its hour first comes; an hour that comes, or goes, is mixed in.
  - Where the train stands, a station's own sounds (`stop/`) take over: the singers of the line make way as those come up and come back as they fall, the sum of their powers staying the same. The station's insects sit in its yard for both, on the side its doors open on, so they are there as the train comes in. In a station's night the frogs of any paddies within 400 m are heard from far off, from where they lie (`distant.ts`).
  - The other train at a passing loop (#184, `outside/otherTrain.ts`) is heard where it is seen. The audio thread is told of the meeting and of how long we have stood, and works out the train's place and speed from the picture's own timetable (`world/meetings.ts`) at every block, so the two cannot part, and a pause holds both. Its four bogies rush, its eight wheels knock at the joints of its track, its motors sing higher as it comes than as it goes, and its front pushes a soft swell of air against our side; standing it hums, and its brakes sigh as it stops and before it leaves. Our doors stand open on the far side, so all of it comes through the glass. Running through it swells over some three seconds and stays under the roar of a tunnel. No station plays its melody over a train that runs through: that is settled as we come to stand, by the meeting that takes place, so with less motion, where the train stops instead, the melody stays.
  - Rain (#191, `outside/rain.ts`) is heard from under it, following the same `rain` and `wet` the picture does (`sim/Weather.ts`): a dull patter on the steel roof, single clearer ticks on the window, more of them and harder the faster the train goes, and a faint hiss of the land. Every drop falls by chance, so there is no loop in it, no beat and no note, and in the clear it is nothing at all. The heaviest is some 9 dB under the train at 60 km/h and the main thing where it stands. In a tunnel it is gone, from the side the train goes to first, and it is back at the other mouth. At a stop under a roof (a platform before the window has one or not by its look, #195) that patters and its eaves drip on the side the doors open on, dull through the shut doors and clear through the open ones, and they drip on while all is wet. As the sky closes over, the insects fall silent, along the line and at the stations; the frogs are louder in the rain, and a few call by day. The rail's knocks and the body's creaks are some 2 dB softer in the wet. The guard stays some 9 dB over the heaviest of it, by measurement, with the doors open.
- **Left and right follow the view**: `place.ts` turns a place along the line and out from the window into balance, delay, dullness and level, from `TRAVEL_SCREEN_X`. It is kept narrow enough that a phone's one speaker loses nothing.
- The voicing is in one table, `tone.ts`, and that of the world outside in `outside/tone.ts`. Its levels are those at 48 kHz, and at any other rate a sound device runs at, from a headset's 16 kHz in a call to 192, all of it is as loud, within 1 dB (#277): white noise spreads its power up to half the rate, so what is filtered in Hz is set right for it (`noiseGain` in `dsp.ts`, `rates.test.ts`). A limiter keeps every sample under −1 dB.

### Performance

- A GPU timer overlay (`EXT_disjoint_timer_query_webgl2`, with a CPU-side estimate where the extension is missing) exists from the first phase, behind a URL flag.
- **The measuring run** (`?measure`, #123; `src/measure/`) times every preset by itself in about three minutes and ends with one Markdown table to copy. It is a lazy chunk, stores nothing and sends nothing. The reference views and High's and Ultra's passes (GTAO, bloom, shafts and shadows, each with and without in turn), and High with fewer and fewer levels of bloom, are timed with the 60 fps cap off, one frame at a time and each as soon as the last is done: a laptop GPU slows its clock when the cap leaves it idle, and the budgets ask what a frame costs at the working clock. Frames never overlap, as a tiled GPU would count each in the other. Even so the timer can read too high: Chrome's Metal backend (ANGLE) adds up the times of the command buffers it cuts a frame into (at 16 render passes, or 400 MiB of resources), and where those overlap the time counts twice. On the M4 High's standing frames read 18 to 22 ms where the run's own count of frames leaves 15 at most. So each held frame is timed by the clock too, from its start until its result is in, which the GPU's own time never exceeds; the table says where the timer reads higher, and there judges High by the clock. A ride per preset, and the ride on which auto chooses, keep the cap on, so they show the pace a rider gets; the table names the display's refresh and how long each picture was held. Frames in which programs compile, disjoint queries and steps during which the tab was hidden are left out. Without timer queries the table says at its top that it holds a CPU estimate only.
- **Quality preset selection.** `?quality=low|medium|high|ultra|auto` picks the preset at load; `auto` is the default. A UI control and the Q key cycle the presets, and the choice persists in `localStorage`. Auto-selection measures GPU frame time (timer queries, or `requestAnimationFrame` timing where they are missing) and steps the preset down on a sustained overload, and up at most once per session, with hysteresis so it never flips back and forth (#49). Without timer queries (or where their results starve) auto reads the frame interval, judged by the rate achieved: the mean interval of the last 2 s against the slot the display allows (the cap's 16.7 ms, or its refresh period where longer, estimated from every rAF callback, or the refreshes a picture is held for). Each run (a loop start, a switch or a change of source) starts a new estimate and keeps its lowest. It only steps down on that. The refresh is ambiguous where the estimate is 25 ms or more, or where no callback interval (or difference) under 25 ms has shown it for 1 s: a browser's power-saving throttle, from the start or from midway, or a steady overload landing every other refresh. There auto probes at most once every few seconds, never while frozen: it leaves one callback undrawn and times the gap to the next. A gap under 25 ms is the real refresh period, and auto judges by it. A longer one confirms a throttle, which never steps a preset down, and the probes back off. A gap of 100 ms or more is neither, but the GPU still busy with earlier frames, and auto asks again. Frames that all take 100 ms or more are an overload whatever the refresh, as no browser holds a page in view to so slow a cadence. When the refresh shows again after a throttle, auto's window starts over. A step-down timer already running keeps running while the refresh is ambiguous. The choice stays `auto` in `localStorage`. Only a step decided on GPU timer samples outlives the visit: auto keeps `{preset, ceiling, ceilingAt, at}`, where `ceiling` is the preset it last stepped down from and `ceilingAt` when. The next visit's `auto` starts on `preset` and never steps up to `ceiling` or above. The record is ignored after 7 days, and so is a ceiling 7 days after its own step down (a step up keeps its date). An older or invalid record counts as none. A step decided on frame intervals holds for its visit only. A manual choice turns auto off and clears the record, and choosing Auto again starts afresh from Medium. The e2e build defaults to Low unless the URL says otherwise.
- The global DPR cap of 2 stays as the maximum, kept as a setting; each preset caps lower (the table above).
- Reuse geometry, materials and textures; dispose what leaves. No allocation inside the render loop.
- The aim is 60 fps on a recent MacBook at High without the fan spinning up, and Ultra's budget on a high-end desktop GPU; trust measurement over the aim. Real-GPU readings are taken on the maintainer's Mac with the measuring run, by the procedure of GitHub issue #71.

## 7. Screen and input

- **UI:** Pause / Resume, Fullscreen, Speed, Sound (its button turns it on or off; the settings menu has off and three volumes in one row), Quality (auto, Low, Medium, High, Ultra), Time (auto or locked to one time of day), Weather (auto, clear or rain), and a link to here. Shown on mouse move, touch or key press; hidden after 2.5 s without input. The first showing lasts some 6 s from the first picture, with a word above the sound button ("Ride with sound") for a rider who has never chosen; it is not said again.
- **First paint:** `index.html` itself shows the sky of the hour the ride opens in and the name, before any of the ride's code has come, and gives way softly to the first picture (at once under reduced motion). Its colours come from the palette at build time (`scripts/first-paint.ts`).
- **Without a picture** the same sky says so in a few plain words, with a button to try again: where the browser has no WebGL2, where the start fails (the code not fetched, or an error before the first picture), and where the graphics context is lost and not given back within 4 s. A context that comes back later takes the words away again.
- **Sound that can't be fetched**, as after a deploy under an open page: the button says "Reload for sound", which reloads the same line; the button pressed again tries once more, and then reloads if the page can be had. All of the sound's code is fetched at once and kept for the visit (`src/audio/files.ts`), once the ride is drawn for a rider who had it on last time, so a deploy takes it from nobody who hears it (#265).
- **Credit:** a quiet line in the corner across from the controls, or under them on a narrow screen, links to the hub, zeikar.dev. It stands in `index.html`, so a crawler finds it without the ride's code, and shows and hides with the controls.
- **Analytics:** on the hostname zeikar.dev alone, `index.html` loads Google Analytics, to count visits, but not under `?measure` or `?check`. The ride sends no events of its own, and goes on the same where a blocker stops it.
- **Cursor:** hidden whenever the UI is.
- **Keyboard:** Space pauses, F toggles fullscreen, Up / Down change speed, M turns the sound on and off, Q cycles the quality preset, T cycles the time setting, W the weather.
- **Touch:** a tap on hidden controls shows them and does nothing else; on shown ones it works at once. Buttons are 44 px (the speed buttons narrower under 360 px of width, and the others 38 px across under 280). The bar fits from 240 px on; under 320 the speed stands over its unit. The page fills the screen to its edges, round a notch, and the controls keep clear of it. The settings menu is as high as what is seen of the page (`dvh`) and scrolls. Mobile works correctly; optimisation targets desktop.
- **iPhone:** once the rider turns the sound on, the page tells Safari that it plays media (`navigator.audioSession`), or the silent switch would mute it.
- **Screen readers:** the page has its name, what it is, and the view as an image. While the controls are hidden a "Show the ride controls" button stands in for them, out of a finger's reach.
- **Fullscreen:** hide the button where the Fullscreen API is missing.
- **Wake Lock:** held while riding and visible, re-requested on return, released on pause; failures are logged, not shown.
- **Reduced motion:** under `prefers-reduced-motion: reduce`, start slower, turn off carriage sway, and make near poles less frequent. The user can still raise the speed.
- **Seed:** each load without a seed picks one and writes it into the URL (`?seed=`), so the link replays the same line.
- **A link to here** (#255, `src/share.ts`): the settings menu copies a link that begins the ride where it is now: the seed, the metres along the line (`?at=`, below 0 at the station a ride opens at), the time and weather settings, and with the passing day the hour it has come to (`?hour=`), from which it goes on. What it names wins over the choices of the one who opens it and replaces none of them. It begins as a ride would be there (`Ride`, given a distance and no speed): under way, near a station already braking for it or still drawing away, or standing at it when it was made there, its doors open. Where another train is met there it stands as long as at any stop, for the meeting is timed for that (`openingDwell`). Nothing is kept or sent: the link holds it all. Where the browser refuses the clipboard, the link goes into the address bar.
- **Shared and found:** the tags in `index.html` give a link its title, line and card (`public/share.jpg`, a render of the ride itself), and say to search engines what the page is, in JSON-LD too. Every `?seed=` or `?time=` is the one page (canonical). `public/sitemap.xml` lists it.

## 8. Module layout

```text
index.html               # The page's head, its first paint, and the words where there is no picture
public/                  # Shipped as it is: the share card and the sitemap
scripts/                 # Build time: the first paint's colours, the base-path check, the font subsets; and the survey ride
src/
├── main.ts              # Bootstrap: wires the engine to the UI
├── config.ts            # Speeds, distances, chunk length, timings, DPR cap, the quality preset table
├── palette.ts           # Time-of-day palettes; the one place colours and light, exposure and atmosphere inputs live
├── materials.ts         # Physical parameters per surface; the one place material numbers live
├── referenceViews.ts    # The seven views budgets and screenshots are held at
├── check/               # The check of a fault on the rider's own machine (`?check`); a lazy chunk
├── measure/             # The measuring run (`?measure`): its plan, sampling, panel and table; a lazy chunk
├── sim/
│   ├── Ride.ts          # Distance (float64), speed, ride states (pure update)
│   ├── DayClock.ts      # The passing day: its hours, and the way from each to the next (pure)
│   ├── Weather.ts       # The weather: spells of rain along the line, and the rider's choice coming over (pure)
│   └── random.ts        # Seeded hash and PRNG
├── world/
│   ├── generate.ts      # Chunk descriptions from (seed, index), no Three.js
│   ├── biomes.ts
│   ├── landuse.ts       # Land use before objects: lanes, farm tracks, ditches, parcels (no Three.js)
│   ├── hamlets.ts       # A hamlet's lanes and the lots fronting them, with their yards and gardens (no Three.js)
│   ├── hamletCharacter.ts # What kind of place a hamlet is: farming, newer, fading or mixed (no Three.js)
│   ├── hamletEdges.ts   # The block walls and hedges along those lots (no Three.js; drawn by render/hamletEdges.ts)
│   ├── yards.ts         # What the lots have about their houses: the hedges' leaves, kitchen gardens, the things of a yard (no Three.js)
│   ├── shrine.ts        # A hamlet's shrine grove: its lot, gate, hall and trees (no Three.js)
│   ├── villages.ts      # What stands on the lots by rule: houses, vending machines, garden trees (no Three.js)
│   ├── houseLooks.ts    # Each house's form, finishes and fittings, by seed and lot (no Three.js)
│   ├── poles.ts         # What hangs on each utility pole: insulators and step bolts, transformers, cable boxes (no Three.js)
│   ├── props.ts         # What stands on the grassy plots by roads: farm sheds, marker stones, trees (no Three.js)
│   ├── farmland.ts      # What stands out in the fields: farmsteads with their windbreaks, greenhouses, grassy banks (no Three.js)
│   ├── crops.ts         # What each dry field grows, and the sunflowers standing in theirs (no Three.js)
│   ├── fieldThings.ts   # What a farmer leaves in the fields: scarecrows, water gates, a kei truck on a track (no Three.js)
│   ├── beachThings.ts   # What lies on the open sand: skiffs, driftwood, piles, floats, beach grass (no Three.js)
│   ├── coastFeatures.ts # What each coast has of its own: pines, a harbour, a breakwater, an islet (no Three.js)
│   ├── ridges.ts        # The plain's own far ridges, by noise alone (no Three.js)
│   ├── mountains.ts     # The ranges the two farthest ridges rise into along some stretches (no Three.js)
│   ├── rise.ts          # How far the line climbs above its usual bank, and where it lies low (no Three.js)
│   ├── birds.ts         # The birds along the line: which are where, and the way each goes (no Three.js)
│   ├── fireworks.ts     # The shows of a clear night: where, and which shell opens when (no Three.js)
│   ├── pylons.ts        # Where a power line on lattice towers crosses the fields (no Three.js)
│   ├── stations.ts      # What stands on a platform, beside the train or across a loop: boards, shelter, furniture, fittings, paving (no Three.js)
│   ├── stationLooks.ts  # Each station's make and fittings, by seed and place in the line, never like its neighbours (no Three.js)
│   ├── forecourt.ts     # The yard behind some stations: bicycles, a post box, a parked car, trees (no Three.js)
│   ├── vehicles.ts      # The small cars and trucks that park there and wait at crossings (no Three.js)
│   ├── loop.ts          # The passing loop's track and gauge where the doors open on the left, and what the wheels strike in its turnouts (no Three.js)
│   ├── meetings.ts      # The other train at a passing loop: which stations have one, and where it is when (no Three.js)
│   ├── panels.ts        # Which worn panel lies where along a surface (no Three.js)
│   └── stationNames.ts
├── render/
│   ├── Engine.ts        # Renderer, resize, frame loop, dt, visibility, fps cap
│   ├── surface.ts       # Hybrid surface material: ramp diffuse, GGX, rim, outlines (was toon.ts)
│   ├── toon.ts          # The shared look: palette uniforms, the ramp texture, shared GLSL
│   ├── quality.ts       # Quality presets, the override and auto-selection
│   ├── bake.ts          # Startup texture painting
│   ├── bakeMaps.ts      # Startup normal, ORM and other map baking
│   ├── ChunkBuilder.ts  # Chunk description → meshes and instances
│   ├── parts.ts         # Small solids with only the faces the window shows, for the near band's furniture
│   ├── poles.ts         # The utility poles and their fittings, instanced by kind
│   ├── relief.ts        # The land's relief: the slope tiles and how they lean to the sun
│   ├── roads.ts         # Lanes, farm tracks and ditches, written into the middle band's ground mesh
│   ├── parcels.ts       # Parcels' ground and the paddies' levees, in the same mesh
│   ├── banks.ts         # The grassy banks along the fields' edges, in the same mesh
│   ├── pylonLayer.ts    # The power lines' towers and wires in the far band, as ribbons
│   ├── hamletEdges.ts   # A chunk's block walls, hedges, shrine and props as one mesh
│   ├── props.ts         # The shapes of the farm sheds and marker stones in that mesh
│   ├── coastShapes.ts   # The shapes of the coasts' own features in that mesh
│   ├── birds.ts, birdShapes.ts # The birds in view as one mesh, posed each frame; their shapes
│   ├── fireworks.ts     # The show in view: its stars, their tails and the light on the water, one mesh
│   ├── fishingLights.ts # The fishing boats' lights on the sea's horizon by night
│   ├── villages.ts      # A chunk's houses as one mesh, its vending machines as another, and the shapes others build with
│   ├── houseMesh.ts     # A house written from its description: walls, roof, windows, fittings
│   ├── houseAtlas.ts    # The houses' bands of the kawara atlas: roofs, worn walls, windows
│   ├── yardThings.ts    # The things of a yard, written into the houses' mesh
│   ├── stations.ts      # A chunk's station: its trim mesh, outline and painted name boards
│   ├── stationMesh.ts   # Every part of a platform as quads over the trim atlas
│   ├── hutMesh.ts       # The waiting hut on the platform across a loop
│   ├── stationMakes.ts  # The other makes' parts: station house, wagon, concrete room, backs, benches, yard
│   ├── vehicleMesh.ts   # A small car or truck as quads
│   ├── otherTrain.ts    # The other train at a passing loop: its two cars, its light, and what it does to our own
│   ├── stationAtlas.ts  # The station's painted trim atlas, with its relief
│   ├── fronts/          # What is drawn into that atlas: vending machines, notices, bin, clock, plants, cats; and their meshes
│   ├── wear.ts          # The wear layer: grime, stains, cracks, repairs, moss and rust, painted into an atlas
│   ├── Sky.ts           # The sky dome and the clouds' draw; atmosphere/ supplies its colours
│   ├── cloudPaint.ts    # The clouds' pictures, painted once as masses of light
│   ├── cloudField.ts    # Where the clouds stand, from the seed, and their drift
│   ├── Carriage.ts      # Interior foreground, sway, glass reflection
│   ├── gpuTimer.ts
│   ├── post/            # PostChain, FinalPass, edges, gtao, bloom, shafts, lut
│   ├── light/           # Sun, shadows, ibl (PMREM and SH), cabin (the carriage's own light)
│   ├── atmosphere/      # luts and skyRadiance (the painted sky, the air), aerial (aerial perspective and height fog)
│   ├── water/           # waterShading, planarReflection
│   └── vegetation/      # grass, rice, the painted trees (pictures, painter, cards, ridge crowns), wind
├── audio/
│   ├── SoundSetting.ts  # On or off and how loud, kept; the one part in the page's first load
│   ├── RideSound.ts     # The sound in the page: its AudioContext, pause, going on out of sight, fades
│   ├── graph.ts, motion.ts, joints.ts # The Web Audio graph; telling the audio thread where the train is, and finding the joints there
│   ├── TrainSynth.ts    # The train's sound as plain numbers: knocks, rolling, inverter, body (pure)
│   ├── RideSynth.ts     # All the audio thread makes (run by trainWorklet.ts): TrainSynth.ts, outside/OutsideSynth.ts and outside/otherTrain.ts; made anew should one ever give what is no number, which would silence every filter after it for good (#242)
│   ├── train.ts, place.ts # Every wheel of the train as heard; from a place on the line to the two ears
│   ├── tone.ts          # What the train is made of; the one place its voicing lives
│   ├── outside/         # What passes outside: bell, tunnel, bridge, platform, frogs, insects, sea, the rain (rain.ts), and the other train at a passing loop (otherTrain.ts); found by survey.ts (in outsideWorker.ts), told by Lookout.ts
│   ├── stop/            # What is heard of a station: doors, melody, whistle, insects (made in stopWorker.ts), and when (scene.ts)
│   └── voice/           # The guard: his lines, voice and loudspeaker (made in crewWorker.ts), and when he speaks (timetable.ts)
└── ui/
    ├── controls.ts
    ├── firstPaint.ts    # The first paint gives way to the first picture, and comes back without one
    └── wakeLock.ts
```

`render/surface.ts` holds the surface material family (#50): the material, its CPU mirror `shadeSurface`, its quality defines and hooks, and the outlines. `render/toon.ts` keeps the shared look every material reads (the palette's uniforms, the ramp texture and the shared GLSL), and `surface.ts` re-exports it. The split avoids an import cycle: `surface.ts` takes the analytic sky colour from `worldMaterials.ts`, which reads the look. Create only the files the implementation needs. The world generator knows nothing about Three.js, the engine knows nothing about the DOM UI, and the UI calls a small engine API (`pause`, `resume`, `setSpeed`, `setTimeMode`, `setQuality(preset)`).

## 9. Phases

### Phase 1: The ride

**Goal:** Opening the page feels like sitting at a train window in the countryside at golden hour.

- Project setup (Vite + TS + Three.js, Vitest, Playwright e2e, CI on pull requests), GitHub Pages deploy with the base-path check
- Engine: frame loop, dt cap, visibility, frame cap, GPU timer overlay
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

**Done when:** within about five minutes of where the page opens it, whatever the seed, the ride passes a crossing, a village and a tunnel and stops at a station (the tunnel comes after two minutes in the middle and three at most, #279); the train never stops past the platform end; no object intersects the track.

### The look (between Phase 2 and Phase 3)

**Goal:** The window looks like a modern anime film background, in real-time 3D: soft cel shading and clean silhouettes on semi-realistic, physically lit surroundings, scaled by quality presets. Tracked in epic #44. It has no phase number, so Phases 3 and 4 keep theirs.

- This plan revision (#45), before any rendering change
- The linear HDR pipeline and the final pass (#46)
- Quality presets with an override (#47) and auto-selection (#49)
- The e2e overhaul: Low by default, sharded CI, screenshot baselines, preset smoke tests and render-budget checks (#48)
- The hybrid surface material and the material table (#50), with baked normal and roughness maps (#51)
- A physical sky (#52, since replaced by the painted one, #134), aerial perspective and height fog (#53), image-based light from the sky (#54), and a shadowed sun (#55)
- Refined outlines (#56, done), GTAO (#57), bloom, sun shafts and lens effects (#58), and the grading LUT and tone mapping (#59)
- Lit clouds (#60, since replaced by the painted ones, #134)
- Water shading (#62)
- Instanced grass and rice (#64), and card-foliage trees (#65; painted ones since #136), with wind
- A PBR carriage interior (#66, done)
- More detail on poles, wires and fences (#67, done), houses (#68), stations (#69), and terrain and ridges (#70, done)
- A sign-off by eye and against the budgets on the maintainer's Mac (#71)

**Order of the remaining work (v0.3).** After the mid-epic review (section 6), the open children and the new work run in this order. Each step starts once the one before it is merged, unless it touches different files.

1. **Art targets** (optional). Concept frames for the paddies, village, station and coast views (section 6, "Art targets"). Made outside the code; the maintainer commits them to `docs/art/`. No other step waits for them.
2. **The place** (done, #94). The land-use layout (below). It came before the detail children because detail on badly placed objects is wasted.
3. **Light, line and depth.** Aerial perspective and height fog (done, #53), the ink lines (done, #56) and the grade (done, #59), with light coherence as the check: at golden hour the lit band of the ground, roofs and foliage sits in the sun's colour family, and the shadows in the sky's.
4. **Vegetation and water.** Card-foliage trees with varied crowns (done, #65) and water shading (done, #62), so flooded paddies reflect the sky.
5. **Variety and life.** Houses (done, #68), stations (#69), the near band (done, #67) and terrain (done, #70), with a procedural wear layer baked into the maps (`render/wear.ts`, on the stations since #69 and the houses since #68: grime, stains, cracks, moss and rust streaks, varied by world position), so concrete, walls and roofs look used.
6. **The carriage** (done, #66). Its interior light and what its metal reflects; the interior's modelling is kept, but for the bench, now one swept cross-section.
7. **Shade, rice and farmland** (#128, #126, #127): deeper shade with white that stays white, rice in rows over water that mirrors the sky, and farmsteads, greenhouses and a power line in the fields.
8. **The anime look at golden hour** (epic #133): the painted sky (done, #134), the golden hour's palette (done, #135), and painted trees and wooded ridges (done, #136).
9. **Sign-off** (#71), by eye on the live page and against the budgets.

**The survey ride** (#224). No test sees that a picture is dull or odd. So after each batch of work that changes the view, `npm run survey` photographs the line at a hundred places, over seeds, hours, weathers and presets, and the sheets it writes to `survey/` are looked through, one by one. What is found is filed with the query that shows it.

Deferred until after the sign-off, and dropped if they don't earn their cost: planar reflections (#63).

**The place** (done, #94). Generation lays out land use before objects, still as pure functions of seed and world position, in the same chunks:

- the line and its track
- roads: each crossing road goes on as a lane into the land, and farm tracks follow the edges of paddy blocks
- water: irrigation ditches beside the farm tracks, feeding the paddies, and the rivers that exist today
- parcels: paddy blocks with levees, dry fields, and orchards or groves at the edges of the hills
- the hamlet: lanes, lots that front onto them, gardens, block walls and hedges, a shrine grove
- houses facing their lane, not the track; then trees, vending machines and props in gardens, by roadsides and at corners

The rules it keeps are in section 10.

**Done when:**

- Low, Medium, High and Ultra exist. `?quality=` and the UI control override the choice, and auto-selection picks a preset from measured frame time with hysteresis.
- Every lit surface (world, carriage, ground, water) uses the hybrid surface lighting, and no 3-band-only material remains.
- The scene has a painted sky, aerial perspective and height fog, image-based lighting, sun shadows (Medium and up), GTAO, bloom and sun shafts (gated by preset), painted clouds, shaded and reflective water, grass, rice and painted trees with wind, a PBR carriage interior, and detailed poles, wires, houses, stations and terrain.
- High is within its p90 GPU budget at the reference views (section 6) on the maintainer's Mac, by the procedure of GitHub issue #71, with the other presets' readings recorded, and the frame cap still holds.
- Draw calls, triangles, programs, textures and render targets stay within the committed per-preset budgets in the e2e budget check, and nothing new allocates per frame.
- CI e2e runs at Low by default and is sharded, so every job finishes within its 25-minute limit and every test within its 120 s: both leave room for a slow runner, where a shard typically takes 8 to 16 minutes and a test should take well under 60 s. Screenshot baselines cover the fixed-seed reference views, and Medium, High and Ultra get compile-and-draw smoke tests.
- A debug hook that changes the sun's elevation updates the sun, shadows, sky, ambient and reflections, with no allocation in the render loop.
- Every asset is procedural or made for this repo, apart from open-licence fonts recorded in the README, and the README asset table is current.
- Every PR of the epic that changed the screen included Low e2e screenshots, plus a High screenshot where the feature is Medium-and-up only.
- The maintainer rides the live page and accepts the look, view by view, beside the art targets that exist.
- [x] No house, tree or vending machine stands on open field cover: each is in a lot, a garden, a grove or by a road, and every house fronts a lane or road.

### Phase 3: Time and weather

**Goal:** A view worth leaving on for an evening.

Its first part belongs to epic #133 and follows the golden hour's new look; it does not wait for the sign-off (#71). It comes in this order, each step a picture worth keeping by itself:

1. **The summer afternoon, held still** (#137, done). A second palette beside golden hour, chosen by `?time=day` and frozen there: a deep blue sky, a towering cumulonimbus in white light, vivid green rice, a bright sea. It is composed as golden hour was (where the sun stands, what is lit, what is dark) and accepted by eye before anything moves between them.
2. **The day passes** (#138, done). The hours blend over minutes, never cutting: the same cloud turns from white to gold, and the shadows grow. A whole day took about 20 minutes to begin with, and half an hour with its night, most of it spent in the beautiful hours. The night turns back into the afternoon in a tunnel. The palette already drives every light, and what is derived from it (the sky tables, the reflections, the ambient light, the grade) is renewed over a few frames (#152): a passing day has to choose steps small enough that none is seen. Shadows turn with the sun without crawling.
3. **The time setting** (#138, done) in the controls and on T: auto, or held at one hour. It is remembered, and `?time=` wins over it.
4. **Dusk and night** (#139, done). The moon or the sky's last light as the key light, and the lamps as the subject: windows, vending machines, station tubes, crossing lamps, the train's own light on the embankment, stars. The dark window reflects the carriage, as it already does in tunnels, and only as far as the view outside survives it. The way back to the day is a tunnel; a dawn comes only where none does.
5. **Rain**, in spells along the line. The sky that closes over every hour, and the rider's choice of weather (#189, done); drops that run backwards across the glass, the rain falling outside and wet ground that mirrors the sky and the lamps (#190, done); then its sound.
6. **Seasons and snow** (optional). They change the fields, trees and generator data as well as the light, so they cost the most and come last.

**Done when:** each hour is accepted by eye at the reference views, a full day runs without a visible cut, night is readable and lit, every preset stays within its budgets at every hour, and a 30-minute soak stays flat.

### Phase 4: Polish

- Soundscape (muted by default): the train's running sound and the rail joints (#161, done), the guard's announcements (#163, done), the stops (#164, done), what passes outside (#162, done), the other train at a passing loop (#184, done), rain on the roof, the glass and the land when it rains (#191, done)
- Performance pass driven by the GPU timer
- More station (#195, done), house and biome variety

## 10. Verification checklist

- [ ] The ride starts on page load with no interaction.
- [ ] Near, middle and far layers move at different speeds, and nothing pops in or out at chunk edges.
- [ ] The same seed in the URL produces the same line.
- [ ] Refresh-rate independence: feeding the ride update `dt = 1/60` 60 times and `dt = 1/120` 120 times gives the same distance within tolerance.
- [ ] Coming back to a tab hidden for a long time doesn't jump the world.
- [ ] The train stops at stations with the window inside the platform, never past its end.
- [ ] No generated object intersects the track or the train's path.
- [ ] Fullscreen, pause, speed change, time and weather settings and keyboard shortcuts work.
- [ ] The sound is off until the rider turns it on, follows the ride, and every knock falls with its bump.
- [ ] UI and cursor hide without input and come back on input.
- [ ] A tap on hidden controls only shows them, and the settings menu can be reached whole on a small phone.
- [ ] Without WebGL2, after a failed start or with the graphics context lost for good, the page says so.
- [ ] The screen stays on while riding, and the Wake Lock is released on pause.
- [ ] With reduced motion set, the ride starts slower without sway.
- [ ] The aspect ratio is correct after resizing, and the carriage fills a window of any shape.
- [ ] After 30 minutes, heap, frame time and renderer resource counts have not drifted.
- [ ] Asset paths, including the font subsets, resolve at `https://zeikar.dev/window-seat/`.
- [ ] No house, tree or vending machine stands on open field cover, and every house fronts a lane or road.
- [ ] Each quality preset stays within its frame budget at the reference views.
- [ ] The quality preset is picked automatically and can be overridden.

Each item maps to a test or a manual step in `docs/VERIFICATION.md`, and a unit test fails if a file or test title that map cites goes missing.

## 11. Instructions for AI coding agents

You are a senior frontend and graphics engineer. Using this spec:

1. Work phase by phase. A phase's "done when" holds before the next phase starts.
2. Start with Vite + TypeScript + Three.js. Add no UI framework.
3. Keep the world generator free of Three.js, and the engine free of the DOM UI.
4. The floating train distance, seeded chunks, baked textures, fps cap and GPU timer in section 6 are required design, and so are the linear HDR pipeline, the quality presets and their budgets, `palette.ts` as the only source of colours and light inputs plus `materials.ts` as the only source of material parameters, and baking once at startup whatever can be baked. If you find a reason to do any of them differently, say so in the issue before implementing.
5. The look matters as much as correctness. A PR that changes what is on screen includes screenshots from the Low e2e run, plus a High screenshot when the feature is on Medium and up only, and puts them beside the view's art target when one exists.
6. Don't build ahead of the current phase. Record new ideas only in `IDEAS.md`.
7. Every asset is procedural or made for this repo, apart from open-licence fonts recorded in the README. No third-party textures, models, HDRIs, LUTs, noise textures or game assets (section 2, "Original art only").

**First target:** a train window at golden hour, paddies and poles sliding past, drawn like a still from an anime.

---

**No destination. No timetable. Just the next station.**
