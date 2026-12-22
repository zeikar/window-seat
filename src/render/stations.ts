import {
  BoxGeometry,
  type BufferGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Quaternion,
  type ShaderMaterial,
  SRGBColorSpace,
  Texture,
  Vector3,
} from 'three';
import {
  CHUNK_LENGTH,
  PLATFORM_BACK_LATERAL_M,
  PLATFORM_HEIGHT_M,
  STATION_BENCH_DEPTH_M,
  STATION_BENCH_HEIGHT_M,
  STATION_BENCH_LENGTH_M,
  STATION_BENCH_SEAT_M,
  STATION_BOARD_BOTTOM_M,
  STATION_BOARD_HEIGHT_M,
  STATION_BOARD_POST_INSET_M,
  STATION_BOARD_POST_RADIUS_M,
  STATION_BOARD_TEXTURE_HEIGHT,
  STATION_BOARD_TEXTURE_WIDTH,
  STATION_BOARD_TEXTURES,
  STATION_BOARD_THICKNESS_M,
  STATION_BOARD_WIDTH_M,
  STATION_RAILING_HEIGHT_M,
  STATION_RAILING_POST_SPACING_M,
  STATION_RAILING_RAIL_HEIGHTS,
  STATION_RAILING_SIZE_M,
  STATION_ROOF_BACK_HEIGHT_M,
  STATION_ROOF_FRONT_HEIGHT_M,
  STATION_ROOF_FRONT_LATERAL_M,
  STATION_ROOF_THICKNESS_M,
  STATION_PILLAR_LATERAL_M,
  STATION_PILLAR_SPACING_M,
  STATION_PILLARS,
  STATION_RAFTER_DEPTH_M,
  STATION_RAFTER_WIDTH_M,
  STATION_SEAM_OVERLAP_M,
  TRAVEL_SCREEN_X,
  VENDING_HEIGHT_M,
  VENDING_WIDTH_M,
} from '../config';
import { ALBEDO, canvasColor, NEUTRAL_ALBEDO, STATION, STATION_BOARD, VENDING } from '../palette';
import type { ChunkDescription } from '../world/generate';
import type { StationName } from '../world/stationNames';
import { ownsPoint } from '../world/line';
import { MAX_STATION_PROPS, pillarOffsets, roofTopAt, type StationBoardProp, type StationProp } from '../world/stations';
import { getStationTextures } from './bake';
import type { FeatureLayer, LayerContext, LayerFactory, LayerKind } from './ChunkBuilder';
import { STATION_FONT_FAMILY, STATION_FONT_WEIGHT, stationFontLoaded } from './fonts';
import { createOutline, createOutlineMaterial, createSurfaceMaterial, type Look } from './surface';

/*
 * The stations (#27): a near-band feature layer drawing the props world/stations.ts places in
 * each chunk (`near.stations`): the platform, its roof and pillars, the name boards, the bench,
 * the vending machine and the railing along the platform's back. Every structure is toon-shaded
 * with an inverted-hull outline, or inked by the depth edges from Medium up (post/edges.ts); colours come from palette.ts (STATION, STATION_BOARD, VENDING).
 *
 * Each slot has fixed pools (InstancedMesh, MAX_STATION_PROPS of each kind) refilled in place
 * for each chunk. The name boards are painted with Canvas2D into a pool of textures the kind
 * shares (STATION_BOARD_TEXTURES of them, picked by station number): every board of a station
 * shows the same face, so all the chunks of one station share one texture, and stations using
 * the same texture are far further apart than the near band's slots reach (a unit test checks
 * it). A board is painted when a chunk with boards is built and its texture shows another
 * station, never per frame, with the station-name font subset alone (render/fonts.ts). Until
 * that face has loaded, boards are painted without their text; the kind paints them again,
 * once, when the face is ready. So the textures are made once, uploaded once each, and only
 * repainted in place.
 */

/** A Canvas2D context, as far as the board painter uses one (a test can record the calls). */
export interface BoardContext {
  fillStyle: string | CanvasGradient | CanvasPattern;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  fillRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number, maxWidth?: number): void;
  measureText(text: string): { readonly width: number };
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
  fill(): void;
}

/** A canvas for one slot's board texture: the image the texture uploads, and its 2D context. */
export interface BoardSurface {
  readonly image: unknown;
  readonly context: BoardContext;
}

/** Makes a board canvas of a size, or null where there is no Canvas2D (then boards stay blank). */
export type BoardSurfaceFactory = (width: number, height: number) => BoardSurface | null;

/** A DOM canvas, or null outside a page (unit tests run in Node). */
export const domBoardSurface: BoardSurfaceFactory = (width, height) => {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  return context ? { image: canvas, context } : null;
};

/** The CSS font of the board's text: the station-name subset, its one weight, and nothing else. */
export function boardFont(px: number): string {
  return `${STATION_FONT_WEIGHT} ${Math.round(px)}px "${STATION_FONT_FAMILY}"`;
}

/** The board's layout on its canvas, as fractions of the canvas height. */
const BOARD_LAYOUT = {
  /** The frame's width round the panel. */
  frame: 0.025,
  /** The name: its glyph size and the baseline's height from the top. */
  kanjiSize: 0.4,
  kanjiBaseline: 0.47,
  /** The hiragana reading and the romaji under it. */
  kanaSize: 0.12,
  kanaBaseline: 0.62,
  romajiSize: 0.1,
  romajiBaseline: 0.735,
  /** The stripe: its top and bottom, and the neighbours' names on it. */
  stripeTop: 0.78,
  stripeBottom: 0.935,
  neighbourSize: 0.095,
  neighbourBaseline: 0.892,
} as const;

/**
 * Paint a station's name board on a `width` × `height` canvas: the panel, its frame and the
 * line-colour stripe, then, when `withText`, the name in kanji (large, spaced out), its reading
 * and its romaji under it, and the neighbouring stations on the stripe with arrows, each on the
 * side of the board towards it as the train sees it: the next one towards the direction of
 * travel (frame left, TRAVEL_SCREEN_X), the previous one back along the line. Text is drawn only
 * in the station-name face (`boardFont`).
 */
export function paintStationBoard(
  ctx: BoardContext,
  width: number,
  height: number,
  board: { readonly name: StationName; readonly previous: StationName; readonly next: StationName },
  withText: boolean,
): void {
  const L = BOARD_LAYOUT;
  const frame = Math.round(height * L.frame);
  ctx.fillStyle = canvasColor(STATION_BOARD.frame);
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = canvasColor(STATION_BOARD.panel);
  ctx.fillRect(frame, frame, width - 2 * frame, height - 2 * frame);
  const stripeTop = Math.round(height * L.stripeTop);
  const stripeBottom = Math.round(height * L.stripeBottom);
  ctx.fillStyle = canvasColor(STATION_BOARD.stripe);
  ctx.fillRect(frame, stripeTop, width - 2 * frame, stripeBottom - stripeTop);

  // Arrows on the stripe, towards each neighbour: shapes, not glyphs (the subset has none).
  const mid = (stripeTop + stripeBottom) / 2;
  const arrow = (stripeBottom - stripeTop) * 0.28;
  const inset = frame + height * 0.06;
  ctx.fillStyle = canvasColor(STATION_BOARD.stripeInk);
  for (const side of [-1, 1]) {
    const tip = side < 0 ? inset : width - inset;
    ctx.beginPath();
    ctx.moveTo(tip, mid);
    ctx.lineTo(tip - side * arrow * 1.4, mid - arrow);
    ctx.lineTo(tip - side * arrow * 1.4, mid + arrow);
    ctx.closePath();
    ctx.fill();
  }
  if (!withText) return;

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'center';
  // The name: kanji large and spaced out, as station boards set them.
  const kanji = [...board.name.kanji];
  const size = height * L.kanjiSize;
  const pitch = Math.min(size * (kanji.length <= 2 ? 1.75 : 1.4), (width * 0.8) / kanji.length);
  ctx.font = boardFont(size);
  ctx.fillStyle = canvasColor(STATION_BOARD.ink);
  kanji.forEach((c, i) => {
    ctx.fillText(c, width / 2 + (i - (kanji.length - 1) / 2) * pitch, height * L.kanjiBaseline);
  });
  // The reading and the romaji under it.
  ctx.fillStyle = canvasColor(STATION_BOARD.subInk);
  ctx.font = boardFont(height * L.kanaSize);
  ctx.fillText(board.name.kana, width / 2, height * L.kanaBaseline, width * 0.6);
  ctx.font = boardFont(height * L.romajiSize);
  ctx.fillText(board.name.romaji, width / 2, height * L.romajiBaseline, width * 0.6);
  // The neighbours on the stripe, beside the arrows.
  ctx.fillStyle = canvasColor(STATION_BOARD.stripeInk);
  ctx.font = boardFont(height * L.neighbourSize);
  const beside = inset + arrow * 1.4 + height * 0.04;
  const room = width / 2 - beside - height * 0.1;
  const [left, right] = TRAVEL_SCREEN_X < 0 ? [board.next, board.previous] : [board.previous, board.next];
  ctx.textAlign = 'left';
  ctx.fillText(neighbourLabel(left), beside, height * L.neighbourBaseline, room);
  ctx.textAlign = 'right';
  ctx.fillText(neighbourLabel(right), width - beside, height * L.neighbourBaseline, room);
}

/** A neighbour's name on the stripe: kanji, then romaji. */
function neighbourLabel(name: StationName): string {
  return `${name.kanji}  ${name.romaji}`;
}

/** Options of the stations layer kind (the defaults draw on DOM canvases with the loaded font). */
export interface StationLayerOptions {
  /** Makes each board texture's canvas (default: a DOM canvas; none outside a page). */
  readonly surface?: BoardSurfaceFactory;
  /** Whether the station-name face has loaded (default: render/fonts.ts, stationFontLoaded). */
  readonly fontReady?: () => boolean;
}

const scratch = new Matrix4();
const position = new Vector3();
const scale = new Vector3();
const rotation = new Quaternion();
const noRotation = new Quaternion();
const xAxis = new Vector3(1, 0, 0);

/** The roof's fall towards the back, as a rotation about the line (radians; the back is lower). */
const ROOF_TILT = -Math.atan2(
  STATION_ROOF_FRONT_HEIGHT_M - STATION_ROOF_BACK_HEIGHT_M,
  PLATFORM_BACK_LATERAL_M - STATION_ROOF_FRONT_LATERAL_M,
);

/** Rafters under one roof: every half pillar spacing from the first pillar to the last. */
export const MAX_RAFTERS = 2 * (STATION_PILLARS - 1) + 1;

/** Most railing posts in one chunk: one every spacing along the whole chunk, plus one. */
export const MAX_RAILING_POSTS = Math.floor(CHUNK_LENGTH / STATION_RAILING_POST_SPACING_M) + 1;

/** Everything a stations layer kind shares across its slots, made once per world. */
interface StationKit {
  /** A unit box, centred: every station part is an instance of it or of its open-ended copy. */
  readonly box: BufferGeometry;
  /** The same box without its ends (the ±x faces): the bodies of pieces a chunk edge may cut. */
  readonly openBox: BufferGeometry;
  readonly platform: ShaderMaterial;
  readonly platformOutline: ShaderMaterial;
  readonly roof: ShaderMaterial;
  readonly roofOutline: ShaderMaterial;
  readonly rafter: ShaderMaterial;
  readonly rafterOutline: ShaderMaterial;
  readonly pillar: ShaderMaterial;
  readonly pillarOutline: ShaderMaterial;
  readonly frame: ShaderMaterial;
  readonly frameOutline: ShaderMaterial;
  readonly railing: ShaderMaterial;
  readonly railingOutline: ShaderMaterial;
  readonly vending: ShaderMaterial;
  readonly vendingOutline: ShaderMaterial;
  readonly vendingFront: ShaderMaterial;
  readonly wood: ShaderMaterial;
  readonly woodOutline: ShaderMaterial;
}

/** One box of the bench: size (w, h, d) and centre (x, y, z), from the middle of its front at its foot. */
type BenchPiece = readonly [number, number, number, number, number, number];

/** The bench: a slatted wooden seat and back on two side frames, its front at z = 0, x centred. */
const BENCH_PIECES: readonly BenchPiece[] = (() => {
  const L = STATION_BENCH_LENGTH_M;
  const D = STATION_BENCH_DEPTH_M;
  const pieces: BenchPiece[] = [];
  // Seat slats, front to back.
  for (let i = 0; i < 3; i++) pieces.push([L, 0.045, D * 0.27, 0, STATION_BENCH_SEAT_M, -D * (0.15 + i * 0.3)]);
  // Back slats, at the back.
  for (let i = 0; i < 2; i++) pieces.push([L, 0.11, 0.035, 0, STATION_BENCH_SEAT_M + 0.18 + i * 0.16, -D + 0.02]);
  // Side frames: legs, the back's uprights, and the rail under the seat.
  for (const side of [-1, 1]) {
    const x = side * (L / 2 - 0.12);
    pieces.push([0.06, STATION_BENCH_SEAT_M, 0.06, x, STATION_BENCH_SEAT_M / 2, -0.08]);
    pieces.push([0.06, STATION_BENCH_HEIGHT_M, 0.06, x, STATION_BENCH_HEIGHT_M / 2, -D + 0.02]);
    pieces.push([0.06, 0.05, D, x, STATION_BENCH_SEAT_M - 0.05, -D / 2]);
  }
  return pieces;
})();

/** Boxes in one bench. */
export const BENCH_PIECE_COUNT = BENCH_PIECES.length;

/** How far a textured face (a board's, the vending machine's) stands in front of its box, and its thickness (m). */
const FACE_GAP_M = 0.004;
const FACE_THICKNESS_M = 0.002;

/**
 * A unit box whose painted faces read the right way round in the world's mirror image (render/
 * World.ts, TRAVEL_SCREEN_X): `u` runs along −x on the faces it runs along x on (±y and ±z), so
 * a texture on them (a name board's, the vending machine's front) is counter-mirrored. The ±x
 * faces, whose `u` runs across the line, keep theirs.
 */
export function readingBox(): BoxGeometry {
  const box = new BoxGeometry(1, 1, 1);
  if (TRAVEL_SCREEN_X > 0) return box;
  const uv = box.getAttribute('uv');
  const normal = box.getAttribute('normal');
  for (let i = 0; i < uv.count; i++) if (normal.getX(i) === 0) uv.setX(i, 1 - uv.getX(i));
  uv.needsUpdate = true;
  return box;
}

/** A unit box without its ends: BoxGeometry's first two faces, six indices each, are +x and −x. */
function openBox(): BufferGeometry {
  const box = new BoxGeometry(1, 1, 1);
  box.setIndex(Array.from(box.getIndex()!.array).slice(12));
  box.clearGroups();
  return box;
}

/** How thick the closed cap on a cut piece's real end is (m). */
export const END_CAP_M = 0.01;

function createKit({ look, textures }: LayerContext): StationKit {
  return {
    box: readingBox(),
    openBox: openBox(),
    platform: createSurfaceMaterial(look, 'concrete', { color: STATION.platform, ink: 'solid' }),
    platformOutline: createOutlineMaterial(look, STATION.platform, { large: true }),
    roof: createSurfaceMaterial(look, 'paintedMetal', { color: STATION.roof, ink: 'solid' }),
    roofOutline: createOutlineMaterial(look, STATION.roof, { large: true }),
    rafter: createSurfaceMaterial(look, 'paintedWood', { color: STATION.rafter, ink: 'solid' }),
    rafterOutline: createOutlineMaterial(look, STATION.rafter, { large: true }),
    pillar: createSurfaceMaterial(look, 'paintedMetal', { color: STATION.pillar, ink: 'solid' }),
    pillarOutline: createOutlineMaterial(look, STATION.pillar, { large: true }),
    frame: createSurfaceMaterial(look, 'paintedMetal', { color: STATION_BOARD.frame, ink: 'solid' }),
    frameOutline: createOutlineMaterial(look, STATION_BOARD.frame, { large: true }),
    railing: createSurfaceMaterial(look, 'paintedMetal', { color: STATION.railing, ink: 'solid' }),
    railingOutline: createOutlineMaterial(look, STATION.railing, { large: true }),
    vending: createSurfaceMaterial(look, 'paintedMetal', { color: VENDING.cabinet, ink: 'solid' }),
    vendingOutline: createOutlineMaterial(look, VENDING.band, { large: true }),
    vendingFront: createSurfaceMaterial(look, 'plastic', { color: NEUTRAL_ALBEDO, map: getStationTextures().vendingFront, ink: 'solid' }),
    // The bench is the fence's wood, but inked by the depth edges, as the station's other pieces.
    wood: createSurfaceMaterial(look, 'wood', { color: NEUTRAL_ALBEDO, map: textures.woodGrain, ink: 'solid' }),
    woodOutline: createOutlineMaterial(look, ALBEDO.woodGrain[0], { large: true }),
  };
}

/** Outline hulls by their source pool. */
const hulls = new WeakMap<InstancedMesh, InstancedMesh>();

/**
 * An instanced pool of `count`, optionally outlined, named and added to `group`. `culled`
 * false draws it whenever its slot holds a station, in view or not: only the textured faces,
 * so their textures upload at the first station, never later.
 */
function pool(
  group: Group,
  name: string,
  geometry: BufferGeometry,
  material: ShaderMaterial,
  count: number,
  outline?: ShaderMaterial,
  culled = true,
): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, count);
  mesh.name = name;
  mesh.count = 0;
  mesh.visible = false;
  mesh.frustumCulled = culled;
  group.add(mesh);
  if (outline) {
    const hull = createOutline(mesh, outline) as InstancedMesh;
    hull.count = 0;
    hull.visible = false;
    hull.frustumCulled = culled;
    hulls.set(mesh, hull);
    group.add(hull);
  }
  return mesh;
}

/** Refresh an instanced pool (and its outline) after `count` instances were written. */
function finish(mesh: InstancedMesh, count: number): void {
  mesh.count = count;
  mesh.visible = count > 0;
  mesh.instanceMatrix.needsUpdate = true;
  // Bounds matter only to a pool that is culled.
  if (count > 0 && mesh.frustumCulled) mesh.computeBoundingSphere();
  const hull = hulls.get(mesh);
  if (hull) {
    hull.count = count;
    hull.visible = count > 0;
    if (count > 0 && hull.frustumCulled) hull.computeBoundingSphere();
  }
}

/**
 * Lay a piece from x0 to x1 that a chunk edge may cut (the platform, the roof and its beam, the
 * railing's rails) with `place(body, a, b)`. Its body is open-ended (kit.openBox) and runs on a
 * little past a cut end, under the next chunk's piece: the two bodies' faces overlap flush in one
 * colour, with no end face or end-face outline between them, so no seam shows. Each real end is
 * closed by a thin capping box (outlined like the piece), inside the piece's extent.
 */
function cutPiece(x0: number, x1: number, length: number, place: (body: boolean, a: number, b: number) => void): void {
  const cut0 = x0 <= 0;
  const cut1 = x1 >= length;
  place(true, cut0 ? x0 - STATION_SEAM_OVERLAP_M : x0 + END_CAP_M, cut1 ? x1 + STATION_SEAM_OVERLAP_M : x1 - END_CAP_M);
  if (!cut0) place(false, x0, x0 + END_CAP_M);
  if (!cut1) place(false, x1 - END_CAP_M, x1);
}

/** Write a box instance: centre (x, height, −lateral), size, optional tilt about the line. */
function setBox(mesh: InstancedMesh, i: number, x0: number, x1: number, l0: number, l1: number, b: number, t: number): void {
  position.set((x0 + x1) / 2, (b + t) / 2, -(l0 + l1) / 2);
  scale.set(x1 - x0, t - b, l1 - l0);
  mesh.setMatrixAt(i, scratch.compose(position, noRotation, scale));
}

/** One slot's stations: fixed pools refilled per chunk; its boards show the kind's pooled textures. */
class StationLayer implements FeatureLayer<ChunkDescription> {
  readonly object = new Group();
  private readonly platforms: InstancedMesh;
  private readonly platformEnds: InstancedMesh;
  private readonly roofs: InstancedMesh;
  private readonly roofEnds: InstancedMesh;
  private readonly rafters: InstancedMesh;
  private readonly beams: InstancedMesh;
  private readonly beamEnds: InstancedMesh;
  private readonly pillars: InstancedMesh;
  private readonly frames: InstancedMesh;
  /** The board faces, one pool per pooled board texture (so no slot ever swaps a material). */
  private readonly faces: InstancedMesh[];
  /** The face pool the current chunk's boards use. */
  private face = 0;
  private readonly posts: InstancedMesh;
  private readonly benches: InstancedMesh;
  private readonly cabinets: InstancedMesh;
  private readonly fronts: InstancedMesh;
  private readonly railPosts: InstancedMesh;
  private readonly rails: InstancedMesh;
  private readonly railEnds: InstancedMesh;
  private readonly boards: BoardTextures;

  constructor(kit: StationKit, boards: BoardTextures) {
    this.object.name = 'stations';
    this.boards = boards;
    const M = MAX_STATION_PROPS;
    const g = this.object;
    this.platforms = pool(g, 'platform', kit.openBox, kit.platform, M.platform, kit.platformOutline);
    this.platformEnds = pool(g, 'platform-ends', kit.box, kit.platform, 2 * M.platform, kit.platformOutline);
    this.roofs = pool(g, 'station-roof', kit.openBox, kit.roof, M.roof, kit.roofOutline);
    this.roofEnds = pool(g, 'station-roof-ends', kit.box, kit.roof, 2 * M.roof, kit.roofOutline);
    this.rafters = pool(g, 'station-rafters', kit.box, kit.rafter, MAX_RAFTERS, kit.rafterOutline);
    this.beams = pool(g, 'station-beam', kit.openBox, kit.rafter, M.roof, kit.rafterOutline);
    this.beamEnds = pool(g, 'station-beam-ends', kit.box, kit.rafter, 2 * M.roof, kit.rafterOutline);
    this.pillars = pool(g, 'station-pillars', kit.box, kit.pillar, M.pillar, kit.pillarOutline);
    this.frames = pool(g, 'name-board-frames', kit.box, kit.frame, M.board, kit.frameOutline);
    this.faces = boards.entries.map((_, i) => pool(g, `name-boards-${i}`, kit.box, boards.material(i), M.board, undefined, false));
    this.posts = pool(g, 'name-board-posts', kit.box, kit.frame, M.board * 2, kit.frameOutline);
    this.benches = pool(g, 'station-bench', kit.box, kit.wood, M.bench * BENCH_PIECES.length, kit.woodOutline);
    this.cabinets = pool(g, 'station-vending', kit.box, kit.vending, M.vending, kit.vendingOutline);
    this.fronts = pool(g, 'station-vending-front', kit.box, kit.vendingFront, M.vending, undefined, false);
    this.railPosts = pool(g, 'railing-posts', kit.box, kit.railing, MAX_RAILING_POSTS, kit.railingOutline);
    const rails = STATION_RAILING_RAIL_HEIGHTS.length;
    this.rails = pool(g, 'railing-rails', kit.openBox, kit.railing, rails, kit.railingOutline);
    this.railEnds = pool(g, 'railing-rail-ends', kit.box, kit.railing, 2 * rails, kit.railingOutline);
  }

  build(chunk: ChunkDescription): void {
    const props = chunk.near.stations;
    // The boards show their station's pooled texture, painted now if it shows another station.
    let shown: StationBoardProp | null = null;
    for (const p of props) if (p.kind === 'board') shown ??= p;
    this.face = shown ? this.boards.show(chunk.seed, shown) : 0;
    const n = { platform: 0, platformEnd: 0, roof: 0, roofEnd: 0, beamEnd: 0, rafter: 0, pillar: 0, board: 0, post: 0, bench: 0, benchPiece: 0, vending: 0, railPost: 0, rail: 0, railEnd: 0 };
    for (const p of props) {
      switch (p.kind) {
        case 'platform':
          if (n.platform < MAX_STATION_PROPS.platform) {
            cutPiece(p.x0, p.x1, chunk.length, (body, a, b) =>
              setBox(body ? this.platforms : this.platformEnds, body ? n.platform : n.platformEnd++, a, b, p.lateral0, p.lateral1, p.bottom, p.top),
            );
            n.platform++;
          }
          break;
        case 'roof':
          if (n.roof < MAX_STATION_PROPS.roof) this.setRoof(p, chunk.length, n);
          break;
        case 'pillar':
          if (n.pillar < MAX_STATION_PROPS.pillar) setBox(this.pillars, n.pillar++, p.x0, p.x1, p.lateral0, p.lateral1, p.bottom, p.top);
          break;
        case 'board':
          if (n.board >= MAX_STATION_PROPS.board) break;
          this.setBoard(n.board++, n.post, p);
          n.post += 2;
          break;
        case 'bench':
          if (n.bench >= MAX_STATION_PROPS.bench) break;
          n.bench++;
          for (const [w, h, d, x, y, z] of BENCH_PIECES) {
            position.set((p.x0 + p.x1) / 2 + x, p.bottom + y, -p.lateral0 + z);
            scale.set(w, h, d);
            this.benches.setMatrixAt(n.benchPiece++, scratch.compose(position, noRotation, scale));
          }
          break;
        case 'vending':
          if (n.vending >= MAX_STATION_PROPS.vending) break;
          setBox(this.cabinets, n.vending, p.x0, p.x1, p.lateral0, p.lateral1, p.bottom, p.top);
          // The face, a hair in front of the cabinet, inset from its edges.
          position.set((p.x0 + p.x1) / 2, p.bottom + VENDING_HEIGHT_M * 0.5, -(p.lateral0 - FACE_GAP_M));
          scale.set(VENDING_WIDTH_M * 0.94, VENDING_HEIGHT_M * 0.97, FACE_THICKNESS_M);
          this.fronts.setMatrixAt(n.vending++, scratch.compose(position, noRotation, scale));
          break;
        case 'railing':
          this.setRailing(chunk.start, chunk.length, p, n);
          break;
      }
    }
    finish(this.platforms, n.platform);
    finish(this.platformEnds, n.platformEnd);
    finish(this.roofs, n.roof);
    finish(this.roofEnds, n.roofEnd);
    finish(this.beams, n.roof);
    finish(this.beamEnds, n.beamEnd);
    finish(this.rafters, n.rafter);
    finish(this.pillars, n.pillar);
    finish(this.frames, n.board);
    for (let i = 0; i < this.faces.length; i++) finish(this.faces[i] as InstancedMesh, i === this.face ? n.board : 0);
    finish(this.posts, n.post);
    finish(this.benches, n.benchPiece);
    finish(this.cabinets, n.vending);
    finish(this.fronts, n.vending);
    finish(this.railPosts, n.railPost);
    finish(this.rails, n.rail);
    finish(this.railEnds, n.railEnd);
    this.object.visible = props.length > 0;
  }

  /** The roof slab, falling towards the back; the rafters under it; the beam over the pillars. */
  private setRoof(p: StationProp, length: number, n: { roof: number; roofEnd: number; beamEnd: number; rafter: number }): void {
    const depth = Math.hypot(p.lateral1 - p.lateral0, STATION_ROOF_FRONT_HEIGHT_M - STATION_ROOF_BACK_HEIGHT_M);
    const midLateral = (p.lateral0 + p.lateral1) / 2;
    const midTop = roofTopAt(midLateral);
    rotation.setFromAxisAngle(xAxis, ROOF_TILT);
    cutPiece(p.x0, p.x1, length, (body, a, b) => {
      position.set((a + b) / 2, midTop - STATION_ROOF_THICKNESS_M / 2, -midLateral);
      scale.set(b - a, STATION_ROOF_THICKNESS_M, depth);
      (body ? this.roofs : this.roofEnds).setMatrixAt(body ? n.roof : n.roofEnd++, scratch.compose(position, rotation, scale));
    });
    // Rafters across, every half pillar spacing from the first pillar to the last, each drawn by
    // the chunk that owns its middle (inside the roof, so that chunk has a piece of it).
    const first = p.stopX + (pillarOffsets()[0] ?? 0);
    const step = STATION_PILLAR_SPACING_M / 2;
    for (let k = 0; k < MAX_RAFTERS; k++) {
      const x = first + k * step;
      if (!ownsPoint({ length }, x)) continue;
      position.set(x, midTop - STATION_ROOF_THICKNESS_M - STATION_RAFTER_DEPTH_M / 2, -midLateral);
      scale.set(STATION_RAFTER_WIDTH_M, STATION_RAFTER_DEPTH_M, depth);
      this.rafters.setMatrixAt(n.rafter++, scratch.compose(position, rotation, scale));
    }
    // The beam along the line, on the pillars, under the rafters.
    const beamTop = roofTopAt(STATION_PILLAR_LATERAL_M) - STATION_ROOF_THICKNESS_M;
    const w = STATION_RAFTER_WIDTH_M * 1.4;
    cutPiece(p.x0, p.x1, length, (body, a, b) =>
      setBox(
        body ? this.beams : this.beamEnds,
        body ? n.roof : n.beamEnd++,
        a,
        b,
        STATION_PILLAR_LATERAL_M - w / 2,
        STATION_PILLAR_LATERAL_M + w / 2,
        beamTop - STATION_RAFTER_DEPTH_M,
        beamTop,
      ),
    );
    n.roof++;
  }

  private setBoard(i: number, post: number, p: StationBoardProp): void {
    const x = (p.x0 + p.x1) / 2;
    const bottom = PLATFORM_HEIGHT_M + STATION_BOARD_BOTTOM_M;
    const top = bottom + STATION_BOARD_HEIGHT_M;
    const face = p.lateral0;
    setBox(this.frames, i, p.x0, p.x1, face, face + STATION_BOARD_THICKNESS_M, bottom, top);
    position.set(x, (bottom + top) / 2, -(face - FACE_GAP_M));
    scale.set(STATION_BOARD_WIDTH_M, STATION_BOARD_HEIGHT_M, FACE_THICKNESS_M);
    (this.faces[this.face] as InstancedMesh).setMatrixAt(i, scratch.compose(position, noRotation, scale));
    const postLateral = face + STATION_BOARD_THICKNESS_M + STATION_BOARD_POST_RADIUS_M;
    const r = STATION_BOARD_POST_RADIUS_M;
    for (const side of [-1, 1]) {
      const px = x + side * (STATION_BOARD_WIDTH_M / 2 - STATION_BOARD_POST_INSET_M);
      setBox(this.posts, post + (side < 0 ? 0 : 1), px - r, px + r, postLateral - r, postLateral + r, PLATFORM_HEIGHT_M, top + 0.05);
    }
  }

  /** The railing's posts (at whole multiples of their spacing along the line, so they run on across chunk edges) and rails. */
  private setRailing(chunkStart: number, length: number, p: StationProp, n: { railPost: number; rail: number; railEnd: number }): void {
    const s = STATION_RAILING_POST_SPACING_M;
    const half = STATION_RAILING_SIZE_M / 2;
    const lateral = (p.lateral0 + p.lateral1) / 2;
    for (let k = Math.ceil((chunkStart + p.x0) / s); k * s - chunkStart < p.x1 && n.railPost < MAX_RAILING_POSTS; k++) {
      const x = k * s - chunkStart;
      setBox(this.railPosts, n.railPost++, x - half, x + half, lateral - half, lateral + half, p.bottom, p.top);
    }
    for (const h of STATION_RAILING_RAIL_HEIGHTS) {
      if (n.rail >= STATION_RAILING_RAIL_HEIGHTS.length) break;
      const y = PLATFORM_HEIGHT_M + Math.min(h, STATION_RAILING_HEIGHT_M - half);
      cutPiece(p.x0, p.x1, length, (body, a, b) =>
        setBox(body ? this.rails : this.railEnds, body ? n.rail : n.railEnd++, a, b, lateral - half * 0.6, lateral + half * 0.6, y - half, y + half),
      );
      n.rail++;
    }
  }

  dispose(): void {
    // Geometries, materials and the board textures belong to the kind; the instances are the slot's.
    this.object.traverse((o) => {
      if (o instanceof InstancedMesh) o.dispose();
    });
  }
}

/** How many board textures a stations kind keeps (config.ts, STATION_BOARD_TEXTURES). */
export const BOARD_TEXTURES = STATION_BOARD_TEXTURES;

/** One pooled board texture: its canvas, its material, and what it shows. */
interface BoardTexture {
  readonly surface: BoardSurface | null;
  readonly texture: Texture;
  readonly material: ShaderMaterial;
  seed: number;
  station: number;
  withText: boolean;
  board: StationBoardProp | null;
}

/** The name boards' textures, shared by a kind's slots; each painted only when it must change. */
export class BoardTextures {
  readonly entries: readonly BoardTexture[];
  /** How many times a board texture was painted, and with text (tests). */
  bakes = 0;
  textBakes = 0;
  private readonly fontReady: () => boolean;
  private fontWasReady = false;

  constructor(look: Look, surface: BoardSurfaceFactory, fontReady: () => boolean) {
    this.fontReady = fontReady;
    this.entries = Array.from({ length: BOARD_TEXTURES }, () => {
      const canvas = surface(STATION_BOARD_TEXTURE_WIDTH, STATION_BOARD_TEXTURE_HEIGHT);
      const texture = new Texture(canvas?.image as never);
      texture.colorSpace = SRGBColorSpace;
      texture.anisotropy = 4;
      const material = createSurfaceMaterial(look, 'paper', { color: NEUTRAL_ALBEDO, map: texture, ink: 'solid' });
      return { surface: canvas, texture, material, seed: Number.NaN, station: Number.NaN, withText: false, board: null };
    });
  }

  /** The face material of texture `i`. */
  material(i: number): ShaderMaterial {
    const entry = this.entries[i];
    if (!entry) throw new RangeError(`no board texture ${i}`);
    return entry.material;
  }

  /** The texture showing `board`'s station (its index), painted first if it shows another. */
  show(seed: number, board: StationBoardProp): number {
    const i = ((board.segment % BOARD_TEXTURES) + BOARD_TEXTURES) % BOARD_TEXTURES;
    const entry = this.entries[i] as BoardTexture;
    if (entry.station !== board.station || entry.seed !== seed) {
      entry.seed = seed;
      entry.station = board.station;
      entry.board = board;
      this.paint(entry);
    }
    return i;
  }

  /** Once the station-name face has loaded, paint the boards painted without it again (once). */
  update(): void {
    if (this.fontWasReady || !this.fontReady()) return;
    this.fontWasReady = true;
    for (const entry of this.entries) if (entry.board && !entry.withText) this.paint(entry);
  }

  private paint(entry: BoardTexture): void {
    if (!entry.board) return;
    entry.withText = this.fontReady();
    if (!entry.surface) return;
    paintStationBoard(entry.surface.context, STATION_BOARD_TEXTURE_WIDTH, STATION_BOARD_TEXTURE_HEIGHT, entry.board, entry.withText);
    entry.texture.needsUpdate = true;
    this.bakes++;
    if (entry.withText) this.textBakes++;
  }

  dispose(): void {
    for (const entry of this.entries) {
      entry.material.dispose();
      entry.texture.dispose();
    }
  }
}

/** The stations kind's factory: it also owns the board textures, and repaints them once the face loads. */
export interface StationLayerFactory extends LayerFactory<ChunkDescription> {
  readonly boards: BoardTextures;
}

/** A stations layer kind. `options` swap the board canvas and the font check (tests). */
export function createStationLayerKind(options: StationLayerOptions = {}): LayerKind<ChunkDescription> {
  const surface = options.surface ?? domBoardSurface;
  const fontReady = options.fontReady ?? stationFontLoaded;
  return {
    name: 'stations',
    setup(context: LayerContext): StationLayerFactory {
      const kit = createKit(context);
      const boards = new BoardTextures(context.look, surface, fontReady);
      return {
        boards,
        create: () => new StationLayer(kit, boards),
        update: () => boards.update(),
        dispose() {
          boards.dispose();
          kit.box.dispose();
          kit.openBox.dispose();
          for (const m of [
            kit.platform,
            kit.platformOutline,
            kit.roof,
            kit.roofOutline,
            kit.rafter,
            kit.rafterOutline,
            kit.pillar,
            kit.pillarOutline,
            kit.frame,
            kit.frameOutline,
            kit.railing,
            kit.railingOutline,
            kit.vending,
            kit.vendingOutline,
            kit.vendingFront,
            kit.wood,
            kit.woodOutline,
          ]) {
            m.dispose();
          }
        },
      };
    },
  };
}

/** The registered stations layer (render/layers.ts, NEAR_LAYERS). */
export const STATIONS_LAYER: LayerKind<ChunkDescription> = createStationLayerKind();

export type { StationLayer };
