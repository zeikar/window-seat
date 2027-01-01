import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  Points,
  Quaternion,
  type ShaderMaterial,
  Sphere,
  SRGBColorSpace,
  Texture,
  Vector3,
} from 'three';
import {
  LEAF_LIGHT,
  STATION_BOARD_BOTTOM_M,
  STATION_BOARD_HEIGHT_M,
  STATION_BOARD_TEXTURE_HEIGHT,
  STATION_BOARD_TEXTURE_WIDTH,
  STATION_BOARD_TEXTURES,
  STATION_BOARD_WIDTH_M,
  TRAVEL_SCREEN_X,
} from '../config';
import { canvasColor, NEUTRAL_ALBEDO, STATION, STATION_BOARD } from '../palette';
import type { ChunkDescription } from '../world/generate';
import type { BoardStripe } from '../world/stationLooks';
import type { StationName } from '../world/stationNames';
import { MAX_STATION_PROPS, type StationBoardProp } from '../world/stations';
import type { FeatureLayer, LayerContext, LayerFactory, LayerKind } from './ChunkBuilder';
import { STATION_FONT_FAMILY, STATION_FONT_WEIGHT, stationFontLoaded } from './fonts';
import { FACE_GAP_M, MAX_STATION_QUADS, STATION_LAMPS, TrimWriter, writeStation, type StationParts } from './stationMesh';
import { createOutlineMaterial, createSingle, createSurfaceMaterial, type Look } from './surface';

/*
 * The stations (#27, #69): a near-band feature layer drawing the props world/stations.ts places
 * in each chunk (`near.stations`). Each slot draws a station in at most three calls a pass:
 * - its trim: the platform, the roof, the railing and all the furniture, one mesh of one material
 *   over the painted trim atlas (stationAtlas.ts, stationMesh.ts), so a new fitting costs
 *   triangles but no draw, here or in any shadow cascade;
 * - the trim's inverted-hull outline, over the same vertices, up to where the laid surfaces and
 *   the thin fittings begin; from Medium up the depth edges ink the station instead
 *   (post/edges.ts);
 * - the name boards' faces, whose texture is their own.
 * Colours come from palette.ts (STATION, STATION_BOARD, DRAWN).
 *
 * The vertex arrays are fixed (MAX_STATION_QUADS) and refilled in place for each chunk. The name
 * boards are painted with Canvas2D into a pool of textures the kind shares
 * (STATION_BOARD_TEXTURES of them, picked by station number): every board of a station shows the
 * same face, so all the chunks of one station share one texture, and stations using the same
 * texture are far further apart than the near band's slots reach (a unit test checks it). A board
 * is painted when a chunk with boards is built and its texture shows another station, never per
 * frame, with the station-name font subset alone (render/fonts.ts). Until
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

const STRIPES: Readonly<Record<BoardStripe, number>> = { green: STATION_BOARD.stripe, blue: STATION_BOARD.stripeBlue, red: STATION_BOARD.stripeRed };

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
  board: { readonly name: StationName; readonly previous: StationName; readonly next: StationName; readonly style?: { readonly stripe: BoardStripe } },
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
  ctx.fillStyle = canvasColor(STRIPES[board.style?.stripe ?? 'green']);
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
const noRotation = new Quaternion();

/** A board face's thickness (m). */
const FACE_THICKNESS_M = 0.002;

/**
 * A unit box whose painted faces read the right way round in the world's mirror image (render/
 * World.ts, TRAVEL_SCREEN_X): `u` runs along −x on the faces it runs along x on (±y and ±z), so
 * a name board's texture on them is counter-mirrored. The ±x faces, whose `u` runs across the
 * line, keep theirs.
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

/** Everything a stations layer kind shares across its slots, made once per world. */
interface StationKit {
  /** A unit box, centred: every board face is an instance of it. */
  readonly box: BufferGeometry;
  readonly trim: ShaderMaterial;
  readonly outline: ShaderMaterial;
}

function createKit({ look, textures }: LayerContext): StationKit {
  return {
    box: readingBox(),
    trim: createSurfaceMaterial(look, 'stationTrim', { map: textures.station, ink: 'solid', lamps: { kinds: STATION_LAMPS, wash: 0.26 } }),
    outline: createOutlineMaterial(look, STATION.ink, { large: true }),
  };
}

/** The index of `quads` quads of four vertices each. */
function quadIndex(quads: number): BufferAttribute {
  const index = new Uint16Array(quads * 6);
  for (let q = 0; q < quads; q++) index.set([0, 1, 2, 0, 2, 3].map((i) => q * 4 + i), q * 6);
  return new BufferAttribute(index, 1);
}

/** One slot's stations: a trim mesh and its outline refilled per chunk; its boards show the kind's pooled textures. */
class StationLayer implements FeatureLayer<ChunkDescription> {
  readonly object = new Group();
  private readonly writer = new TrimWriter(MAX_STATION_QUADS);
  /** The trim's and the outline's: each pass draws its own first part of it. */
  private readonly geometry = new BufferGeometry();
  /** One instance, so it draws, and casts its shadow, with the houses' and the furniture's programs. */
  private readonly trim: InstancedMesh;
  private readonly hull: Mesh;
  private parts: StationParts = { small: 0, outlined: 0, casting: 0 };
  /** The board faces, one pool per pooled board texture (so no slot ever swaps a material). */
  private readonly faces: InstancedMesh[];
  private readonly boards: BoardTextures;

  constructor(kit: StationKit, boards: BoardTextures, private readonly look: Pick<Look, 'season'>) {
    this.object.name = 'stations';
    this.boards = boards;
    const { geometry, writer } = this;
    const attribute = (array: Float32Array, size: number): BufferAttribute => new BufferAttribute(array, size).setUsage(DynamicDrawUsage);
    geometry.setAttribute('position', attribute(writer.position, 3));
    geometry.setAttribute('normal', attribute(writer.normal, 3));
    geometry.setAttribute('uv', attribute(writer.uv, 2));
    geometry.setIndex(quadIndex(MAX_STATION_QUADS));
    geometry.setDrawRange(0, 0);
    geometry.boundingSphere = new Sphere();
    const add = <M extends Mesh>(name: string, m: M): M => {
      m.name = name;
      m.visible = false;
      this.object.add(m);
      return m;
    };
    this.trim = add('station-trim', new InstancedMesh(geometry, kit.trim, 1));
    this.hull = add('', createSingle(geometry, kit.outline));
    this.trim.onBeforeRender = () => this.drawFirst(writer.count);
    this.hull.onBeforeRender = () => this.drawFirst(this.parts.outlined);
    // The shadow maps leave out the laid surfaces and the thin fittings, whose shadows nobody sees.
    this.trim.onBeforeShadow = () => this.geometry.setDrawRange(this.parts.small * 6, (this.parts.casting - this.parts.small) * 6);
    // Never drawn (it has no material, so no program either), but in every frame's scene: so the renderer has
    // each slot's buffers from the first frame on, and none is made when a slot first holds a station.
    const keeper = new Points(geometry, []);
    keeper.frustumCulled = false;
    this.object.add(keeper);
    this.faces = boards.entries.map((_, i) => {
      const faces = new InstancedMesh(kit.box, boards.material(i), MAX_STATION_PROPS.board);
      faces.name = `name-boards-${i}`;
      faces.count = 0;
      faces.visible = false;
      // Drawn whenever its slot holds a board: no bounds are kept for its instances.
      faces.frustumCulled = false;
      this.object.add(faces);
      return faces;
    });
  }

  private drawFirst(quads: number): void {
    this.geometry.setDrawRange(0, quads * 6);
  }

  build(chunk: ChunkDescription): void {
    this.writeTrim(chunk);

    // The boards show their station's pooled texture, painted now if it shows another station.
    let shown = -1;
    let n = 0;
    for (const p of chunk.near.stations) {
      if (p.kind !== 'board' || n >= MAX_STATION_PROPS.board) continue;
      if (shown < 0) shown = this.boards.show(chunk.seed, p);
      position.set((p.x0 + p.x1) / 2, p.bottom + STATION_BOARD_BOTTOM_M + STATION_BOARD_HEIGHT_M / 2, -(p.lateral0 - FACE_GAP_M));
      scale.set(STATION_BOARD_WIDTH_M, STATION_BOARD_HEIGHT_M, FACE_THICKNESS_M);
      this.faces[shown]!.setMatrixAt(n++, scratch.compose(position, noRotation, scale));
    }
    this.faces.forEach((faces, i) => {
      faces.count = i === shown ? n : 0;
      faces.visible = faces.count > 0;
      faces.instanceMatrix.needsUpdate = true;
    });
  }

  /** What grows at the station goes by the season: its trim is written again, and its boards stay. */
  renew(chunk: ChunkDescription): void {
    if (chunk.near.stations.length > 0) this.writeTrim(chunk);
  }

  private writeTrim(chunk: ChunkDescription): void {
    this.parts = writeStation(this.writer, chunk, this.look.season);
    const { count } = this.writer;
    this.trim.visible = count > 0;
    this.hull.visible = this.parts.outlined > 0;
    if (count > 0) {
      this.bound(count);
      this.trim.computeBoundingSphere();
      for (const name of ['position', 'normal', 'uv']) {
        const attribute = this.geometry.getAttribute(name) as BufferAttribute;
        // No more of it goes to the GPU than this chunk fills.
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, count * 4 * attribute.itemSize);
        attribute.needsUpdate = true;
      }
    }
  }

  /** Set the geometry's bounds (culling) round its first `quads` quads. */
  private bound(quads: number): void {
    const { position: p } = this.writer;
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < quads * 12; i++) {
      const k = i % 3;
      if (p[i]! < lo[k]!) lo[k] = p[i]!;
      if (p[i]! > hi[k]!) hi[k] = p[i]!;
    }
    const sphere = this.geometry.boundingSphere!;
    sphere.center.set((lo[0]! + hi[0]!) / 2, (lo[1]! + hi[1]!) / 2, (lo[2]! + hi[2]!) / 2);
    sphere.radius = Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!) / 2;
  }

  dispose(): void {
    // Materials and the board textures belong to the kind; the geometry and the instances are the slot's.
    this.geometry.dispose();
    this.trim.dispose();
    for (const faces of this.faces) faces.dispose();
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
      // Uploaded at the start (surface.ts, surfaceTextures), blank until the first station paints it in place.
      if (canvas) texture.needsUpdate = true;
      const material = createSurfaceMaterial(look, 'glossPanel', { color: NEUTRAL_ALBEDO, map: texture, ink: 'solid', lamps: { wash: 0.62 }, leaves: LEAF_LIGHT.onBoard });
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
        create: () => new StationLayer(kit, boards, context.look),
        update: () => boards.update(),
        dispose() {
          boards.dispose();
          kit.box.dispose();
          kit.trim.dispose();
          kit.outline.dispose();
        },
      };
    },
  };
}

/** The registered stations layer (render/layers.ts, NEAR_LAYERS). */
export const STATIONS_LAYER: LayerKind<ChunkDescription> = createStationLayerKind();

export type { StationLayer };
