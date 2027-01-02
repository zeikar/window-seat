import { canvasColor, POSTER } from '../../palette';
import { createRandom, type Random } from '../../sim/random';

/*
 * The printer's shop of the advertisements (sheets.ts): shapes and Japanese type on a Canvas2D
 * context, in the sheet's own units, {@link SHEET_WIDTH} by {@link SHEET_HEIGHT}, whatever its size in texels.
 *
 * Canvas2D sets type in rows only, a character's box beside the next. So the type is set here, character
 * by character: kana and punctuation drawn together by their ink, as a headline's are ({@link Setting.tight}),
 * figures larger than the words round them, and columns from the top down.
 */

export const SHEET_WIDTH = 600;
export const SHEET_HEIGHT = 400;
/** What an ordinary window shows of a sheet in the row over it: from this height down. */
export const SHEET_FOLD = 184;

/** The parts of a 2D context the sheets are drawn with (a test records them). */
export type PrintContext = Pick<
  CanvasRenderingContext2D,
  | 'fillStyle' | 'strokeStyle' | 'lineWidth' | 'lineCap' | 'lineJoin' | 'font' | 'textAlign' | 'textBaseline' | 'globalAlpha'
  | 'beginPath' | 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'bezierCurveTo' | 'arc' | 'ellipse' | 'rect' | 'closePath' | 'fill' | 'stroke' | 'clip'
  | 'fillRect' | 'fillText' | 'strokeText' | 'measureText' | 'setLineDash' | 'createLinearGradient' | 'createRadialGradient'
  | 'save' | 'restore' | 'translate' | 'rotate' | 'scale' | 'transform' | 'setTransform' | 'globalCompositeOperation'
>;

/** The faces the sheets are set in (render/fonts.ts). */
export type Face = 'gothic' | 'mincho' | 'round';

/** The CSS families, one a face. */
export const FACE_FAMILY: Readonly<Record<Face, string>> = {
  gothic: 'Window Seat Gothic',
  mincho: 'Window Seat Mincho',
  round: 'Window Seat Round',
};

/** The family that holds what only the other three seasons' sheets set in a face (#379), asked where the face itself lacks a character. */
export const seasonFamily = (face: Face): string => `${FACE_FAMILY[face]} Seasons`;

/** How a line or a column is set. Lengths are in ems but `size` and `fit`, in the sheet's units. */
export interface Setting {
  readonly face: Face;
  readonly size: number;
  readonly ink: number;
  readonly weight?: number;
  readonly opacity?: number;
  /** Where `x` is on a line: its left end unless given. */
  readonly align?: 'left' | 'centre' | 'right';
  /** Space between characters. */
  readonly track?: number;
  /** How far kana and punctuation close up from their full boxes to their ink, 0 to 1. */
  readonly tight?: number;
  /** A line round the letters: its colour and its width in the sheet's units. */
  readonly edge?: readonly [colour: number, width: number];
  /** The lean of the letters, as a tangent. */
  readonly slant?: number;
  /** The width (a column: the height) a line may take; a longer one is squeezed into it. */
  readonly fit?: number;
}

/** Words, or parts of different sizes on one baseline: each its words and its size over the setting's. */
export type Words = string | readonly (readonly [words: string, scale: number])[];

type Point = readonly [x: number, y: number];
type Paint = number | CanvasGradient;

/** Set as they come, together: figures and Latin letters. */
const LATIN = /[!-~]+| |[^!-~ ]/gu;
/** Lies in the upper right of its box in a column. */
const HANGING = '、。';
const SMALL_KANA = 'ぁぃぅぇぉっゃゅょァィゥェォッャュョ';
/** Turned on its side in a column. */
const TURNED = 'ー〜()〔〕「」-';
/** Half a box at the least, for these. */
const HALF = '、。・';
/** The baseline's depth under the middle of an em box. */
const MIDDLE = 0.38;

/** One character's advance and the ink's left side in it (em). */
interface Glyph {
  readonly text: string;
  readonly advance: number;
  readonly shift: number;
}

export class Print {
  /** The sheet's own chance, the same each time it is printed. */
  readonly random: Random;
  private readonly metrics = new Map<string, readonly [width: number, left: number, right: number]>();

  /**
   * `words`: whether the faces are there; without them bars stand for the lines. `rough`: the quick printing at
   * the start, too small for the pen's finest lines.
   */
  constructor(
    readonly c: PrintContext,
    readonly words: boolean,
    seed: number,
    readonly rough = false,
  ) {
    this.random = createRandom(seed);
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    c.lineJoin = 'round';
    c.lineCap = 'round';
  }

  // ---- Shapes ----

  private paint(paint: Paint, opacity: number): string | CanvasGradient {
    return typeof paint === 'number' ? canvasColor(paint, opacity) : paint;
  }

  fill(paint: Paint, opacity = 1): void {
    this.c.fillStyle = this.paint(paint, opacity);
    this.c.fill();
  }

  stroke(paint: Paint, width: number, opacity = 1): void {
    this.c.strokeStyle = this.paint(paint, opacity);
    this.c.lineWidth = width;
    this.c.stroke();
  }

  /** A gradient down from `y0` to `y1` through the colours, evenly, or each at its own place; with an opacity where one fades. */
  down(y0: number, y1: number, ...stops: readonly (number | readonly [colour: number, at: number, opacity?: number])[]): CanvasGradient {
    return this.blend(this.c.createLinearGradient(0, y0, 0, y1), stops);
  }

  across(x0: number, x1: number, ...stops: readonly (number | readonly [colour: number, at: number, opacity?: number])[]): CanvasGradient {
    return this.blend(this.c.createLinearGradient(x0, 0, x1, 0), stops);
  }

  round(x: number, y: number, r: number, ...stops: readonly (number | readonly [colour: number, at: number, opacity?: number])[]): CanvasGradient {
    return this.blend(this.c.createRadialGradient(x, y, 0, x, y, r), stops);
  }

  private blend(gradient: CanvasGradient, stops: readonly (number | readonly [number, number, number?])[]): CanvasGradient {
    stops.forEach((stop, i) => {
      const [colour, at, opacity] = typeof stop === 'number' ? [stop, i / Math.max(stops.length - 1, 1), 1] : stop;
      gradient.addColorStop(at, canvasColor(colour, opacity));
    });
    return gradient;
  }

  /** The whole sheet, and past its edges, where a smaller picture of it takes them in. */
  ground(paint: Paint): void {
    this.box(-20, -20, SHEET_WIDTH + 40, SHEET_HEIGHT + 40, paint);
  }

  /** Tint what is printed so far with the paper: a figure and its sky are drawn on pure white, and the paper is a step under it. */
  onPaper(): void {
    this.c.globalCompositeOperation = 'multiply';
    this.ground(POSTER.print.paper);
    this.c.globalCompositeOperation = 'source-over';
  }

  box(x: number, y: number, w: number, h: number, paint: Paint, opacity = 1): void {
    this.c.fillStyle = this.paint(paint, opacity);
    this.c.fillRect(x, y, w, h);
  }

  /** A path of a rounded box. */
  rounded(x: number, y: number, w: number, h: number, r: number): this {
    const { c } = this;
    const k = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + k, y);
    c.lineTo(x + w - k, y);
    c.quadraticCurveTo(x + w, y, x + w, y + k);
    c.lineTo(x + w, y + h - k);
    c.quadraticCurveTo(x + w, y + h, x + w - k, y + h);
    c.lineTo(x + k, y + h);
    c.quadraticCurveTo(x, y + h, x, y + h - k);
    c.lineTo(x, y + k);
    c.quadraticCurveTo(x, y, x + k, y);
    c.closePath();
    return this;
  }

  oval(x: number, y: number, rx: number, ry = rx, turn = 0, from = 0, to = Math.PI * 2): this {
    this.c.beginPath();
    this.c.ellipse(x, y, rx, ry, turn, from, to);
    return this;
  }

  /** A path through corners, closed unless `open`. */
  corners(points: readonly Point[], open = false): this {
    const { c } = this;
    c.beginPath();
    points.forEach(([x, y], i) => (i === 0 ? c.moveTo(x, y) : c.lineTo(x, y)));
    if (!open) c.closePath();
    return this;
  }

  /** A path bent softly through points, closed unless `open`. */
  curve(points: readonly Point[], open = false): this {
    const { c } = this;
    const n = points.length;
    const at = (i: number): Point => points[open ? Math.min(Math.max(i, 0), n - 1) : (i + n) % n]!;
    c.beginPath();
    c.moveTo(...at(0));
    for (let i = 0; i < (open ? n - 1 : n); i++) {
      const [p, a, b, q] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
      c.bezierCurveTo(a[0] + (b[0] - p[0]) / 6, a[1] + (b[1] - p[1]) / 6, b[0] - (q[0] - a[0]) / 6, b[1] - (q[1] - a[1]) / 6, b[0], b[1]);
    }
    if (!open) c.closePath();
    return this;
  }

  /** Land from a line of heights down to `foot`, drawn as a soft ridge. */
  ridge(heights: readonly Point[], foot: number, paint: Paint, opacity = 1): void {
    const { c } = this;
    this.curve(heights, true);
    c.lineTo(heights.at(-1)![0], foot);
    c.lineTo(heights[0]![0], foot);
    c.closePath();
    this.fill(paint, opacity);
  }

  /** Flat strokes of a broad brush, tapering to both ends, scattered over a box: streaks of cloud, grass, ripples. */
  dabs(x: number, y: number, w: number, h: number, count: number, long: number, thick: number, paint: number, opacity: number): void {
    const { c, random } = this;
    c.beginPath();
    for (let i = 0; i < count; i++) {
      const [px, py, l] = [x + random.next() * w, y + random.next() * h, long * (0.4 + random.next() * 0.6)];
      const [t, belly] = [thick * (0.5 + random.next() * 0.5), (random.next() - 0.5) * l * 0.4];
      c.moveTo(px - l / 2, py);
      c.quadraticCurveTo(px + belly, py - t, px + l / 2, py);
      c.quadraticCurveTo(px + belly, py + t * 0.6, px - l / 2, py);
    }
    this.fill(paint, opacity);
  }

  /** Draw something moved, turned and scaled: its origin at (x, y). */
  at(x: number, y: number, turn: number, scale: number, draw: () => void): void {
    const { c } = this;
    c.save();
    c.translate(x, y);
    c.rotate(turn);
    c.scale(scale, scale);
    draw();
    c.restore();
  }

  /** Draw something inside the path made by `shape` alone. */
  inside(shape: () => unknown, draw: () => void): void {
    this.c.save();
    shape();
    this.c.clip();
    draw();
    this.c.restore();
  }

  // ---- Type ----

  /** A line of words, its baseline at `y`. Returns its width. */
  line(words: Words, x: number, y: number, setting: Setting): number {
    const parts = typeof words === 'string' ? ([[words, 1]] as const) : words;
    const { size, track = 0, align = 'left' } = setting;
    const set = parts.map(([text, scale]) => {
      const glyphs = this.glyphs(text, setting);
      return { scale, glyphs, width: glyphs.reduce((sum, g) => sum + g.advance + track, 0) * size * scale };
    });
    const natural = set.reduce((sum, part) => sum + part.width, 0) - track * size * (parts.at(-1)?.[1] ?? 1);
    const squeeze = setting.fit && natural > setting.fit ? setting.fit / natural : 1;
    const width = natural * squeeze;
    const { c } = this;
    c.save();
    c.translate(x - (align === 'left' ? 0 : align === 'right' ? width : width / 2), y);
    c.transform(squeeze, 0, -(setting.slant ?? 0), 1, 0, 0);
    if (!this.words) this.bar(0, -size * (MIDDLE + 0.24), natural, size * 0.48, setting);
    else {
      // The edge of all the letters first, so that none lies on its neighbour.
      for (const edge of setting.edge ? [true, false] : [false]) {
        let pen = 0;
        for (const { scale, glyphs } of set) {
          c.font = this.font(setting, size * scale);
          for (const g of glyphs) {
            this.letter(g.text, pen + g.shift * size * scale, 0, setting, edge);
            pen += (g.advance + track) * size * scale;
          }
        }
      }
    }
    c.restore();
    return width;
  }

  /** A column of words from the top down, its middle at `x` and its first box's top at `y`. Returns its height. */
  column(words: string, x: number, y: number, setting: Setting): number {
    const { size, track = 0, tight = 0, fit } = setting;
    const cells = [...words.matchAll(/[0-9]+|[A-Za-z]|./gu)].map(([text]) => {
      const kana = /[ぁ-ヿ]/.test(text);
      return { text, advance: text === ' ' ? 0.4 : HALF.includes(text) ? 1 - 0.5 * Math.max(tight, 0.4) : kana ? 1 - 0.12 * tight : 1 };
    });
    const natural = (cells.reduce((sum, cell) => sum + cell.advance + track, 0) - track) * size;
    const squeeze = fit && natural > fit ? fit / natural : 1;
    const { c } = this;
    c.save();
    c.translate(x, y);
    c.scale(1, squeeze);
    if (!this.words) this.bar(-size * 0.24, 0, size * 0.48, natural, setting);
    else {
      c.font = this.font(setting, size);
      c.textAlign = 'center';
      for (const edge of setting.edge ? [true, false] : [false]) {
        let pen = 0;
        for (const { text, advance } of cells) {
          // The box is as tall as its advance: the character stands in the middle of it.
          const middle = pen + (HALF.includes(text) && text !== '・' ? size / 2 : (advance * size) / 2);
          c.save();
          c.translate(0, middle);
          if (HANGING.includes(text)) c.translate(size * 0.6, -size * 0.56);
          else if (SMALL_KANA.includes(text)) c.translate(size * 0.09, -size * 0.07);
          else if (TURNED.includes(text)) {
            c.rotate(Math.PI / 2);
            if (text === 'ー' || text === '〜') c.scale(1, -1);
          } else if (/^[0-9]{2,}$/.test(text)) c.scale(text.length > 2 ? 0.62 : 0.85, 1);
          this.letter(text, 0, size * MIDDLE, setting, edge);
          c.restore();
          pen += (advance + track) * size;
        }
      }
    }
    c.restore();
    return natural * squeeze;
  }

  private letter(text: string, x: number, y: number, { ink, opacity = 1, edge }: Setting, edging: boolean): void {
    const { c } = this;
    if (text === ' ') return;
    if (edging && edge) {
      c.strokeStyle = canvasColor(edge[0]);
      c.lineWidth = edge[1] * 2;
      c.strokeText(text, x, y);
    } else {
      c.fillStyle = canvasColor(ink, opacity);
      c.fillText(text, x, y);
    }
  }

  private bar(x: number, y: number, w: number, h: number, { ink, opacity = 1 }: Setting): void {
    this.rounded(x, y, w, h, Math.min(w, h) / 2).fill(ink, opacity * 0.42);
  }

  private font({ face, weight = 700 }: Setting, size: number): string {
    return `${weight} ${size}px "${FACE_FAMILY[face]}", "${seasonFamily(face)}"`;
  }

  /** The characters of a line, each with its place. */
  private glyphs(words: string, setting: Setting): Glyph[] {
    const { tight = 0 } = setting;
    return [...words.matchAll(LATIN)].map(([text]) => {
      if (text === ' ') return { text, advance: 0.42, shift: 0 };
      const latin = /^[!-~]/.test(text);
      if (!this.words) return { text, advance: latin ? text.length * 0.56 : HALF.includes(text) ? 1 - tight * 0.5 : 1 - tight * 0.08, shift: 0 };
      const [width, left, right] = this.measure(text, setting);
      if (latin || width < 0.9) return { text, advance: width, shift: 0 };
      // From its box to its ink with a hair of room at each side.
      const room = 0.045;
      const [near, far] = [left - room, right + room];
      const least = HALF.includes(text) ? 0.5 : 0;
      const spare = Math.max(least - (far - near), 0);
      const [from, to] = [near - (text === '・' ? spare / 2 : 0), far + (text === '・' ? spare / 2 : spare)];
      return { text, advance: 1 + (to - from - 1) * tight, shift: -from * tight };
    });
  }

  /** A character's width and its ink's two sides (em). */
  private measure(text: string, setting: Setting): readonly [number, number, number] {
    const key = `${setting.face} ${setting.weight ?? 700} ${text}`;
    let found = this.metrics.get(key);
    if (!found) {
      this.c.font = this.font(setting, 100);
      const m = this.c.measureText(text);
      found = [m.width / 100, -m.actualBoundingBoxLeft / 100, m.actualBoundingBoxRight / 100];
      this.metrics.set(key, found);
    }
    return found;
  }

  // ---- The press ----

  /** What makes a drawing a print hung under lamps: a film over the inks, a gloss from above, a shade at the edges, and the paper's slight roll. */
  finish(): void {
    const ink = POSTER.print;
    this.ground(this.down(0, SHEET_HEIGHT, [ink.film, 0, 0.1], [ink.film, 0.5, 0.05], [ink.edge, 1, 0.09]));
    const at = 0.25 + this.random.next() * 0.5;
    const [to, foot] = [SHEET_WIDTH, SHEET_HEIGHT * 0.5];
    // Each is laid only where it shows: a gradient over the whole sheet costs as much as a drawing.
    const sweep = this.blend(this.c.createLinearGradient(0, 0, to, foot), [[ink.gloss, 0, 0], [ink.gloss, at - 0.16, 0], [ink.gloss, at, 0.055], [ink.gloss, at + 0.1, 0], [ink.gloss, 1, 0]]);
    const [near, far] = [at - 0.16, at + 0.1].map((share) => (share * (to * to + foot * foot)) / to);
    const drift = ((SHEET_HEIGHT + 40) * foot) / to;
    this.box(near! - drift, -20, far! - near! + drift + 20, SHEET_HEIGHT + 40, sweep);
    const edges = this.across(0, SHEET_WIDTH, [ink.edge, 0, 0.1], [ink.edge, 0.025, 0], [ink.edge, 0.975, 0], [ink.edge, 1, 0.12]);
    for (const x of [-20, SHEET_WIDTH * 0.975]) this.box(x, -20, SHEET_WIDTH * 0.025 + 20, SHEET_HEIGHT + 40, edges);
  }
}
