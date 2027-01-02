import {
  BoxGeometry,
  Color,
  DataTexture,
  FloatType,
  RGBAFormat,
  Frustum,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  Scene,
  SphereGeometry,
  Vector3,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';
import { CAMERA_ACROSS_AISLE, CAMERA_FAR_M, INTERIOR_LIGHT_DIRECTION, MAX_DT_S, MEASURE_FLAG } from './config';
import { ALBEDO, CARRIAGE, NEUTRAL_ALBEDO } from './palette';
import { treePainter } from './render/forests';
import { ATLAS_LEVELS } from './render/vegetation/treePictures';
import type { Hour } from './render/hours';
import { bakeCount, bakeTimes, type BakedTextures, type BakeTimes } from './render/bake';
import type { Carriage } from './render/Carriage';
import type { Engine } from './render/Engine';
import { isGpuTimerEnabled } from './render/gpuTimer';
import type { LiveHour } from './render/LiveHour';
import type { LiveSeason } from './render/LiveSeason';
import type { Fronts } from './render/fronts/Fronts';
import type { Posters } from './render/posters/Posters';
import type { Sky } from './render/Sky';
import type { World, WorldStats } from './render/World';
import type { RideState, StopTarget } from './sim/Ride';
import {
  createLightColors,
  createOutline,
  createOutlineMaterial,
  createSurfaceMaterial,
  shadeSurface,
  type Look,
} from './render/surface';
import type { PassingDay } from './render/PassingDay';
import type { DayClock } from './sim/DayClock';
import { biomeWeights, type BiomeWeights } from './world/biomes';
import { FEATURE_KINDS, nextFeature, type FeatureKind, type LineFeature } from './world/line';
import type { MeetingKind, MeetingWatch } from './world/meetings';
import type { TunnelView } from './render/tunnelGlass';
import { IDENTITY_GRADE } from './render/post/grade';
import { threeToneMapping, type ToneMappingName } from './render/post/toneMapping';
import { PRESETS, type QualityChoice, type QualityPreset } from './render/quality';
import type { Season } from './sim/season';
import type { SeasonClock } from './sim/SeasonClock';
import type { Weather, WeatherChoice, WeatherClock } from './sim/Weather';
import type { AutoQualityStatus } from './render/autoQuality';
import type { Atmosphere } from './render/atmosphere/luts';
import type { CascadeState, Sun } from './render/light/Sun';
import { flatSkyLightSh, SH_COEFFICIENTS, type SkyLight, type SkyLightStats } from './render/light/ibl';

type Pixel = [number, number, number, number];

/**
 * Read-only state exposed to end-to-end tests. Installed only by the `e2e` build mode
 * (`npm run build:e2e`); production builds never include it.
 */
export interface DebugHandle {
  readonly webgl2: boolean;
  /** The camera's current aspect ratio. */
  readonly cameraAspect: number;
  /** Renderer size in CSS pixels. */
  readonly width: number;
  readonly height: number;
  /** Pixel ratio the renderer draws at (the device's, capped). */
  readonly pixelRatio: number;
  /** Frames drawn so far. */
  readonly frames: number;
  /**
   * Clouds round the sky (#134), and how many of them are inside the camera's view.
   */
  readonly clouds: number;
  readonly cloudsInView: number;
  /**
   * The clouds inside the camera's view, as rectangles on the canvas (fractions from the top
   * left; they may reach past its edges), with their kind, and where their foot falls (`baseY`),
   * nearest the middle of the canvas first.
   */
  cloudBoxes(): CloudBox[];
  /**
   * Show or hide the clouds, to tell their pixels from the sky's, and redraw.
   */
  setCloudsVisible(visible: boolean): void;
  /**
   * Take the haze between the eye and the world away (aerial perspective and height fog,
   * render/atmosphere/aerial.ts), or put it back, and redraw: to compare near and far colours as
   * lit, or to measure the haze itself.
   */
  setHazeVisible(visible: boolean): void;
  /** Take the land that stands upside down in the paddies' water away (render/water/landMirror.ts), or put it back, and redraw: to measure the sky in it alone. */
  setLandInWater(visible: boolean): void;
  /**
   * Take the palette's colour grade away (#59, render/post/grade.ts), or put it back, and redraw:
   * to read colours as the light and the tone mapping leave them. Each bakes the LUT again.
   */
  setGradeVisible(visible: boolean): void;
  /**
   * Take a post effect of the preset in force away, as its flag at the start does (`?ao=0`, `?bloom=0`, `?shafts=0`), its pass, targets and
   * programs with it, and redraw: to compare the frame with it and without it in one page. It comes back with the next switch of preset.
   */
  dropEffect(effect: 'ao' | 'bloom' | 'shafts'): void;
  /** Put another tone-mapping operator in force, as `?tonemap=` does at the start, and redraw: on the HDR path the final pass alone compiles for it. */
  setToneMapping(name: ToneMappingName): void;
  /**
   * How many times the grade's LUT was baked (once, when a preset first drew through the final
   * pass; 0 on Low), and how long the last took (ms).
   */
  readonly gradeLut: { readonly bakes: number; readonly bakeMs: number };
  /** How many times the startup textures were painted (once). */
  readonly bakes: number;
  /** How long the startup bake took (ms): the painting, and the normal and ORM maps (#51). */
  readonly bakeTimes: BakeTimes;
  /** The carriage's advertisements (render/posters/): whether the season's hang with their words and figures, at the preset's size, whether the next season's are printed ahead, how wide those that hang are (texels) and of which season, and which hangs where. */
  readonly posters: { readonly printed: boolean; readonly ready: boolean; readonly texels: number; readonly season: string; readonly sheets: readonly string[] };
  /** What is drawn of the platforms (render/fronts/): whether it all is, with its words, and the season's own. */
  readonly fronts: { readonly printed: boolean };
  /** The ride: distance along the line (m), current speed (m/s), and whether it is paused. */
  readonly distance: number;
  readonly speed: number;
  readonly paused: boolean;
  /** The ride's target speed (m/s). */
  readonly targetSpeed: number;
  /** The ride state: RUNNING, BRAKING, STOPPED or DEPARTING. */
  readonly rideState: RideState;
  /** How much longer the train stands at its station (s); 0 when it doesn't stand. */
  readonly dwellRemaining: number;
  /**
   * The station the ride is heading for (or standing at) as plain data in world distances (the
   * platform's `start` and `end`, and the `stop` point at its middle), or null before the first
   * update has planned one.
   */
  readonly nextStop: StopTarget | null;
  /**
   * Carriage sway amount (1 full, 0 off); the carriage's current roll (rad), heave (m) and
   * rail-joint nod (rad); and the largest current swing of a hanging strap (rad).
   */
  readonly sway: number;
  readonly roll: number;
  readonly heave: number;
  readonly nod: number;
  readonly strapSwing: number;
  /**
   * Where the horizon straight out of the window falls on the canvas, as a fraction of its
   * height from the top.
   */
  readonly horizonY: number;
  /**
   * Motion preferences in force: whether reduced motion is asked for, the sway amount and the
   * share of utility poles built.
   */
  readonly motion: { readonly reduced: boolean; readonly sway: number; readonly nearDensity: number };
  /**
   * Draw a frame now and read back the pixel at a fraction of the canvas width and height
   * (from the top left), as sRGB bytes `[r, g, b, a]`.
   */
  readPixel(x: number, y: number): Pixel;
  /** Like {@link readPixel}, for many points from one drawn frame. */
  readPixels(points: readonly (readonly [number, number])[]): Pixel[];
  /**
   * Render a lit, outlined sphere of the surface material, smooth plastic (plus an instanced,
   * textured, outlined box, so those variants compile too) off screen, side-on to the sun, in the
   * preset's surface defines, and read back texels as linear bytes: `lit` on its sunlit side
   * and `shadow` on its shadow side (N·L about ±0.6), `specular` where the sun's mirror
   * highlight falls (the normal halfway between the sun and the eye), and a corner of the
   * background; and `shadowFlatSky`, the shadow side again with the sky light flat (1 in every
   * direction: the shadow tint and ambient alone, as before the sky lit surfaces, #54). Then draw flat patches of carriage surfaces at known geometry, each beside what
   * the CPU mirror (render/surface.ts, shadeSurface) shades there (`patches`).
   */
  probeSurface(): SurfaceProbe;
  /**
   * Render the sky alone off screen, without the sun's disc, from the eye, looking `pitchDeg` up and turned
   * `yawDeg` from straight out of the window (positive towards frame right, +x: the rear of travel), and
   * read back a 4 × 4 grid of texels across that view as sRGB bytes: the upper sky, which
   * the carriage's ceiling hides from the real view.
   */
  probeSky(pitchDeg: number, yawDeg: number): Pixel[];
  /**
   * The sky (#52, #134): the full-screen passes its table has taken since startup (1 at startup; it
   * is redrawn only on a palette change or a new sun elevation), and the sun's azimuth and
   * elevation in force (degrees).
   */
  readonly atmosphere: {
    passes: number;
    sunAzimuthDeg: number;
    sunElevationDeg: number;
  };
  /**
   * Move the sun to an elevation (degrees above the horizon), keeping its azimuth: the light on
   * every surface, the clouds, the sky and its reflections follow, and the sun's shadow cascades
   * (#55: the Sun follows the Atmosphere, refitting them). Redraws the sky-view table in one
   * pass. For the day cycle's sun and the children that need it in frame (#58 bloom, #62
   * glints).
   */
  setSunElevation(deg: number): void;
  /** Put the hour `t` (0–1) of the way to high summer's in force while riding, as `?sky=` starts at it (render/LiveHour.ts). */
  setHour(t: number): void;
  /** Be on the day's way from its first hour to its second, or between two others of its stations, the sun's bearing on its own (LiveHour.pass), as if it passed. */
  passHour(share: number, sun: number, from?: number, to?: number): void;
  /** The passing day's clock (sim/DayClock.ts), and whether the day passes or a chosen hour is on its way (render/PassingDay.ts). */
  readonly day: Pick<DayClock, 'from' | 'to' | 'share' | 'sun' | 'resting' | 'crossing' | 'restIn'>;
  readonly time: { readonly auto: boolean; readonly switching: boolean };
  /** The season in force, and the way to put any other there, all at once, ready or not (render/LiveSeason.ts). */
  readonly season: Season;
  putSeason(season: Season): void;
  /** The year going by (sim/SeasonClock.ts): whether it does, whether a turn waits for its tunnel, and whether one is under way (LiveSeason.turn). */
  readonly year: { readonly passes: boolean; readonly due: boolean; readonly turning: boolean };
  /** The weather in force (sim/Weather.ts), and the choice behind it. */
  readonly weather: Weather & { readonly choice: WeatherChoice };
  /** Choose a weather, there at once. */
  setWeather(choice: WeatherChoice): void;
  /** Close the sky over this far (0–1), in a view where no time passes. */
  setOvercast(amount: number): void;
  /** The hours put in force since the start, and whether one is still under way. */
  readonly hour: { readonly changes: number; readonly busy: boolean };
  /**
   * Turn the sun to an azimuth (degrees clockwise from straight out of the window towards frame
   * right, +x, the rear of travel; the palette's convention), keeping its elevation: as {@link
   * setSunElevation}, with no pass at all (the sky view is relative to the sun's azimuth). Around
   * 20° puts the default sun's disc in frame.
   */
  setSunAzimuth(deg: number): void;
  /** A texel of the sky-view table as it is stored (bytes, square-root encoded): to hold the pass to its CPU mirror. */
  readSkyView(x: number, y: number): Pixel;
  /**
   * The sky's image-based light (#54; render/light/ibl.ts): where its SH comes from (`gpu`, with
   * a PMREM, or `cpu`), the capture cube's size, the cube faces captured, PMREMs filtered, SH
   * passes drawn and CPU projections since startup, whether a refresh is under way, and the
   * render targets it keeps. Null without one.
   */
  readonly skyLight: SkyLightStats | null;
  /** The line's seed. */
  readonly seed: number;
  /** Chunks built, built now and pooled, per band. */
  readonly world: WorldStats;
  /** The renderer's live GPU resources. */
  readonly memory: { geometries: number; textures: number; programs: number };
  /**
   * The last frame's renderer.info: draw calls, triangles, points and lines over the whole
   * frame (the scene and every pass; the engine resets the counts at frame start), the live
   * geometries, textures and programs, and the render targets the frame drew into.
   */
  readonly renderInfo: RenderInfo;
  /**
   * How frames reach the screen: the path (`hdr` or `direct`), the MSAA samples of the HDR
   * target (0 on `direct`), the tone-mapping operator and the exposure, and the post in force.
   * - `ao` (#57): null without it, else its resolution (fraction of the frame), three's
   *   samples, and its targets' size (px).
   * - `edges` (#56): whether the final pass inks the depth edges.
   * - `bloom` (#58): null without it, else its levels and each level's size (px), largest first.
   * - `shafts` (#58): null without them, else their resolution, taps and targets' size (px), and
   *   as the last frame found the sun: its place in UV (off screen too), how far beyond the
   *   frame's edge (degrees), the weight the final pass adds them at, and whether the pass drew.
   * - `lens` (#58): the vignette and chromatic aberration in force.
   */
  readonly pipeline: {
    path: 'hdr' | 'direct';
    samples: number;
    toneMapping: number;
    exposure: number;
    ao: { resolution: number; directions: number; width: number; height: number } | null;
    edges: boolean;
    bloom: { levels: number; sizes: [number, number][] } | null;
    shafts: {
      resolution: number;
      taps: number;
      width: number;
      height: number;
      sunUv: [number, number];
      outsideDeg: number;
      weight: number;
      drawn: boolean;
    } | null;
    lens: { vignette: boolean; chromaticAberration: boolean } | null;
  };
  /**
   * Quality: the rider's choice (a preset or `auto`), the preset in force, and its pixel ratio
   * cap (the render scale).
   */
  readonly quality: { choice: QualityChoice; preset: QualityPreset; dprCap: number };
  /**
   * Auto quality (#49): whether `auto` is the choice (`on`), the preset it resolves to, its
   * phase (warm-up, measuring, overloaded, headroom, switching) and pending switch, the frame
   * times' source (`gpu` or `raf`), the last measure (ms), how late the frames come on GPU time,
   * the room it has had for a step up, the frames it was read from, and whether it has stepped down or up this session. Null
   * without a quality control.
   */
  readonly autoQuality: (AutoQualityStatus & { on: boolean }) | null;
  /**
   * The sun's shadows (#55): the azimuth and elevation (degrees) its cascades follow (the
   * Atmosphere's, moved by {@link setSunElevation}), its shadow map size (px, 0 without
   * shadows) and its cascades as fitted (view depths, light-space box, texel size, texel-lock
   * period). Null without a sun.
   */
  readonly sun: { azimuthDeg: number; elevationDeg: number; mapSize: number; cascades: CascadeState[] } | null;
  /**
   * Show or hide the sun's cast shadows without changing the preset (the shadow pass still
   * draws; the receivers read every point as lit), and redraw.
   */
  setSunShadows(visible: boolean): void;
  /**
   * Draw the depth edges' lines (#56) or leave them out, on a preset that has them, and redraw; the
   * hulls they stand in for stay hidden either way, so the two frames differ by the lines alone.
   */
  setDepthEdges(visible: boolean): void;
  /**
   * Move the train `metres` further along the line in steps of `step` metres (> 0), swaying,
   * streaming, darkening in tunnels and drawing at each step, as a fast ride would. The feature layers' ride time
   * (LayerFrame.time) advances by each step's length over the current speed, and holds at rest.
   * Afterwards the ride's stop planner is reset (Ride.resetStops), so it plans the first stop
   * beyond the new distance and a train that was braking or stopped departs again. It returns
   * once the GPU has finished the frames it drew.
   */
  fastForward(metres: number, step?: number): void;
  /**
   * Let `seconds` of the feature layers' ride time pass with the train held where it is, and
   * redraw: the water's waves and surf move, and nothing else out of the window does.
   */
  passTime(seconds: number): void;
  /**
   * Run the real simulation for `seconds` in steps of `dt` (0 < dt ≤ MAX_DT_S, the last step
   * shortened to fit): each step advances the ride and then the carriage, sky and world exactly
   * as a frame does, without drawing, so a test sees what a ride of that length does whatever
   * the browser's frame rate. Works while frozen (frames keep showing the stepped state) and
   * holds while paused. Draws one frame at the end, unless `draw` is false (for a caller whose next read
   * draws its own, or that looks at no picture), and returns the ride state at the start and
   * after every step that ends in a new state, with the simulated time (s) at that step's end.
   */
  simulate(seconds: number, dt?: number, draw?: boolean): SimulatedState[];
  /**
   * Where the near band's utility poles are on the canvas, `height` metres up each shaft, as
   * fractions from the top left: every built pole in front of the eye, nearest the middle
   * first (some may be off the canvas or behind the interior).
   */
  nearPoles(height: number): { x: number; y: number }[];
  /**
   * The station name board face nearest the middle of the canvas, as drawn: where its
   * texture's left (u = 0) and right (u = 1) edges fall on its track-facing side (fractions of
   * the canvas width, so `left < right` when it reads the right way round), and its mesh's
   * world-matrix determinant (−1 in the world's mirror image). Null when none is built.
   */
  boardFace(): { left: number; right: number; determinant: number } | null;
  /**
   * Where a point of the world falls on the canvas now, as fractions from the top left, and
   * whether the carriage interior hides it: `distance` along the line (world m), `height` above
   * the ground datum and `lateral` out from the track (m). To find a feature's parts on screen.
   */
  screenPoint(distance: number, height: number, lateral: number): { x: number; y: number; hidden: boolean };
  /** Show or hide the streamed world (to look at the sky alone). */
  setWorldVisible(visible: boolean): void;
  /** Show or hide the carriage (its interior and window frame), to look at the sky unobstructed. */
  setCarriageVisible(visible: boolean): void;
  /** The other train at a passing loop (#177): how it is met at the station last near, and how far ahead of the window its front is (m), null for none. */
  readonly otherTrain: { readonly kind: MeetingKind | null; readonly ahead: number | null };
  /** Hold the other train's front this far ahead of the window along the line (m), whatever its timetable says, or let it go (null), and draw. */
  placeOtherTrain(ahead: number | null): void;
  /** Move the streamed world this far out from the window (m; 0 puts it back), to see the near band as from afar. */
  setWorldBack(metres: number): void;
  /**
   * Show or hide every mesh of the streamed world whose name starts with `prefix` (`houses-`
   * takes the houses and their outlines), until its slot is next built; returns how many. So a
   * test can check its probes see the thing they look for, not what stands behind it.
   */
  setMeshesVisible(prefix: string, visible: boolean): number;
  /**
   * Draw a frame now and read it back as `cols` × `rows` block averages of sRGB bytes,
   * `[r, g, b, …]` row by row from the top left.
   */
  sampleGrid(cols: number, rows: number): number[];
  /**
   * Draw a frame now and digest the whole drawing buffer, with its size: two 32-bit FNV-1a lanes
   * over the buffer's 32-bit words (one of them rotated), each finished with an avalanche step
   * (murmur3's fmix32), as 16 hex digits. Equal frames give equal digests; for a frame that
   * differs, an equal one is a hash collision. For equality checks, not a cryptographic hash.
   */
  frameDigest(): { width: number; height: number; digest: string };
  /** The size of the trees' atlas, and a digest of all its texels, those of the levels drawn from besides. */
  treesDigest(): string;
  /**
   * Paint at once the trees' pictures still to come, a few a frame over the ride's first ones (render/forests.ts):
   * each may shift the edge of one in view, its neighbour in the atlas, by a level.
   */
  paintTrees(): void;
  /** How many of the trees' pictures are still to come. */
  readonly treesLeft: number;
  /**
   * The line's next feature of a kind for this seed (world/line.ts, nextFeature): the first that
   * starts at or after `from` (m), as plain data (world distances), or null when none comes
   * within 1000 segments. Freeze there (`?freeze=`) to look at a feature without hard-coding a
   * distance per seed.
   */
  nextFeature(kind: FeatureKind, from: number): LineFeature | null;
  /** The biome weights at a distance along the line (m) for this seed (world/biomes.ts). */
  biomeAt(distance: number): BiomeWeights;
}

/** A cloud billboard on the canvas (see {@link DebugHandle.cloudBoxes}). */
export interface CloudBox {
  readonly kind: string;
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  readonly baseY: number;
}

/** renderer.info over one frame (see {@link DebugHandle.renderInfo}). */
export interface RenderInfo {
  readonly calls: number;
  readonly triangles: number;
  readonly points: number;
  readonly lines: number;
  readonly geometries: number;
  readonly textures: number;
  readonly programs: number;
  /**
   * The distinct render targets the frame drew into: shadow maps, the HDR scene target and any
   * pass's own; not the canvas, and not a target drawn once outside the frame (the glass
   * reflection's bake).
   */
  readonly renderTargets: number;
  /** The draw calls of the sun's shadow pass, among `calls` (every cascade's casters; 0 without shadows). */
  readonly shadowCalls: number;
  /**
   * The triangles of the grass and rice (#64; meshes named `grass`), among `triangles`: the
   * budgets hold them to their own allowance, apart from the rest of the frame's.
   */
  readonly grassTriangles: number;
  /**
   * The triangles of the trees (#97; meshes named `trees-<kind>`), among `triangles`, every
   * pass's (the sun's shadow pass redraws them): the budgets hold them to their own allowance,
   * apart from the rest of the frame's, as the grass's.
   */
  readonly treeTriangles: number;
}

/** {@link DebugHandle.probeSurface}'s texels, as linear bytes. */
export interface SurfaceProbe {
  readonly lit: Pixel;
  readonly shadow: Pixel;
  readonly specular: Pixel;
  readonly background: Pixel;
  readonly shadowFlatSky: Pixel;
  readonly patches: readonly SurfacePatchProbe[];
}

/** A flat patch of a surface, as the GPU drew it and as the CPU mirror shades it (linear bytes). */
export interface SurfacePatchProbe {
  readonly name: string;
  readonly drawn: Pixel;
  readonly mirrored: Pixel;
}

/** The ride at one moment of {@link DebugHandle.simulate}. */
export interface SimulatedState {
  /** Simulated time since the call (s). */
  readonly time: number;
  readonly state: RideState;
  readonly distance: number;
  readonly speed: number;
}

export const DEBUG_HANDLE_KEY = '__windowSeat';

declare global {
  interface Window {
    __windowSeat?: DebugHandle;
  }
}

export function installDebugHandle(
  engine: Engine,
  sky: Sky,
  carriage: Carriage,
  look: Look,
  textures: BakedTextures,
  world: World,
  meeting: MeetingWatch,
  reducedMotion: () => boolean = () => false,
  tunnels?: Pick<TunnelView, 'update'>,
  quality?: { readonly choice: QualityChoice },
  autoQuality?: () => AutoQualityStatus & { on: boolean },
  atmosphere?: Atmosphere,
  sun?: Sun,
  skyLight?: SkyLight,
  hour?: LiveHour,
  hourAt?: (t: number) => Hour,
  clock?: DayClock,
  day?: PassingDay,
  season?: LiveSeason,
  year?: SeasonClock,
  weather?: WeatherClock,
  posters?: Posters,
  fronts?: Fronts,
): void {
  const frameTargets = trackFrameTargets(engine.renderer);
  const shadowCalls = trackShadowCalls(engine.renderer);
  const grassTriangles = trackTriangles(engine.renderer, (name) => name === 'grass');
  const treeTriangles = trackTriangles(engine.renderer, (name) => name.startsWith('trees-'));
  // `?measure` times the loop as visitors have it.
  if (!isGpuTimerEnabled(window.location.search, MEASURE_FLAG)) paceByTheGpu(engine);
  // Frozen, with getters, so tests read live values but cannot change anything.
  const handle: DebugHandle = Object.freeze({
    webgl2: engine.webgl2,
    get cameraAspect() {
      return engine.camera.aspect;
    },
    get width() {
      return engine.renderer.domElement.clientWidth;
    },
    get height() {
      return engine.renderer.domElement.clientHeight;
    },
    get pixelRatio() {
      return engine.renderer.getPixelRatio();
    },
    get frames() {
      return engine.frames;
    },
    get clouds() {
      return sky.billboards().length;
    },
    get cloudsInView() {
      const camera = engine.camera;
      camera.updateMatrixWorld();
      const frustum = new Frustum().setFromProjectionMatrix(
        new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      );
      return sky.billboards().filter((cloud) => frustum.intersectsSphere(cloud.bounds)).length;
    },
    cloudBoxes() {
      const camera = engine.camera;
      camera.updateMatrixWorld();
      const frustum = new Frustum().setFromProjectionMatrix(
        new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      );
      const eye = camera.getWorldPosition(new Vector3());
      const toCanvas = (p: Vector3): { x: number; y: number } => {
        const ndc = p.clone().project(camera);
        return { x: (ndc.x + 1) / 2, y: (1 - ndc.y) / 2 };
      };
      return sky
        .billboards()
        .filter((cloud) => frustum.intersectsSphere(cloud.bounds))
        .map((cloud) => {
          // Upright, facing the camera across: its right edge is along the horizontal normal.
          const facing = new Vector3(eye.x - cloud.centre.x, 0, eye.z - cloud.centre.z).normalize();
          const right = new Vector3(facing.z, 0, -facing.x).multiplyScalar(cloud.width / 2);
          const up = new Vector3(0, cloud.height / 2, 0);
          const corners = [
            toCanvas(cloud.centre.clone().sub(right).add(up)),
            toCanvas(cloud.centre.clone().add(right).add(up)),
            toCanvas(cloud.centre.clone().sub(right).sub(up)),
            toCanvas(cloud.centre.clone().add(right).sub(up)),
          ];
          const base = toCanvas(new Vector3(cloud.centre.x, cloud.baseY, cloud.centre.z));
          return {
            kind: cloud.kind,
            x0: Math.min(...corners.map((c) => c.x)),
            x1: Math.max(...corners.map((c) => c.x)),
            y0: Math.min(...corners.map((c) => c.y)),
            y1: Math.max(...corners.map((c) => c.y)),
            baseY: base.y,
          };
        })
        .sort((a, b) => Math.hypot((a.x0 + a.x1) / 2 - 0.5, (a.y0 + a.y1) / 2 - 0.5) - Math.hypot((b.x0 + b.x1) / 2 - 0.5, (b.y0 + b.y1) / 2 - 0.5));
    },
    setCloudsVisible(visible: boolean) {
      sky.clouds.visible = visible;
      engine.redraw();
    },
    setHazeVisible(visible: boolean) {
      look.uniforms.uFogMax.value = visible ? look.palette.fogMax : 0;
      look.uniforms.uMist.value.x = visible ? look.palette.mist : 0;
      engine.redraw();
    },
    setLandInWater(visible: boolean) {
      world.showLandInWater(visible);
      engine.redraw();
    },
    setGradeVisible(visible: boolean) {
      engine.setGrade(visible ? look.palette : IDENTITY_GRADE);
    },
    dropEffect(effect: 'ao' | 'bloom' | 'shafts') {
      const { post } = engine;
      if (!post?.[effect]) throw new Error(`no ${effect} to take away`);
      if (effect === 'ao') post.setAo(null);
      else if (effect === 'bloom') post.setBloom(null);
      else post.setShafts(null);
      // The final pass keeps every variant it was drawn with, till it is let go.
      post.finalPass.material.dispose();
      engine.compile();
      engine.redraw();
    },
    setToneMapping(name: ToneMappingName) {
      engine.renderer.toneMapping = threeToneMapping(name);
      engine.compile();
      engine.redraw();
    },
    get gradeLut() {
      return { bakes: engine.gradeLut?.bakes ?? 0, bakeMs: engine.gradeLut?.bakeMs ?? 0 };
    },
    get bakes() {
      return bakeCount();
    },
    get bakeTimes() {
      return bakeTimes();
    },
    get posters() {
      return { printed: posters?.printed ?? false, ready: posters?.ready ?? false, texels: posters?.hungTexels ?? 0, season: posters?.hungSeason ?? '', sheets: posters?.sheets ?? [] };
    },
    get fronts() {
      return { printed: fronts?.printed ?? false };
    },
    get distance() {
      return engine.ride.distance;
    },
    get speed() {
      return engine.ride.speed;
    },
    get paused() {
      return engine.ride.paused;
    },
    get targetSpeed() {
      return engine.targetSpeed;
    },
    get rideState() {
      return engine.rideState;
    },
    get dwellRemaining() {
      return engine.ride.dwellRemaining;
    },
    get nextStop() {
      const plan = engine.ride.plannedStop;
      return plan && { start: plan.start, end: plan.end, stop: plan.stop };
    },
    get sway() {
      return engine.sway;
    },
    get roll() {
      return carriage.pose.roll;
    },
    get heave() {
      return carriage.pose.heave;
    },
    get nod() {
      return carriage.pose.nod;
    },
    get strapSwing() {
      return Math.max(...carriage.swings.map((s) => Math.max(Math.abs(s.across), Math.abs(s.along))));
    },
    get horizonY() {
      const camera = engine.camera;
      camera.updateMatrixWorld();
      const eye = camera.getWorldPosition(new Vector3());
      const p = eye.add(new Vector3(0, 0, -1000)).project(camera);
      return (1 - p.y) / 2;
    },
    get motion() {
      return { reduced: reducedMotion(), sway: engine.sway, nearDensity: world.poleDensity };
    },
    probeSurface() {
      return probeSurface(engine, look, textures);
    },
    probeSky(pitchDeg: number, yawDeg: number) {
      return probeSky(engine, sky, pitchDeg, yawDeg);
    },
    get atmosphere() {
      return {
        passes: atmosphere?.passes ?? 0,
        sunAzimuthDeg: atmosphere?.sunAzimuthDeg ?? look.palette.sunAzimuthDeg,
        sunElevationDeg: atmosphere?.sunElevationDeg ?? look.palette.sunElevationDeg,
      };
    },
    setSunElevation(deg: number) {
      if (!atmosphere) throw new Error('no atmosphere');
      atmosphere.setSun(atmosphere.sunAzimuthDeg, deg);
    },
    setHour(t: number) {
      if (!hour || !hourAt) throw new Error('no hour');
      hour.put(hourAt(t));
    },
    passHour(share: number, sun: number, from = 0, to = 1) {
      if (!day) throw new Error('no day');
      hour?.pass(day.hours[from]!, day.hours[to]!, share, sun);
    },
    get day() {
      if (!clock) throw new Error('no clock');
      return clock;
    },
    get time() {
      return { auto: day?.auto ?? false, switching: day?.switching ?? false };
    },
    get season() {
      return look.season;
    },
    putSeason(to: Season) {
      season?.put(to);
    },
    get year() {
      return { passes: year?.passes ?? false, due: year?.due ?? false, turning: season?.turning ?? false };
    },
    get weather() {
      if (!weather) throw new Error('no weather');
      const { overcast, rain, wet, opening, tear, choice } = weather;
      return { overcast, rain, wet, opening, tear, choice };
    },
    setWeather(choice: WeatherChoice) {
      if (!weather) throw new Error('no weather');
      weather.choice = choice;
      weather.settle();
      hour?.overcast(weather.overcast);
      engine.redraw();
    },
    setOvercast(amount: number) {
      if (!weather) throw new Error('no weather');
      weather.overcast = amount;
      hour?.overcast(amount);
    },
    get hour() {
      return { changes: hour?.changes ?? 0, busy: hour?.busy ?? false };
    },
    setSunAzimuth(deg: number) {
      if (!atmosphere) throw new Error('no atmosphere');
      atmosphere.setSun(deg, atmosphere.sunElevationDeg);
    },
    readSkyView(x: number, y: number) {
      const table = atmosphere?.skyView;
      if (!table) throw new Error('no sky-view table');
      const texel = new Uint8Array(4);
      engine.renderer.readRenderTargetPixels(table, x, y, 1, 1, texel);
      return [...texel] as Pixel;
    },
    get skyLight() {
      return skyLight?.stats ?? null;
    },
    seed: world.seed,
    get world() {
      return world.stats;
    },
    get memory() {
      const { memory, programs } = engine.renderer.info;
      return { geometries: memory.geometries, textures: memory.textures, programs: programs?.length ?? 0 };
    },
    get renderInfo() {
      const { render, memory, programs } = engine.renderer.info;
      return {
        calls: render.calls,
        triangles: render.triangles,
        points: render.points,
        lines: render.lines,
        geometries: memory.geometries,
        textures: memory.textures,
        programs: programs?.length ?? 0,
        renderTargets: frameTargets.size,
        shadowCalls: shadowCalls(),
        grassTriangles: grassTriangles(),
        treeTriangles: treeTriangles(),
      };
    },
    get pipeline() {
      return {
        path: engine.renderPath,
        samples: engine.post?.sceneTarget.samples ?? 0,
        toneMapping: engine.renderer.toneMapping,
        exposure: engine.renderer.toneMappingExposure,
        ao: aoState(engine),
        edges: engine.post?.finalPass.edgesOn ?? false,
        bloom: bloomState(engine),
        shafts: shaftsState(engine),
        lens: lensState(engine),
      };
    },
    get quality() {
      const preset = engine.quality;
      return { choice: quality?.choice ?? preset, preset, dprCap: PRESETS[preset].dprCap };
    },
    get autoQuality() {
      return autoQuality?.() ?? null;
    },
    get sun() {
      return sun
        ? {
            azimuthDeg: sun.azimuthDeg,
            elevationDeg: sun.elevationDeg,
            mapSize: sun.shadows.cascades > 0 ? sun.shadows.mapSize : 0,
            cascades: sun.cascades.map((c) => ({ ...c, box: { ...c.box }, texel: { ...c.texel } })),
          }
        : null;
    },
    setSunShadows(visible: boolean) {
      sun?.setShadowIntensity(visible ? 1 : 0);
      engine.redraw();
    },
    setDepthEdges(visible: boolean) {
      engine.post?.setEdges(visible && PRESETS[engine.quality].depthEdges);
      engine.redraw();
    },
    fastForward(metres: number, step = 50) {
      if (!(step > 0) || !Number.isFinite(step)) throw new RangeError(`fastForward step must be a positive number: ${step}`);
      if (!Number.isFinite(metres)) throw new RangeError(`fastForward distance must be finite: ${metres}`);
      const { renderer, ride } = engine;
      for (let moved = 0; moved < metres; moved += step) {
        const d = Math.min(step, metres - moved);
        ride.distance += d;
        carriage.update(ride.distance, ride.speed, engine.sway);
        // Feature layers' ride time runs on as the step would take at the current speed
        // (and holds when the train is at rest).
        world.update(ride.distance, ride.speed > 0 ? d / ride.speed : 0);
        tunnels?.update(ride.distance);
        engine.renderFrame();
      }
      // Wait for the GPU to finish the frames just drawn (a 1-px read back), so no backlog of
      // software-rendered frames outlives the call.
      if (metres > 0) {
        const gl = renderer.getContext();
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      }
      // The jump went round the ride's update: plan afresh from the new distance.
      if (metres > 0) ride.resetStops();
    },
    passTime(seconds: number) {
      if (!(seconds >= 0) || !Number.isFinite(seconds)) throw new RangeError(`passTime must be finite and >= 0: ${seconds}`);
      world.update(engine.ride.distance, seconds);
      engine.renderFrame();
    },
    simulate(seconds: number, dt = 1 / 60, draw = true) {
      if (!(dt > 0) || dt > MAX_DT_S) throw new RangeError(`simulate dt must be in (0, ${MAX_DT_S}]: ${dt}`);
      if (!(seconds >= 0) || !Number.isFinite(seconds)) throw new RangeError(`simulate time must be finite and >= 0: ${seconds}`);
      const { ride } = engine;
      const at = (time: number): SimulatedState => ({ time, state: ride.state, distance: ride.distance, speed: ride.speed });
      const changes = [at(0)];
      const steps = Math.ceil(seconds / dt - 1e-9);
      for (let i = 0; i < steps; i++) {
        const step = Math.min(dt, seconds - i * dt);
        if (!(step > 0)) break;
        const before = ride.state;
        engine.advance(step);
        if (ride.state !== before) changes.push(at(Math.min(seconds, (i + 1) * dt)));
      }
      if (draw) engine.renderFrame();
      return changes;
    },
    nearPoles(height: number) {
      const camera = engine.camera;
      camera.updateMatrixWorld();
      world.object.updateMatrixWorld(true);
      const m = new Matrix4();
      const out: { x: number; y: number }[] = [];
      for (const slot of world.near.slots) {
        if (!slot.group.visible) continue;
        for (let i = 0; i < slot.poles.count; i++) {
          slot.poles.getMatrixAt(i, m);
          const p = new Vector3().setFromMatrixPosition(m);
          p.y += height;
          p.applyMatrix4(slot.group.matrixWorld).project(camera);
          if (p.z < -1 || p.z > 1) continue;
          out.push({ x: (p.x + 1) / 2, y: (1 - p.y) / 2 });
        }
      }
      return out.sort((a, b) => Math.abs(a.x - 0.5) - Math.abs(b.x - 0.5));
    },
    boardFace() {
      const camera = engine.camera;
      camera.updateMatrixWorld();
      world.object.updateMatrixWorld(true);
      const instance = new Matrix4();
      const p = new Vector3();
      let best: { left: number; right: number; determinant: number } | null = null;
      world.object.traverse((o) => {
        if (!(o instanceof InstancedMesh) || !/^name-boards-\d+$/.test(o.name) || o.count === 0 || !o.parent?.visible) return;
        const position = o.geometry.getAttribute('position');
        const normal = o.geometry.getAttribute('normal');
        const uv = o.geometry.getAttribute('uv');
        for (let k = 0; k < o.count; k++) {
          o.getMatrixAt(k, instance);
          const edge = [0, 0];
          const n = [0, 0];
          for (let i = 0; i < position.count; i++) {
            if (normal.getZ(i) !== 1) continue;
            p.fromBufferAttribute(position, i).applyMatrix4(instance).applyMatrix4(o.matrixWorld).project(camera);
            const side = uv.getX(i) < 0.5 ? 0 : 1;
            edge[side]! += (p.x + 1) / 2;
            n[side]!++;
          }
          const face = { left: edge[0]! / n[0]!, right: edge[1]! / n[1]!, determinant: o.matrixWorld.determinant() };
          const mid = (face.left + face.right) / 2;
          if (!best || Math.abs(mid - 0.5) < Math.abs((best.left + best.right) / 2 - 0.5)) best = face;
        }
      });
      return best;
    },
    screenPoint(distance: number, height: number, lateral: number) {
      const camera = engine.camera;
      camera.updateMatrixWorld();
      carriage.object.updateMatrixWorld(true);
      world.object.updateMatrixWorld(true);
      const p = world.object.localToWorld(new Vector3(distance - engine.ride.distance, height, -lateral));
      const eye = camera.getWorldPosition(new Vector3());
      const toPoint = p.clone().sub(eye);
      const ray = new Raycaster(eye, toPoint.clone().normalize(), 0, toPoint.length());
      const hidden = ray.intersectObject(carriage.interior, true).length > 0;
      const q = p.project(camera);
      return { x: (q.x + 1) / 2, y: (1 - q.y) / 2, hidden };
    },
    setWorldVisible(visible: boolean) {
      world.object.visible = visible;
    },
    setCarriageVisible(visible: boolean) {
      carriage.object.visible = visible;
    },
    get otherTrain() {
      return { kind: meeting.meeting?.kind ?? null, ahead: meeting.front === null ? null : meeting.front - engine.ride.distance };
    },
    placeOtherTrain(ahead: number | null) {
      meeting.held = ahead === null ? null : engine.ride.distance + ahead;
      engine.advance(0);
      engine.renderFrame();
    },
    setWorldBack(metres: number) {
      world.object.position.z = -CAMERA_ACROSS_AISLE - metres;
      world.object.updateMatrixWorld(true);
    },
    setMeshesVisible(prefix: string, visible: boolean) {
      let n = 0;
      world.object.traverse((o) => {
        if (!(o instanceof Mesh) || !o.name.startsWith(prefix)) return;
        o.visible = visible;
        n++;
      });
      return n;
    },
    sampleGrid(cols: number, rows: number): number[] {
      engine.renderFrame();
      const gl = engine.renderer.getContext();
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const data = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
      const out: number[] = [];
      for (let r = 0; r < rows; r++) {
        // Rows are read bottom first; report them top first.
        const y0 = Math.floor(((rows - 1 - r) * h) / rows);
        const y1 = Math.floor(((rows - r) * h) / rows);
        for (let c = 0; c < cols; c++) {
          const x0 = Math.floor((c * w) / cols);
          const x1 = Math.floor(((c + 1) * w) / cols);
          const sum = [0, 0, 0];
          for (let y = y0; y < y1; y++) {
            for (let x = x0; x < x1; x++) {
              const i = (y * w + x) * 4;
              sum[0] = (sum[0] ?? 0) + (data[i] ?? 0);
              sum[1] = (sum[1] ?? 0) + (data[i + 1] ?? 0);
              sum[2] = (sum[2] ?? 0) + (data[i + 2] ?? 0);
            }
          }
          const n = Math.max((x1 - x0) * (y1 - y0), 1);
          out.push((sum[0] ?? 0) / n, (sum[1] ?? 0) / n, (sum[2] ?? 0) / n);
        }
      }
      return out;
    },
    get treesLeft() {
      return treePainter(look).unpainted;
    },
    paintTrees() {
      const painter = treePainter(look);
      painter.paint([...painter.pictures.keys()]);
    },
    treesDigest() {
      const atlas = treePainter(look).texture.value!.renderTarget as WebGLRenderTarget;
      const gl = engine.renderer.getContext();
      let digests = '';
      for (let level = 0; level < ATLAS_LEVELS; level++) {
        const [w, h] = [atlas.width >> level, atlas.height >> level];
        const data = new Uint8Array(w * h * 4);
        // They are painted one by one, each with a framebuffer of its own.
        engine.renderer.setRenderTarget(atlas, 0, level);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
        digests += ` ${digestOf(data)}`;
      }
      engine.renderer.setRenderTarget(null);
      return `${atlas.width}x${atlas.height}${digests}`;
    },
    frameDigest() {
      engine.renderFrame();
      const gl = engine.renderer.getContext();
      const width = gl.drawingBufferWidth;
      const height = gl.drawingBufferHeight;
      const data = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data);
      return { width, height, digest: digestOf(data) };
    },
    nextFeature(kind: FeatureKind, from: number) {
      if (!FEATURE_KINDS.includes(kind)) throw new RangeError(`no feature kind ${kind}`);
      const feature = nextFeature(world.seed, kind, from);
      return feature && { ...feature };
    },
    biomeAt(distance: number) {
      return biomeWeights(world.seed, distance);
    },
    readPixel(x: number, y: number): Pixel {
      return readPixels(engine, [[x, y]])[0] ?? [0, 0, 0, 0];
    },
    readPixels(points: readonly (readonly [number, number])[]): Pixel[] {
      return readPixels(engine, points);
    },
  });
  Object.defineProperty(window, DEBUG_HANDLE_KEY, {
    value: handle,
    writable: false,
    configurable: false,
  });
}

/** A digest of pixels: frameDigest's. */
function digestOf(data: Uint8Array): string {
  // FNV-1a over 32-bit words in two lanes (different seeds, the second word rotated), each
  // avalanched at the end so a difference in any byte reaches every bit of the digest.
  const words = new Uint32Array(data.buffer);
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < words.length; i++) {
    const w = words[i] ?? 0;
    a = Math.imul(a ^ w, 0x01000193) >>> 0;
    b = Math.imul(b ^ ((w << 7) | (w >>> 25)), 0x01000193) >>> 0;
  }
  const fmix = (h: number): number => {
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return (h ^ (h >>> 16)) >>> 0;
  };
  const hex = (h: number): string => fmix(h).toString(16).padStart(8, '0');
  return hex(a) + hex(b);
}

function readPixels(engine: Engine, points: readonly (readonly [number, number])[]): Pixel[] {
  engine.renderFrame();
  if (points.length === 0) return [];
  const gl = engine.renderer.getContext();
  const at = points.map(([x, y]) => [
    Math.min(Math.floor(x * gl.drawingBufferWidth), gl.drawingBufferWidth - 1),
    Math.min(Math.floor((1 - y) * gl.drawingBufferHeight), gl.drawingBufferHeight - 1),
  ] as const);
  // One read of the box round them all: a read each is a round trip to the GPU process, and the
  // tests read thousands of points a frame.
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of at) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  const width = x1 - x0 + 1;
  const data = new Uint8Array(width * (y1 - y0 + 1) * 4);
  gl.readPixels(x0, y0, width, y1 - y0 + 1, gl.RGBA, gl.UNSIGNED_BYTE, data);
  return at.map(([x, y]) => {
    const i = ((y - y0) * width + x - x0) * 4;
    return [data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0, data[i + 3] ?? 0];
  });
}

/** The AO in force, for {@link DebugHandle.pipeline}. */
function aoState(engine: Engine): DebugHandle['pipeline']['ao'] {
  const pass = engine.post?.ao;
  if (!pass) return null;
  const { resolution, directions } = pass.aoSettings;
  return { resolution, directions, width: pass.gtao.width, height: pass.gtao.height };
}

/** The bloom in force, for {@link DebugHandle.pipeline}. */
function bloomState(engine: Engine): DebugHandle['pipeline']['bloom'] {
  const pass = engine.post?.bloom;
  if (!pass) return null;
  return { levels: pass.bloomSettings.levels, sizes: pass.targets.map((t) => [t.width, t.height]) };
}

/** The sun shafts in force, for {@link DebugHandle.pipeline}. */
function shaftsState(engine: Engine): DebugHandle['pipeline']['shafts'] {
  const pass = engine.post?.shafts;
  if (!pass) return null;
  const { resolution, taps } = pass.shaftSettings;
  const [mask] = pass.targets;
  const sun = pass.sunState;
  return {
    resolution,
    taps,
    width: mask?.width ?? 0,
    height: mask?.height ?? 0,
    sunUv: [sun.uv.x, sun.uv.y],
    outsideDeg: sun.outsideDeg,
    weight: pass.weight,
    drawn: pass.drawn,
  };
}

/** The lens in force (null off the HDR path), for {@link DebugHandle.pipeline}. */
function lensState(engine: Engine): DebugHandle['pipeline']['lens'] {
  const final = engine.post?.finalPass;
  if (!final) return null;
  return { ...final.lens };
}

/**
 * The page's animation frames come once the GPU has drawn the last one, as a display's do where the GPU is what is slow.
 * Software WebGL draws a few a second, and Chromium's headless shell goes on asking for sixty: undrawn, they queued up, and
 * whatever read the picture next waited for them all, or the next test's page did, 20 to 45 s of it on CI.
 *
 * The first three come as they are asked for: the very first can take a slow machine many seconds, and is not what a wait
 * for the ride to have started measures. Nor is what is drawn outside of them waited for: a test
 * draws that, and reads it itself.
 */
export function paceByTheGpu(engine: Pick<Engine, 'renderer' | 'renderFrame'>): void {
  const { requestAnimationFrame: ask, cancelAnimationFrame: cancel } = window;
  const gl = engine.renderer.getContext() as WebGL2RenderingContext;
  let last: WebGLSync | null = null;
  let starting = 3;
  let inTurn = false;
  // Asked once a refresh: what one of its callbacks draws puts none of the others off.
  let [refresh, ready] = [-1, true];
  const drawnBy = (now: number): boolean => {
    if (now === refresh) return ready;
    refresh = now;
    ready = !last || gl.getSyncParameter(last, gl.SYNC_STATUS) === gl.SIGNALED;
    if (!ready) return false;
    gl.deleteSync(last);
    last = null;
    return true;
  };
  // A lost context takes the mark with it.
  engine.renderer.domElement.addEventListener('webglcontextlost', () => (last = null));
  const renderFrame = engine.renderFrame.bind(engine);
  engine.renderFrame = () => {
    renderFrame();
    if (!inTurn || (starting > 1 && starting--)) return;
    gl.deleteSync(last);
    last = gl.isContextLost() ? null : gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
  };
  // A callback put off keeps the number it was first given, by which it is cancelled.
  const putOff = new Map<number, number>();
  window.requestAnimationFrame = (callback) => {
    const turn = (now: number): void => {
      if (!drawnBy(now)) return void putOff.set(id, ask.call(window, turn));
      putOff.delete(id);
      inTurn = true;
      try {
        callback(now);
      } finally {
        inTurn = false;
      }
    };
    const id = ask.call(window, turn);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    cancel.call(window, putOff.get(id) ?? id);
    putOff.delete(id);
  };
}

/**
 * The render targets bound since the renderer's counts were last reset (Engine.renderFrame
 * resets them at frame start, as renderer.info.autoReset is off): a frame's targets, whichever
 * pass binds them (three's shadow maps bind theirs through the same call). Wraps the renderer's
 * own methods, in the e2e build only.
 */
function trackFrameTargets(renderer: WebGLRenderer): ReadonlySet<object> {
  const drawn = new Set<object>();
  const setRenderTarget = renderer.setRenderTarget.bind(renderer);
  renderer.setRenderTarget = (target, activeCubeFace, activeMipmapLevel) => {
    if (target) drawn.add(target);
    setRenderTarget(target, activeCubeFace, activeMipmapLevel);
  };
  const info = renderer.info;
  const reset = info.reset.bind(info);
  info.reset = () => {
    drawn.clear();
    reset();
  };
  return drawn;
}

/**
 * The draw calls of the renderer's shadow pass since the counts were last reset (with them, as
 * {@link trackFrameTargets} resets): wraps the shadow map's render, in the e2e build only.
 */
function trackShadowCalls(renderer: WebGLRenderer): () => number {
  let calls = 0;
  const shadowMap = renderer.shadowMap;
  const render = shadowMap.render.bind(shadowMap);
  shadowMap.render = (lights, scene, camera) => {
    const before = renderer.info.render.calls;
    render(lights, scene, camera);
    calls += renderer.info.render.calls - before;
  };
  const info = renderer.info;
  const reset = info.reset.bind(info);
  info.reset = () => {
    calls = 0;
    reset();
  };
  return () => calls;
}

/** The triangles drawn by meshes whose names `match` since renderer.info's last reset (each frame). */
function trackTriangles(renderer: WebGLRenderer, match: (name: string) => boolean): () => number {
  let triangles = 0;
  const draw = renderer.renderBufferDirect.bind(renderer);
  renderer.renderBufferDirect = (camera, scene, geometry, material, object, group) => {
    const before = renderer.info.render.triangles;
    draw(camera, scene, geometry, material, object, group);
    if (match(object.name)) triangles += renderer.info.render.triangles - before;
  };
  const info = renderer.info;
  const reset = info.reset.bind(info);
  info.reset = () => {
    triangles = 0;
    reset();
  };
  return () => triangles;
}

function probeSurface(engine: Engine, look: Look, textures: BakedTextures): SurfaceProbe {
  const size = 64;
  const scene = new Scene();
  // A smooth plastic in its own flat colour, so the sun's highlight stands out of the lit band.
  const sphere = new Mesh(new SphereGeometry(1, 64, 32), createSurfaceMaterial(look, 'plastic'));
  const outlineMaterial = createOutlineMaterial(look, ALBEDO.woodGrain[3]);
  const boxes = new InstancedMesh(
    new BoxGeometry(0.2, 0.2, 0.2),
    createSurfaceMaterial(look, 'wood', { color: NEUTRAL_ALBEDO, map: textures.woodGrain }),
    2,
  );
  const behind = new Group();
  behind.position.set(0, 0, -4);
  behind.add(boxes, createOutline(boxes, outlineMaterial));
  scene.add(sphere, createOutline(sphere, outlineMaterial), behind);

  // Look at the sphere side-on to the sun, so the terminator crosses the middle of the view.
  const sun = look.uniforms.uSunDir.value;
  const side = new Vector3(0, 1, 0).cross(sun).normalize();
  const camera = new PerspectiveCamera(30, 1, 0.1, 100);
  camera.position.copy(side).multiplyScalar(6);
  camera.up.set(0, 1, 0);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();

  // Screen points 0.6 of the radius from the centre, towards and away from the sun: N·L ≈ ±0.6.
  const texel = (p: Vector3): [number, number] => {
    p.project(camera);
    return [Math.floor(((p.x + 1) / 2) * size), Math.floor(((p.y + 1) / 2) * size)];
  };
  const at = (sign: number): [number, number] => texel(sun.clone().projectOnPlane(side).normalize().multiplyScalar(0.6 * sign));
  // The mirror highlight: the point of the unit sphere whose normal is halfway between the sun
  // and the eye (the eye looks along -side, from far enough that the view direction is ~side).
  const highlight = texel(sun.clone().add(side).normalize());

  const target = new WebGLRenderTarget(size, size);
  const { renderer } = engine;
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  renderer.render(scene, camera);
  const read = ([x, y]: [number, number]): Pixel => {
    const out = new Uint8Array(4);
    renderer.readRenderTargetPixels(target, x, y, 1, 1, out);
    return [out[0] ?? 0, out[1] ?? 0, out[2] ?? 0, out[3] ?? 0];
  };
  const sphereTexels = { lit: read(at(1)), shadow: read(at(-1)), specular: read(highlight), background: read([0, 0]) };
  // The same with the sky light flat: this material's own SH uniforms, 1 in every direction.
  const flat = flatSkyLightSh();
  const flatMap = new DataTexture(new Float32Array(SH_COEFFICIENTS * 4), SH_COEFFICIENTS, 1, RGBAFormat, FloatType);
  for (let k = 0; k < SH_COEFFICIENTS; k++) flatMap.image.data!.set(flat.subarray(k * 3, k * 3 + 3), k * 4);
  flatMap.needsUpdate = true;
  const flatMaterial = createSurfaceMaterial(look, 'plastic');
  flatMaterial.uniforms.uSkySh = { value: Array.from({ length: SH_COEFFICIENTS }, (_, k) => new Vector3().fromArray(flat, k * 3)) };
  flatMaterial.uniforms.uSkyShMap = { value: flatMap };
  const litMaterial = sphere.material;
  sphere.material = flatMaterial;
  renderer.render(scene, camera);
  const shadowFlatSky = read(at(-1));
  sphere.material = litMaterial;
  flatMaterial.dispose();
  flatMap.dispose();
  renderer.setRenderTarget(previous);

  target.dispose();
  disposeScene(scene);
  return { ...sphereTexels, shadowFlatSky, patches: probePatches(engine, look) };
}

function disposeScene(scene: Scene): void {
  scene.traverse((object) => {
    if (object instanceof Mesh) {
      object.geometry.dispose();
      (object.material as { dispose(): void }).dispose();
    }
  });
}

/**
 * Flat patches of the carriage's stainless and moquette, drawn by the family's own shader (the
 * carriage adds its room's light: render/light/cabin.ts) in the ceiling lights (their
 * direction and colours, so their environment term is the room that light fills on
 * every preset, which the CPU mirror has), each drawn alone and read at the middle texel of an
 * odd-sized target: there the eye's ray meets the patch at the origin, so N·L, N·V and V·L are
 * known exactly and the CPU mirror can shade the same point.
 */
function probePatches(engine: Engine, look: Look): SurfacePatchProbe[] {
  const light = new Vector3(...INTERIOR_LIGHT_DIRECTION).normalize();
  const lit = { light, lightColors: createLightColors(look.palette.cabinLit, look.palette.cabinShade, look.palette.cabinAmbient) };
  const up = new Vector3(0, 1, 0);
  // Stainless faces halfway between the light and up. Its eye is off the mirror direction by
  // 24°, where the GGX lobe is about 1.6, so the stepped highlight is on (and would be off at
  // half the visibility), and by 40° (lobe about 0.5: no highlight; the diffuse, which the
  // metalness darkens, and the environment).
  const normal = light.clone().add(up).normalize();
  const mirror = normal.clone().multiplyScalar(2 * normal.dot(light)).sub(light);
  const axis = normal.clone().cross(mirror).normalize();
  const offMirror = (degrees: number): Vector3 => mirror.clone().applyAxisAngle(axis, (degrees * Math.PI) / 180);
  // The moquette backlit: the eye nearly against the light (V·L −0.9) and the normal just past
  // halfway between them, towards the light, so Fresnel nears the grazing reflectance that its
  // low f0 caps (Filament's f90 under 1).
  const across = light.clone().cross(up).normalize();
  const back = light.clone().multiplyScalar(-0.9).addScaledVector(across, Math.sqrt(1 - 0.9 * 0.9));
  const backNormal = light.clone().add(back).normalize().addScaledVector(light.clone().sub(back), 0.05).normalize();

  const materials = {
    // Flat, without their baked maps: the mirror shades a point of known geometry.
    stainless: createSurfaceMaterial(look, 'stainless', { ...lit, color: CARRIAGE.stainless, flat: true }),
    moquette: createSurfaceMaterial(look, 'moquette', { ...lit, color: CARRIAGE.seatBack, flat: true }),
  };
  const patches: { name: string; surface: keyof typeof materials; color: number; normal: Vector3; view: Vector3 }[] = [
    { name: 'stainless highlight', surface: 'stainless', color: CARRIAGE.stainless, normal, view: offMirror(24) },
    { name: 'stainless', surface: 'stainless', color: CARRIAGE.stainless, normal, view: offMirror(40) },
    { name: 'moquette backlit', surface: 'moquette', color: CARRIAGE.seatBack, normal: backNormal, view: back },
  ];

  const size = 15;
  const middle = (size - 1) / 2;
  const target = new WebGLRenderTarget(size, size);
  const { renderer } = engine;
  const previous = renderer.getRenderTarget();
  const z = new Vector3(0, 0, 1);
  const out = new Uint8Array(4);
  const toByte = (x: number): number => Math.round(Math.min(Math.max(x, 0), 1) * 255);
  const result = patches.map(({ name, surface, color, normal: n, view }): SurfacePatchProbe => {
    const scene = new Scene();
    const patch = new Mesh(new PlaneGeometry(1, 1), materials[surface]);
    patch.quaternion.setFromUnitVectors(z, n);
    scene.add(patch);
    const camera = new PerspectiveCamera(30, 1, 0.1, 10);
    camera.position.copy(view).multiplyScalar(2);
    camera.up.set(0, 1, 0);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, middle, middle, 1, 1, out);
    patch.geometry.dispose();
    const shaded = shadeSurface(look, surface, new Color(color), { normal: n, view, light }, { lightColors: lit.lightColors }).color;
    return {
      name,
      drawn: [out[0] ?? 0, out[1] ?? 0, out[2] ?? 0, out[3] ?? 0],
      mirrored: [toByte(shaded.r), toByte(shaded.g), toByte(shaded.b), 255],
    };
  });
  renderer.setRenderTarget(previous);
  target.dispose();
  materials.stainless.dispose();
  materials.moquette.dispose();
  return result;
}

/** A linear 8-bit channel as sRGB 8-bit. */
function linearToSrgb(byte: number): number {
  const v = byte / 255;
  const s = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(Math.max(s, 0), 1) * 255);
}

function probeSky(engine: Engine, sky: Sky, pitchDeg: number, yawDeg: number): Pixel[] {
  const size = 32;
  const camera = new PerspectiveCamera(30, 1, 0.1, CAMERA_FAR_M);
  engine.camera.getWorldPosition(camera.position);
  // Yaw about the vertical first, then pitch up; yaw 0 looks out of the window (-z), and a
  // positive yaw turns towards +x, frame right (the rear of travel: TRAVEL_SCREEN_X).
  camera.rotation.set((pitchDeg * Math.PI) / 180, (-yawDeg * Math.PI) / 180, 0, 'YXZ');
  camera.updateMatrixWorld();

  const target = new WebGLRenderTarget(size, size);
  const { renderer } = engine;
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  renderer.clear();
  sky.capture(renderer, camera);
  const out: Pixel[] = [];
  const texel = new Uint8Array(4);
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) {
      const x = Math.floor(((i + 0.5) / 4) * size);
      const y = Math.floor(((j + 0.5) / 4) * size);
      renderer.readRenderTargetPixels(target, x, y, 1, 1, texel);
      // The target holds linear values; report them as the screen would show them.
      out.push([linearToSrgb(texel[0] ?? 0), linearToSrgb(texel[1] ?? 0), linearToSrgb(texel[2] ?? 0), texel[3] ?? 0]);
    }
  }
  renderer.setRenderTarget(previous);
  target.dispose();
  return out;
}
