import { FRONT_PAINTERS, SEASON_FRONTS } from '../src/render/fronts/Fronts';
import { SEASON_NOTICES } from '../src/render/fronts/seasonNotices';
import { FACE_FAMILY, Print, type Face, type PrintContext } from '../src/render/posters/print';
import * as figures from '../src/render/posters/figures/figures';
import { seasonSheets } from '../src/render/posters/seasons/table';
import { SHEETS, type Box, type Sheet } from '../src/render/posters/sheets';

/** A character, or figures set as one: the face it is in, its size, and where its foot stands on the sheet, in the sheet's units. */
export interface SetType {
  readonly face: Face;
  readonly text: string;
  readonly size: number;
  readonly x: number;
  readonly y: number;
  /** The box it stands in, on the sheet. */
  readonly box: Box;
}

const FACES = Object.keys(FACE_FAMILY) as Face[];

/** Draw a sheet on a context that draws nothing, and hear what is set in type. Every character is as wide as its size. */
export function typeOf(sheet: Pick<Sheet, 'draw'>, words = true): SetType[] {
  const set: SetType[] = [];
  let font = '';
  let align = 'left';
  let m: readonly [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0];
  const saved: [typeof m, string][] = [];
  const times = (a: number, b: number, c: number, d: number, e: number, f: number): void => {
    const [A, B, C, D, E, F] = m;
    m = [A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d, A * e + C * f + E, B * e + D * f + F];
  };
  const wide = (text: string): number => (/^[!-~]/.test(text) ? text.length * 0.56 : 1);
  const letter = (text: string, x: number, y: number): void => {
    const size = Number(/([\d.]+)px/.exec(font)![1]);
    const left = x - (align === 'center' ? (wide(text) * size) / 2 : 0);
    const corners = [[0, -0.88], [wide(text), -0.88], [0, 0.12], [wide(text), 0.12]].map(([dx, dy]) => [left + dx! * size, y + dy! * size] as const);
    const [across, down] = [corners.map(([cx, cy]) => m[0] * cx + m[2] * cy + m[4]), corners.map(([cx, cy]) => m[1] * cx + m[3] * cy + m[5])];
    set.push({
      face: FACES.find((face) => font.includes(FACE_FAMILY[face]))!,
      text,
      size,
      x: m[0] * x + m[2] * y + m[4],
      y: m[1] * x + m[3] * y + m[5],
      box: [Math.min(...across), Math.min(...down), Math.max(...across), Math.max(...down)],
    });
  };
  const gradient = { addColorStop: () => undefined };
  const drawn: Record<string, unknown> = {
    save: () => saved.push([m, align]),
    restore: () => ([m, align] = saved.pop()!),
    translate: (x: number, y: number) => times(1, 0, 0, 1, x, y),
    scale: (x: number, y: number) => times(x, 0, 0, y, 0, 0),
    rotate: (turn: number) => times(Math.cos(turn), Math.sin(turn), -Math.sin(turn), Math.cos(turn), 0, 0),
    transform: times,
    fillText: letter,
    strokeText: letter,
    measureText: (text: string) => ({ width: 100 * wide(text), actualBoundingBoxLeft: -8, actualBoundingBoxRight: 92 }),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
  };
  const context = new Proxy(drawn, {
    get: (own, key) => own[key as string] ?? (() => undefined),
    set: (own, key, value) => {
      if (key === 'font') font = value as string;
      else if (key === 'textAlign') align = value as string;
      else own[key as string] = value;
      return true;
    },
  });
  const print = new Print(context as unknown as PrintContext, words, 1);
  sheet.draw(print);
  print.finish();
  return set;
}

/** Every character the advertisements and the drawn fronts (render/fronts/) set in each face, in code point order: what the faces' subsets hold. */
export const posterCharacters = (): Record<Face, string> => charactersIn([...Object.values(SHEETS), ...Object.values(FRONT_PAINTERS).map((draw): Drawn => ({ draw: (p) => draw(p) }))]);

/** What the other three seasons' advertisements and notices (#379) set beyond those: what the seasons' own subsets hold. */
export function seasonCharacters(): Record<Face, string> {
  const notices = Object.values(SEASON_NOTICES).flatMap((season) => SEASON_FRONTS.map((name): Drawn => ({ draw: (p) => FRONT_PAINTERS[name](p, season) })));
  const all = charactersIn([...Object.values(seasonSheets(figures)).flatMap((seasons) => Object.values(seasons)), ...notices]);
  const summer = posterCharacters();
  const beyond = (face: Face): string => [...all[face]].filter((character) => !summer[face].includes(character)).join('');
  return { gothic: beyond('gothic'), mincho: beyond('mincho'), round: beyond('round') };
}

type Drawn = Pick<Sheet, 'draw'>;

function charactersIn(sheets: readonly Drawn[]): Record<Face, string> {
  const all = sheets.flatMap((sheet) => typeOf(sheet));
  const of = (face: Face): string => [...new Set(all.filter((set) => set.face === face).flatMap(({ text }) => [...text]))].sort().join('');
  return { gothic: of('gothic'), mincho: of('mincho'), round: of('round') };
}
