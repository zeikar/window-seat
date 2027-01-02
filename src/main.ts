import { playAsMedia, SoundSetting } from './audio/SoundSetting';
import { CHECK_FLAG, DAY_START_REST_S, DAY_STATIONS, GPU_OVERLAY_REFRESH_MS, GPU_TIMER_FLAG, MEASURE_FLAG, POSTER_LATE_S, SEASON_VEIL_WAIT_MS } from './config';
import { readLeft } from './comeback';
import { installDebugHandle } from './debug';
import { motionPrefs, prefersReducedMotion, watchReducedMotion } from './motion';
import { ACTIVE_PALETTE, DUSK, NIGHT, RAINY_DAY, RAINY_DUSK, RAINY_GOLDEN, RAINY_NIGHT, SUMMER_DAY, type Palette } from './palette';
import { REFERENCE_SEED } from './referenceViews';
import { Atmosphere } from './render/atmosphere/luts';
import { gapCast } from './render/atmosphere/rainAir';
import { getBakedTextures } from './render/bake';
import { Carriage, createTrainShadowBody, GLASS_TINT, lookAtInterior } from './render/Carriage';
import { Engine } from './render/Engine';
import { loadPosterFonts, loadStationFont, SEASON_FONTS } from './render/fonts';
import { importAgain, keepLoading } from './render/loading';
import { Posters } from './render/posters/Posters';
import { frontUpload, posterUpload } from './render/posters/upload';
import { Fronts } from './render/fronts/Fronts';
import { SeasonPrints } from './render/SeasonPrints';
import { Sun } from './render/light/Sun';
import { isGpuTimerEnabled, type FrameTimeStats, type GpuTimer } from './render/gpuTimer';
import { bloomParam } from './render/post/bloom';
import { edgesParam } from './render/post/edges';
import { gradeParam } from './render/post/grade';
import { aoParam } from './render/post/gtao';
import { renderPathParam } from './render/post/PostChain';
import { shaftsParam } from './render/post/shafts';
import { toneMappingParam } from './render/post/toneMapping';
import {
  defaultQuality,
  pageStorage,
  Quality,
  readStoredQuality,
  resolveQuality,
  startPreset,
  type QualityPreset,
} from './render/quality';
import { SkyLight } from './render/light/ibl';
import { Sky } from './render/Sky';
import { closeOverInto, createHour, createSkies, hourShare, mixSkiesInto, seasonHours, type DayHours, type Hour, type Skies } from './render/hours';
import { LiveHour } from './render/LiveHour';
import { PassingDay } from './render/PassingDay';
import { createLook, setDepthEdges, setOutlineViewport, setSurfaceQuality, surfaceTextures } from './render/surface';
import { readStoredTime, resolveTime, TimeOfDay, type TimeChoice } from './render/timeOfDay';
import { DEFAULT_REFLECTION_MODE, GlassReflection, reflectionMode, TunnelView } from './render/tunnelGlass';
import { setGrassQuality } from './render/vegetation/grass';
import { setTreeQuality, treePainter } from './render/forests';
import { LiveSeason } from './render/LiveSeason';
import { firstSeason, readStoredSeason, resolveSeason, SeasonSetting, seasonsParam, unchosen } from './render/seasonSetting';
import { readStoredWeather, resolveWeather, WeatherSetting } from './render/weatherSetting';
import { Rain } from './render/rain/Rain';
import { createWorld } from './render/World';
import { freezeDistance, referenceView, resolveSeed } from './seed';
import { pictureName, savePicture } from './picture';
import { choiceStorage, copyLink, hourParam, placeParam, shareLink } from './share';
import { DayClock } from './sim/DayClock';
import { Ride } from './sim/Ride';
import { choicesOf, nextSeason, SEASONS, SEASONS_READY, type Season } from './sim/season';
import { SeasonClock } from './sim/SeasonClock';
import { WeatherClock, type WeatherChoice } from './sim/Weather';
import { installControls } from './ui/controls';
import { FirstPaint, firstPicture, watchContext } from './ui/firstPaint';
import { skyGradient } from './ui/firstSky';
import { installWakeLock } from './ui/wakeLock';
import { dayLine } from './world/dayLine';
import { shownUnder } from './world/fireworks';
import { MeetingWatch, openingDwell } from './world/meetings';
import { nextStop, openingStation, stopAt } from './world/line';
import { strikesNear } from './world/loop';
import { tunnelHiddenAhead } from './world/tunnel';

// Bootstrap: wires the engine to the page and the UI to the engine.

const container = document.getElementById('app');
if (!container) throw new Error('#app container missing');

const testable = import.meta.env.MODE === 'e2e' || import.meta.env.DEV;

// `?measure` (#123): the page times every preset by itself (src/measure/, loaded below) in place
// of a ride with controls.
const measuring = isGpuTimerEnabled(window.location.search, MEASURE_FLAG);
// `?freeze=<distance>` (e2e and dev builds only) starts the ride at a distance with the
// engine frozen (dt = 0 for everything), so every frame is the same.
const frozen = testable ? freezeDistance(window.location.search) : null;

const timeStands = measuring || frozen !== null;
// Where the page's own reload left the rider (#342): the ride goes on from there as by a link, over what the address and the
// rider's choices say, and changes none of them.
const left = timeStands ? null : readLeft(window.comeback?.taken);
const from = left?.search ?? window.location.search;

// The time of day (#138): `?time=auto|day|golden|dusk|night`, else the rider's stored choice, else `auto`, the passing
// day, which starts in its first hour. No time passes in a frozen view, nor while `?measure` runs: there `auto` is
// the golden hour, held. E2e and dev builds take what lies between the hours too, held (`?time=` or `?sky=`, 0–1).
// A choice made on a page opened from a link stands from then on, also through a reload.
const storage = choiceStorage(pageStorage(window), window);
const SUMMER_HOURS: DayHours = {
  day: { clear: SUMMER_DAY, rainy: RAINY_DAY },
  golden: { clear: ACTIVE_PALETTE, rainy: RAINY_GOLDEN },
  dusk: { clear: DUSK, rainy: RAINY_DUSK },
  night: { clear: NIGHT, rainy: RAINY_NIGHT },
};
// The season (#360): `?season=`, else the rider's stored choice, else summer: one of those that are ready, or by the address of an e2e or dev build any.
// A frozen or a measured view is summer unless its address names another, whatever the rider has chosen. The menu offers those that are ready; in an
// e2e or dev build, those `?seasons=` names. Once it has all four it offers the year going by as well (#370), which is then what a rider rides
// in who has chosen nothing, from summer on, or from the season a link names.
const seasonsOffered = (testable ? seasonsParam(window.location.search) : null) ?? SEASONS_READY;
const seasonChoice = resolveSeason(from, timeStands ? null : readStoredSeason(storage, seasonsOffered), testable ? SEASONS : SEASONS_READY, timeStands ? 'summer' : unchosen(seasonsOffered));
const startSeason = firstSeason(from, seasonChoice, testable ? SEASONS : SEASONS_READY);
const startHours = seasonHours(SUMMER_HOURS, startSeason);
const dayHours = DAY_STATIONS.map((station) => startHours[station.hour]);
const stationOf = (choice: TimeChoice): number => DAY_STATIONS.findIndex((station) => station.hour === choice);
const timeChoice = measuring ? 'golden' : resolveTime(from, readStoredTime(storage));
const startHour = timeChoice !== 'auto' ? stationOf(timeChoice) : timeStands ? stationOf('golden') : (hourParam(from, DAY_STATIONS) ?? 0);
const share = testable ? hourShare(window.location.search) : null;

// The line: the seed from `?seed=`, or a new one written into the URL.
const seed = measuring ? REFERENCE_SEED : resolveSeed(window.location, window.history);

// Where the ride begins: standing at the last station before distance 0, the opening stretch ahead of it, or, by a link to a place (`?at=`, #255), under way there;
// a link made while the train stood at a station begins standing at it, for as long as a train met there needs.
const place = timeStands ? null : placeParam(from);
const opening = frozen !== null ? null : place === null ? openingStation(seed) : stopAt(seed, place);
const openingStop = opening ? openingDwell(seed, opening) : 0;

// The weather (#189): `?weather=auto|clear|rain`, else the rider's stored choice, else the line's own. No time passes in a frozen view, nor while
// `?measure` runs: there `auto` is clear.
const weatherChoice = measuring ? 'clear' : resolveWeather(from, readStoredWeather(storage));
const weatherHeld = (choice: WeatherChoice): WeatherChoice => (timeStands && choice === 'auto' ? 'clear' : choice);
const weather = new WeatherClock({ seed, choice: weatherHeld(weatherChoice), distance: frozen ?? opening?.stop ?? place ?? 0 });

// The look and the baked textures are made once, here, and shared by every material. The
// atmosphere (#52) puts its uniforms into the look first, so the dome and every reflection of
// the sky share them; its table is drawn once the renderer exists.
const hourAt = (t: number, hours: readonly Hour[] = day.hours): Skies => {
  const golden = hours[stationOf('golden')]!;
  return mixSkiesInto(golden, hours[stationOf('day')]!, t, createSkies(golden));
};
const firstHour = share === null ? dayHours[startHour]! : hourAt(share, dayHours);
const look = createLook(closeOverInto(firstHour, weather.overcast, createHour(firstHour.clear)), startSeason);
const atmosphere = new Atmosphere(look);
const textures = getBakedTextures();
// The sun's shadow cascades, which the engine puts in force with each preset. They follow the
// sun's one owner, the atmosphere: whatever moves the sun moves them too.
const sun = new Sun(look);
sun.follow(atmosphere);

// Under reduced motion: a slower start, no sway and fewer near poles. The sway and the poles
// follow the preference live; the start speed applies only at the start, as the speed is the
// rider's from then on.
let motion = motionPrefs(prefersReducedMotion(window));

// The quality preset (PLAN §6): `?quality=`, else the rider's stored choice, else `auto` (`low`
// in the e2e build, so CI draws the same frames on any machine). `auto` starts on the preset it
// settled on last visit, else Medium. A measuring run sets every preset itself, from Low up, and
// leaves the rider's choice and auto's record alone.
const qualityChoice = measuring ? 'low' : resolveQuality(window.location.search, readStoredQuality(storage), defaultQuality(import.meta.env.MODE));
const initialPreset = startPreset(qualityChoice, storage);
// The carriage's advertisements (#285): the line's seed hangs them, without their words and figures until those come (below). A
// new printing goes up a sheet at a time, between frames, and changes the night glass's picture of the carriage, and a stopped loop's frame.
const posters = new Posters(textures.posters, seed, initialPreset, {
  season: startSeason,
  upload: posterUpload(() => engine.renderer),
  onHung: (texture) => {
    carriage.hangPosters(texture);
    glassReflection.renew();
    engine.redraw();
  },
});
// What is drawn of the platforms and the villages' machines (#292), into their atlas, with the same faces.
const fronts = new Fronts(textures.station, { season: startSeason, send: frontUpload(() => engine.renderer), onDrawn: () => engine.redraw() });
// The surface material's preset defines, before any surface material is made, and the grass's and the trees';
// and the sky, its clouds standing where the line's seed puts them.
setSurfaceQuality(look, initialPreset);
setGrassQuality(look, initialPreset);
setTreeQuality(look, initialPreset);
const sky = new Sky(look, textures, { seed, lights: sun.object });
// The sky's image-based light (#54): its SH sky light and, on Medium and up, its PMREM of the
// sky above, clouds and all. Attached once the renderer exists (below), and refreshed when the
// sun or the palette moves, or the clouds have slid on.
const skyLight = new SkyLight(look, sky, atmosphere);

// The frame-time overlay stays behind `?gpu`, though auto quality times frames without it.
const gpuOverlay = isGpuTimerEnabled(window.location.search, GPU_TIMER_FLAG);

// The ride starts on load, with no interaction: the engine advances its one ride every frame,
// the carriage (holding the camera) sways with its distance and speed, and the world streams
// along it. The ride stops at the line's stations, found from the seed. It starts standing at
// its opening station (PLAN §4), its name board in view, and departs after a short dwell, unless a link begins it elsewhere: there it is as
// a ride would be, near a station braking or drawing away. A frozen view keeps its distance, at the speed of the open line.
const engine = new Engine({
  container,
  measure: gpuOverlay,
  ride: new Ride({
    distance: frozen ?? place ?? 0,
    ...(opening ? { startAt: opening, startDwell: openingStop } : {}),
    ...(frozen !== null ? { speed: motion.initialSpeed } : {}),
    targetSpeed: left?.speed ?? motion.initialSpeed,
    stops: (after) => nextStop(seed, after),
  }),
  sway: motion.sway,
  frozen: frozen !== null,
  quality: initialPreset,
  // The linear HDR pipeline (#46). `?pipeline=hdr|direct` and `?tonemap=linear|neutral|agx`
  // (e2e and dev builds) force the path and pick the operator, to measure and compare them.
  renderPath: (testable ? renderPathParam(window.location.search) : null) ?? undefined,
  // On the HDR path the final pass dithers the whole frame; drawn straight to the canvas, the
  // sky's gradient dithers itself.
  onRenderPathChange: (path) => {
    sky.setOutputDither(path === 'direct');
    glassReflection.setDirect(path === 'direct');
  },
  // The surfaces' textures, in view or not, and their baked maps, baked when a preset first draws
  // them: uploaded as it compiles. And the ramp, which on Low only the hills over the tunnels read.
  uploads: () => [look.ramp, ...surfaceTextures(look)],
  toneMapping: (testable ? toneMappingParam(window.location.search) : null) ?? undefined,
  // Ambient occlusion on Medium and up (#57), in the palette's tint; `?ao=0` (e2e and dev
  // builds) turns it off, to compare and measure.
  ao: (testable ? aoParam(window.location.search) : null) ?? undefined,
  // Bloom on Medium and up, sun shafts on High and up (#58), at the palette's strengths; the
  // shafts march towards the sun the atmosphere moves. `?bloom=0` and `?shafts=0` (e2e and dev
  // builds) turn either off, to compare and measure.
  bloom: (testable ? bloomParam(window.location.search) : null) ?? undefined,
  sunDirection: testable && shaftsParam(window.location.search) === false ? undefined : look.uniforms.uSunDir.value,
  // The depth-edge lines on Medium and up (#56), inked in the look's shadow tint; `?edges=0` (e2e and
  // dev builds) turns them off, to compare and measure. Where they draw, the large objects drop
  // their hulls. The hulls' width is in the viewport's pixels.
  edgeShadowTint: testable && edgesParam(window.location.search) === false ? undefined : look.uniforms.uShadowTint.value,
  edgeSun: { direction: look.uniforms.uSunDir.value, color: look.uniforms.uSunColor.value, strength: look.uniforms.uEdgeLight },
  onDepthEdgesChange: (on) => setDepthEdges(look, on),
  onResize: (width, height, pixelRatio) => setOutlineViewport(look, width, height, pixelRatio),
  palette: look.palette,
  // The palette's grade (#59); `?grade=0` (e2e and dev builds) turns it off, to compare and measure.
  grade: (testable ? gradeParam(window.location.search) : null) ?? undefined,
  dither: textures.dither,
  sun,
  // The whole hour and the light of the sky there now, in one go.
  onSeen: () => {
    season.finish();
    hour.settle();
    // One that was under way as the page went out of sight is half of the clouds as they stood then: over with it first.
    skyLight.finish();
    skyLight.update();
    skyLight.finish();
  },
  update: (dt) => {
    // Out of sight the ride goes on to be heard (#207), and whatever draws on the GPU rests: the sky's light and table, the glass's reflection, the trees' pictures.
    const { hidden } = engine;
    treePainter(look).resting = hidden;
    weather.update(dt, engine.ride.distance);
    // First, so that everything below follows the hour this frame puts in force.
    day.update(dt, engine.ride.distance, engine.ride.speed);
    passYear(dt);
    hour.overcast(weather.overcast, weather.switching);
    hour.update();
    look.uniforms.uGap.value.x = weather.opening;
    gapCast(weather.tear, engine.ride.distance, look.uniforms.uGapCast.value);
    // The other train first: the carriage's light follows it.
    meeting.update(engine.ride, motion.reduced);
    world.otherTrain.front = meeting.front;
    world.otherTrain.runs = meeting.meeting?.kind === 'through';
    world.otherTrain.beside(engine.ride.distance, ours);
    carriage.update(engine.ride.distance, engine.ride.speed, engine.sway);
    sky.update(dt, engine.camera, engine.ride.distance);
    // A refresh of the sky light under way captures one face a frame, then filters.
    if (!hidden) skyLight.update();
    world.birds.rain = weather.rain;
    world.update(engine.ride.distance, dt);
    sun.raised = world.raised;
    if (!hidden) tunnels.update(engine.ride.distance);
    rain.update(dt, engine.ride, motion.reduced, engine.renderer);
    sound.frame(dt);
  },
});
// There is a renderer. What stops the ride from here on may be the place it was left at: the next try begins afresh.
if (window.comeback) window.comeback.taken = null;
if (left?.paused) engine.pause();
// The trees' pictures (#136): the brush starts to compile now, beside the page's other programs, and
// the world paints those in view as it is primed, the others in the ride's first frames.
if (testable) treePainter(look).measure = new URLSearchParams(window.location.search).get('treepaint') as 'off' | 'steps' | null;
treePainter(look).attach(engine.renderer);
// The sky's table: drawn now, and again only when the palette or the sun changes.
atmosphere.attach(engine.renderer);
const carriage = new Carriage(look, textures, engine.camera, (distance) => strikesNear(seed, distance));
engine.scene.add(sky.object, carriage.object);
// `?view=interior` (e2e and dev builds): the interior close-up reference view.
if (testable && referenceView(window.location.search) === 'interior') lookAtInterior(engine.camera);
engine.setWindow(carriage.object, GLASS_TINT);
carriage.nearestFirst(initialPreset === 'low');
// The cascades fit the view from the carriage (the engine refits them at every resize), and the
// train's own shadow comes from a shadow-only body.
sun.fit(engine.camera);
const trainBody = createTrainShadowBody(carriage.straps.material);
sun.addTrainBody(trainBody);
// The other train at a passing loop (#177): where it is, and what it does to our own carriage.
const meeting = new MeetingWatch(seed);
const ours = { passing: carriage.cabin.passing, shadow: trainBody };
sky.setOutputDither(engine.renderPath === 'direct');
// The sky light, on the path in force (its capture draws the sky, its clouds put where this ride
// starts), and the surfaces' defines for
// it: the PMREM where the preset has one and the GPU draws half-float targets.
sky.update(0, engine.camera, engine.ride.distance);
skyLight.attach(engine.renderer, initialPreset);
setSurfaceQuality(look, initialPreset, skyLight.envMap(initialPreset));
// The ride's sound (#161), the guard's voice in it (#163), the stations' own sounds (#164) and what passes outside (#162), off until the
// rider turns it on: only then is its code fetched, or once the ride is drawn if it was on last time. The ride never waits for it. A frozen view is a paused one.
const sound = new SoundSetting({
  storage,
  open: () => {
    playAsMedia(navigator);
    return new AudioContext();
  },
  load: async (lost) => {
    const [{ RideSound }, { aboard, heardWeather }] = await Promise.all([import('./audio/RideSound'), import('./audio/aboard'), import('./audio/files').then(({ keepFiles }) => keepFiles())]);
    const { ride } = engine;
    const line = { stationAfter: (after: number) => nextStop(seed, after), opensAt: opening?.id ?? null, openingDwell: openingStop };
    const fireworks = { time: () => world.time, shown: () => shownUnder(hour.starsNow), calm: () => motion.reduced };
    const heard = heardWeather(weather, () => look.season);
    const hourNow = () => DAY_STATIONS[day.hour ?? stationOf('golden')]!.hour;
    return new RideSound({ ride, seed, time: () => world.time, stood: () => meeting.stood, weather: heard, page: document, onUnseen: (dt) => engine.rideUnseen(dt), crew: (graph) => aboard(graph, { ride, seed, hour: hourNow, season: () => look.season, meeting, weather: heard, fireworks, ...line }), onLost: lost });
  },
});
sound.paused = engine.paused || frozen !== null;
const world = createWorld(engine.scene, look, textures, seed, { poleDensity: motion.nearDensity });
world.nearestFirst(initialPreset === 'low');
world.birds.still = world.fireworks.calm = world.seaLight.still = world.postShade.calm = motion.reduced;
// In tunnels the glass reflects the interior as the view darkens, and the bands beyond the wall
// and the sky are not drawn while the wall fills the window. `?reflection=` (e2e and dev builds)
// picks the reflection's candidate, to measure them.
const reflection = testable ? reflectionMode(window.location.search) : DEFAULT_REFLECTION_MODE;
const glassReflection = new GlassReflection(engine.renderer, carriage, reflection, sun.object);
glassReflection.setDirect(engine.renderPath === 'direct');
const tunnels = new TunnelView(
  seed,
  glassReflection,
  [sky.object, world.bands.middle, world.bands.far],
  carriage.cabin,
  look,
);
// Drawn on the GPU once: drawn again if the browser takes the graphics context away and gives it back,
// the sky's table first, which the sky light captures.
engine.redrawsWhenRestored([atmosphere, treePainter(look), skyLight, posters, glassReflection]);
// The one way to another hour while riding (#152).
const hour = new LiveHour({ look, atmosphere, skyLight, engine, reflection: glassReflection }, firstHour, weather.overcast);
const atOnce = (): boolean => timeStands || engine.paused || motion.reduced;
// The passing day, or the hour the rider holds.
const line = dayLine(seed);
const clock = new DayClock(DAY_STATIONS, line, { at: startHour, restLeft: DAY_START_REST_S, crossingM: motion.sunCrossingM });
/** A season the rider has chosen, to come under the veil, while it has not. */
let coming: Season | null = null;
// The year that goes by, a season a day, each coming over in a tunnel (#370).
const year = new SeasonClock(line, seasonChoice === 'passing');
const passYear = (dt: number): void => {
  const { distance, speed } = engine.ride;
  if (year.update(dt, distance, speed, clock.nights, !day.auto)) season.turn(nextSeason(season.now), distance + tunnelHiddenAhead(seed, distance));
  else if (season.turning) season.update(tunnelHiddenAhead(seed, distance), speed * dt);
  // What the next season hangs in the carriage is printed ahead, in the night before it, or from when the rider chooses it.
  prints.prepare(coming ?? (year.near || (year.passes && day.auto && day.hour === stationOf('night')) ? nextSeason(season.now) : null));
};
const day = new PassingDay(
  { clock, hours: dayHours, live: hour, auto: timeChoice === 'auto' && share === null, atOnce },
  share === null ? startHour : null,
);
// What is printed with a season's words and pictures (#379): another's text and drawings are a chunk, and their characters fonts, of their own.
const prints = new SeasonPrints({
  posters,
  fronts,
  // A ride may begin in the night before: not until all below is there.
  load: () => queueMicrotask(() => {
    const late = asksAgain('other seasons', () => prints.late());
    void keepLoading(loadPosterFonts(document.fonts, undefined, SEASON_FONTS), late).then(() => pictured).then(() => {
      posters.seasonFontsReady();
      fronts.seasonFontsReady();
    });
    const load = importAgain(() => import('./render/otherSeasons'));
    void keepLoading(async () => {
      // Their drawings are made of the summer's.
      const figures = await loadFigures();
      const { seasonSheets, SEASON_NOTICES } = await load();
      void pictured.then(() => {
        posters.seasonsReady(seasonSheets(figures));
        fronts.seasonsReady(SEASON_NOTICES);
      });
    }, late);
  }),
});
// The one way to another season (#360).
const season = new LiveSeason({ look, world, trees: treePainter(look), day, hour, prints, engine, hours: SUMMER_HOURS });
const time = new TimeOfDay({
  choice: timeChoice,
  storage,
  apply: (choice) => (choice === 'auto' ? day.goOn() : day.hold(stationOf(choice))),
});
// A weather chosen comes over some seconds, or all at once where an hour would.
const weatherSetting = new WeatherSetting({
  choice: weatherChoice,
  storage,
  apply: (choice) => {
    weather.choice = weatherHeld(choice);
    if (atOnce()) settleWeather();
  },
});
const settleWeather = (): void => {
  if (weather.switching) weather.settle();
  hour.overcast(weather.overcast);
};
// The rain (#190): the drops on the window, inside the carriage's rig, and what falls outside.
const rain = new Rain({ look, seed, weather, preset: initialPreset });
carriage.object.add(rain.drops.mesh);
engine.scene.add(rain.outside);
world.prime(engine.ride.distance);
// Compile every material now, the feature layers' not yet in view among them (and the final
// pass), for the target they draw into, so the renderer's programs are steady from the first
// frame on.
engine.compile();
engine.start();
// Left paused, it is one picture.
if (left?.paused) engine.redraw();

// The page's first paint, its sky and the name, gives way to the first picture: at once under reduced motion, and in a
// frozen view, which is one picture. It comes back with a word if the graphics context is lost for good.
const firstPaint = new FirstPaint(document.getElementById('first'));
const nextDraw = (callback: () => void): unknown => requestAnimationFrame(callback);
const showPicture = (): void => firstPaint.pass(motion.reduced || frozen !== null);
const pictured = firstPicture(() => engine.frames > 0, nextDraw);
void pictured.then(showPicture);
watchContext(engine.renderer.domElement, () => engine.renderer.getContext().isContextLost(), document, { lost: () => firstPaint.lost(), back: showPicture });

// Another season the rider chooses comes over all at once, under the first paint's sky, as that season has it at this hour and in this
// weather: no frame is of two. At once where an hour would, and where a tunnel's wall fills the window, as that sky would only dazzle there.
const skyIn = (to: Season): Palette => {
  const sky = seasonHours(SUMMER_HOURS, to)[DAY_STATIONS[day.hour ?? startHour]!.hour];
  return closeOverInto(sky, weather.overcast, createHour(sky.clear));
};
const seasonNow = (): Season => coming ?? season.now;
const seasonSetting = new SeasonSetting({
  choice: seasonChoice,
  offered: choicesOf(seasonsOffered),
  storage,
  apply: (choice) => {
    year.pass(choice === 'passing');
    // It goes by from the season there is, or is about to be; and that one held has nothing to cover.
    if (choice === 'passing' || choice === seasonNow()) return;
    coming = choice;
    const turn = (): void => {
      coming = null;
      season.put(choice);
    };
    if (atOnce() || tunnels.hidden) return turn();
    firstPaint.turn(skyGradient(skyIn(choice)), turn, () => {
      // What the season hangs in the carriage is waited for, but not for long. Then the frame after the first: that one sends the
      // graphics card all that has turned, and the veil's way out would go by while it does.
      prints.hurry(true);
      const until = performance.now() + SEASON_VEIL_WAIT_MS;
      let frames = Infinity;
      return firstPicture(() => {
        // Paused meanwhile, no frame comes by itself.
        if (!engine.looping) engine.redraw();
        if (frames === Infinity && (prints.printed || performance.now() > until)) {
          prints.hurry(false);
          ({ frames } = engine);
        }
        return engine.frames > frames + 1;
      }, nextDraw);
    });
  },
});

const linkToHere = (): string =>
  shareLink(window.location.href, {
    seed,
    distance: engine.ride.distance,
    time: time.choice,
    hour: DAY_STATIONS[day.hour ?? startHour]!.hour,
    weather: weatherSetting.choice,
    season: seasonSetting.choice,
    seasonNow: seasonNow(),
  });
void pictured.then(() => {
  if (window.comeback) window.comeback.now = () => ({ search: new URL(linkToHere()).search, speed: engine.targetSpeed, paused: engine.paused });
});

// The station-name font (a Japanese subset) loads in the background, ready for the boards, which paint
// their names once it is there; a stopped loop draws them now.
void keepLoading(
  () => loadStationFont(document.fonts),
  (error) => console.warn('window-seat: the station-name font did not load; it is asked for again', error),
).then(() => engine.redraw());
// The advertisements' faces beside it, and the drawings of their figures, a chunk of their own, for sheets that hang small and
// wordless meanwhile. They are printed at full size once both are there, or without what fails or is still not there some
// seconds into the ride, and again when it comes. What is drawn of the platforms waits for the faces alone. The first picture never waits for them.
const facesLate = (): void => {
  fronts.fontsLate();
  posters.late();
};
const asksAgain = (what: string, late: () => void) => (error: unknown): void => {
  console.warn(`window-seat: the advertisements' ${what} did not load; they are asked for again`, error);
  void pictured.then(late);
};
void keepLoading(loadPosterFonts(document.fonts), asksAgain('fonts', facesLate)).then(() => pictured).then(() => {
  fronts.fontsReady();
  posters.fontsReady();
});
const loadFigures = importAgain(() => import('./render/posters/figures/figures'));
void keepLoading(async () => {
  const { drawFigure } = await loadFigures();
  void pictured.then(() => posters.figuresReady(drawFigure));
}, asksAgain('figures', () => posters.late()));
void pictured.then(() => setTimeout(facesLate, POSTER_LATE_S * 1000));
prints.ask(startSeason);

watchReducedMotion(window, (reduced) => {
  motion = motionPrefs(reduced);
  engine.setSway(motion.sway);
  world.setPoleDensity(motion.nearDensity);
  world.birds.still = world.fireworks.calm = world.seaLight.still = world.postShade.calm = reduced;
  clock.crossingM = motion.sunCrossingM;
  engine.redraw();
});

// Riding means not paused: a station stop is still riding, so the lock stays held while stopped.
const wakeLock = installWakeLock(document, navigator);
wakeLock.setRiding(!engine.paused);
// Puts a preset in force everywhere, storing nothing.
const applyPreset = (preset: QualityPreset): void => {
  // The surfaces' defines first, so Engine.setQuality compiles their new programs; the sky light
  // after it, on the new path (its targets made or
  // freed, and its capture started), and the programs the glass's reflection has of its own on Low; then the
  // frame again where the loop is stopped.
  setSurfaceQuality(look, preset, skyLight.envMap(preset));
  setGrassQuality(look, preset);
  setTreeQuality(look, preset);
  rain.setQuality(preset);
  posters.setQuality(preset);
  carriage.nearestFirst(preset === 'low');
  world.nearestFirst(preset === 'low');
  engine.setQuality(preset);
  skyLight.setQuality(preset);
  glassReflection.compile();
  engine.redraw();
};
// The settings menu and the Q key set the choice; a change is put in force from that input
// (Engine.setQuality), never from the frame callback, and kept for the next visit. On `auto`
// the engine feeds it frame times (timing frames even without `?gpu`), and a switch auto
// decides in the frame callback is put in force in a task of its own, after that frame.
const quality = new Quality({
  choice: qualityChoice,
  storage,
  apply: applyPreset,
  measure: (sink) => engine.measureFrames(sink),
});
if (measuring) {
  void import('./measure/run').then(({ startMeasuring }) => startMeasuring({ engine, world, sun, skyLight, setPreset: applyPreset }));
} else {
  void pictured.then(() => sound.prepare());
  installControls({
    ride: engine,
    quality,
    time,
    weather: weatherSetting,
    season: seasonSetting,
    snows: () => seasonNow() === 'winter',
    sound,
    share: () => copyLink(linkToHere(), window),
    reload: () => (window.comeback ?? window.location).reload(),
    save: async () => {
      // Before it there is nothing to be had, nor to be seen.
      await pictured;
      const { renderer } = engine;
      const drawing = { canvas: renderer.domElement, draw: () => engine.renderFrame(), lost: () => renderer.getContext().isContextLost() };
      return savePicture(drawing, pictureName(seed, engine.ride.distance, new Date()), window);
    },
    firstPicture: pictured,
    onPausedChange: (paused) => {
      sound.paused = paused || frozen !== null;
      wakeLock.setRiding(!paused);
      // The frame that stays on screen is a whole hour's, in a weather that has come.
      if (!paused) return;
      settleWeather();
      day.settle();
      hour.settle();
    },
  });
}

// `?check` (#267): the ride as ever, and what finds out on the rider's own machine why something flickers or makes no sound.
if (!measuring && isGpuTimerEnabled(window.location.search, CHECK_FLAG)) {
  const where = (): string => `seed ${seed}, ${DAY_STATIONS[day.hour ?? startHour]!.hour}, ${weather.overcast > 0.5 ? 'overcast' : 'clear'}`;
  void import('./check/run').then(({ startCheck }) => startCheck({ engine, sun, skyLight, sound, setPreset: applyPreset, where, short: testable && new URLSearchParams(window.location.search).get(CHECK_FLAG) === 'short' }));
}

if (gpuOverlay && engine.timer) showGpuOverlay(engine.timer);

// `import.meta.env.MODE` is replaced at build time, so this whole branch (and the
// debug module) is dropped from the production bundle.
if (import.meta.env.MODE === 'e2e') {
  Object.assign(window, { __treeSteps: treePainter(look).steps });
  installDebugHandle(engine, sky, carriage, look, textures, world, meeting, () => motion.reduced, tunnels, quality, () => quality.auto, atmosphere, sun, skyLight, hour, hourAt, clock, day, season, year, weather, posters, fronts);
}

function formatStats(stats: FrameTimeStats): string {
  const label = stats.source === 'gpu' ? 'GPU' : 'CPU est.';
  if (stats.samples === 0) return `${label} frame: waiting for samples`;
  return (
    `${label} frame ${stats.current.toFixed(2)} ms` +
    ` · avg ${stats.average.toFixed(2)} · worst ${stats.worst.toFixed(2)}` +
    ` (last ${stats.samples})`
  );
}

/** A small text overlay with the frame times, refreshed outside the render loop. */
function showGpuOverlay(timer: GpuTimer): void {
  const overlay = document.createElement('div');
  overlay.id = 'gpu-timer';
  // System colours only: the palette is the one place real colours live.
  overlay.style.cssText = [
    'position: fixed',
    'top: 8px',
    'left: 8px',
    'z-index: 10',
    'padding: 4px 8px',
    'font: 12px/1.4 ui-monospace, monospace',
    'color-scheme: dark',
    'background: Canvas',
    'color: CanvasText',
    'opacity: 0.8',
    'pointer-events: none',
    'white-space: pre',
  ].join(';');
  overlay.textContent = formatStats(timer.stats());
  document.body.appendChild(overlay);
  window.setInterval(() => {
    overlay.textContent = formatStats(timer.stats());
  }, GPU_OVERLAY_REFRESH_MS);
}
