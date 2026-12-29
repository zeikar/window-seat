import { DRAWN } from '../../palette';
import { FRONT_CELLS, FRONT_NAMES, FRONT_ROWS, type FrontName } from './layout';
import { MACHINES, MACHINE_HEIGHT, MACHINE_WIDTH, type Box, type MachineMake } from './machines';

/*
 * What of the drawn things shines by night, in the atlas's alpha as the houses' panes have it (surface.ts): 255 for
 * none, less the share of its own light. A machine's window lights its drinks, its head and its picture are lit from behind, the front
 * round them takes some of that light, and the figures, the buttons and the pad are small lamps.
 */

const MAKE_OF: Partial<Record<FrontName, MachineMake>> = { machineBlue: 'blue', machineRed: 'red', machineGreen: 'green' };

/** The shares, over the front in this order. */
export const MACHINE_GLOW = { body: 0.13, head: 0.66, window: 0.8, poster: 0.5, payment: 0.3, flap: 0.07 } as const;

/** Set the alpha of a front's picture, `width` texels wide. */
export function layGlow(name: FrontName, data: Uint8Array | Uint8ClampedArray, width: number): void {
  const [, , w, h] = FRONT_CELLS[name];
  const lay = ([bx, by, bw, bh]: Box, share: number): void => {
    const [x0, x1] = [Math.max(Math.round((bx / MACHINE_WIDTH) * w), 0), Math.min(Math.round(((bx + bw) / MACHINE_WIDTH) * w), w)];
    const [y0, y1] = [Math.max(Math.round((by / MACHINE_HEIGHT) * h), 0), Math.min(Math.round(((by + bh) / MACHINE_HEIGHT) * h), h)];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data[(y * width + x) * 4 + 3] = Math.round(255 * (1 - share));
  };
  const make = MAKE_OF[name];
  lay([0, 0, MACHINE_WIDTH, MACHINE_HEIGHT], make ? MACHINE_GLOW.body : 0);
  if (!make) return;
  for (const part of ['head', 'window', 'poster', 'payment', 'flap'] as const) lay(MACHINES[make][part], MACHINE_GLOW[part]);
}

/** The flat colours that stand for each until it is drawn, and in a test: [the whole, and for a machine its window]. */
const FLAT: Readonly<Record<FrontName, number>> = {
  machineBlue: DRAWN.machines.blue.body[0],
  machineRed: DRAWN.machines.red.body[0],
  machineGreen: DRAWN.machines.green.body[0],
  noticeTrains: DRAWN.notice.papers[0],
  noticeSummer: DRAWN.notice.papers[1],
  bin: DRAWN.bin.body[0],
  clock: DRAWN.clock[0],
  sunflower: DRAWN.petals.sunflower[0],
  sunflowerLeaf: DRAWN.leaves.hydrangea[1],
  sunflowerBud: DRAWN.leaves.hydrangea[1],
  geranium: DRAWN.leaves.planter[1],
  marigold: DRAWN.leaves.planter[1],
  petunia: DRAWN.leaves.planter[1],
  hedge: DRAWN.leaves.hedge[1],
  hydrangeaBlue: DRAWN.leaves.hydrangea[1],
  hydrangeaViolet: DRAWN.leaves.hydrangea[1],
  border: DRAWN.leaves.bed[1],
  catGinger: DRAWN.cats.catGinger.coat[1],
  catBlack: DRAWN.cats.catBlack.coat[1],
  catWhite: DRAWN.cats.catWhite.coat[1],
  catGrey: DRAWN.cats.catGrey.coat[1],
  bark: DRAWN.bark[1],
  oldWood: DRAWN.oldWood[1],
  oldBlue: DRAWN.oldBlue[0],
  turf: DRAWN.turf[1],
  gloryLeaf: DRAWN.glory.leaf[1],
  gloryLeafDeep: DRAWN.glory.leaf[2],
  gloryBlue: DRAWN.glory.blue[0],
  gloryViolet: DRAWN.glory.violet[0],
  gloryPink: DRAWN.glory.pink[0],
  gloryBlueShut: DRAWN.glory.leaf[2],
  gloryVioletShut: DRAWN.glory.leaf[2],
  gloryPinkShut: DRAWN.glory.leaf[2],
};

/** Lay the flat colours into a picture `width` texels wide, the drawn part's first row at `top`. */
export function layFlat(data: Uint8Array, width: number, top: number): void {
  const texels = new Uint32Array(data.buffer, data.byteOffset, data.byteLength / 4);
  const flat = new Uint8Array(4);
  const texel = new Uint32Array(flat.buffer);
  const box = (colour: number, x0: number, y0: number, w: number, h: number): void => {
    flat.set([(colour >> 16) & 255, (colour >> 8) & 255, colour & 255, 255]);
    for (let y = y0; y < y0 + h; y++) texels.fill(texel[0]!, y * width + x0, y * width + x0 + w);
  };
  // Between them dark, and no lamp: a smaller level of the texture takes some of it in.
  box(DRAWN.ink, 0, top, width, FRONT_ROWS);
  for (const name of FRONT_NAMES) {
    const [x, y, w, h] = FRONT_CELLS[name];
    box(FLAT[name], x, top + y, w, h);
    const make = MAKE_OF[name];
    if (make) {
      const [bx, by, bw, bh] = MACHINES[make].window;
      box(DRAWN.window.back[1], x + Math.round((bx / MACHINE_WIDTH) * w), top + y + Math.round((by / MACHINE_HEIGHT) * h), Math.round((bw / MACHINE_WIDTH) * w), Math.round((bh / MACHINE_HEIGHT) * h));
    }
    layGlow(name, data.subarray(((top + y) * width + x) * 4), width);
  }
}
