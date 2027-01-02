import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DataTexture } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { typeOf } from '../../../scripts/poster-characters';
import { cmapCodePoints, readWoff2 } from '../../../scripts/woff2';
import { DRAWN } from '../../palette';
import { Print, type Face, type PrintContext } from '../posters/print';
import type { PosterSurface } from '../posters/Posters';
import { frontUpload } from '../posters/upload';
import { frontCell, frontPart, plantCell, STATION_ATLAS_HEIGHT, STATION_ATLAS_SIZE } from '../stationAtlas';
import { MACHINE_RECESS_M, TrimWriter } from '../stationMesh';
import { CATS, CAT_OUTLINE } from './cat';
import { budAt, catAt, clumpAt, clumpEnd, dialAt, kindAt, PLANTER_KINDS, sunflowerAt, sunflowerLeafAt } from './clumpMesh';
import { DRINK_KINDS, DRINK_MM, drink, RED_LABEL } from './drinks';
import { FRONT_PAINTERS, Fronts, SEASON_FRONTS, type SendCell } from './Fronts';
import { layGlow } from './glow';
import { flowerShape } from './leaves';
import { FRONT_CELLS, FRONT_NAMES, FRONT_ROWS, frontHeight, plantMargins, plantSize, type FrontName } from './layout';
import { MACHINE_CELLS, machineBody, machineFront } from './machineMesh';
import { CASE_SIDE, MACHINES, type Box, type MachineMake } from './machines';
import { SEASON_NOTICES } from './seasonNotices';
import { CLUMPS, FAR_OUTLINES, MOUNDS, OUTLINES, outlineAt } from './plants';

const MAKES = Object.keys(MACHINES) as MachineMake[];

/** What a painter asks of its context: each call's name, and the colour a line or a fill is in. */
function askedOf(draw: (p: Print) => void): { name: string; colour?: unknown }[] {
  const asked: { name: string; colour?: unknown }[] = [];
  const own: Record<string, unknown> = {};
  const context = new Proxy(own, {
    get: (_, key) => (key in own ? own[key as string] : (): unknown => {
      asked.push({ name: String(key), colour: key === 'stroke' ? own.strokeStyle : key === 'fill' ? own.fillStyle : undefined });
      return key === 'measureText' ? { width: 50, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 50 } : { addColorStop: () => undefined };
    }),
  });
  draw(new Print(context as unknown as PrintContext, true, 1));
  return asked;
}

describe('the cells of what is drawn', () => {
  it('lie within their rows of the atlas, clear of each other', () => {
    for (const name of FRONT_NAMES) {
      const [x, y, w, h] = FRONT_CELLS[name];
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x + w).toBeLessThanOrEqual(STATION_ATLAS_SIZE);
      expect(y + h).toBeLessThanOrEqual(FRONT_ROWS);
      for (const other of FRONT_NAMES) {
        if (other === name) continue;
        const [ox, oy, ow, oh] = FRONT_CELLS[other];
        expect(x < ox + ow && ox < x + w && y < oy + oh && oy < y + h, `${name} over ${other}`).toBe(false);
      }
    }
    expect(FRONT_ROWS + STATION_ATLAS_SIZE).toBe(STATION_ATLAS_HEIGHT);
  });

  it('give a machine’s front the texels it takes on a dense screen: twice as many across as it had, and more', () => {
    for (const make of MAKES) expect(FRONT_CELLS[MACHINE_CELLS[make]][2]).toBeGreaterThanOrEqual(2 * 104);
  });
});

describe('what is written on them', () => {
  // The very faces that are shipped, not what they are to be cut to.
  const held = Object.fromEntries((['gothic', 'mincho', 'round'] as const).map((face) => [face, cmapCodePoints(readWoff2(new Uint8Array(readFileSync(fileURLToPath(new URL(`../../assets/fonts/poster-${face}.woff2`, import.meta.url))))))])) as Record<Face, Set<number>>;

  it.each(FRONT_NAMES)('%s: in the faces there are, with no telephone number and no address on the web, and nothing without them', (name) => {
    const set = typeOf({ draw: FRONT_PAINTERS[name] });
    for (const face of ['gothic', 'mincho', 'round'] as Face[]) {
      const used = new Set(set.filter((type) => type.face === face).flatMap(({ text }) => [...text]));
      expect([...used].filter((c) => !held[face].has(c.codePointAt(0)!)), face).toEqual([]);
    }
    expect(set.map(({ text }) => text).join('')).not.toMatch(/[0-9]+-[0-9]+|電話|www|http|@|\.[a-z]/i);
    expect(typeOf({ draw: FRONT_PAINTERS[name] }, false)).toEqual([]);
  });
});

describe('the machines', () => {
  it('are three makes that differ, their parts inside the front and apart, more kinds of drink than one in every window', () => {
    expect(new Set(MAKES.map((make) => MACHINES[make].window.join())).size).toBe(MAKES.length);
    for (const make of MAKES) {
      const { head, window, payment, poster, flap, rows } = MACHINES[make];
      const parts: Box[] = [head, window, payment, poster, flap];
      parts.forEach(([x, y, w, h], i) => {
        expect(x >= 0 && y >= 0 && x + w <= 900 && y + h <= 1800).toBe(true);
        for (const [ox, oy, ow, oh] of parts.slice(i + 1)) expect(x < ox + ow && ox < x + w && y < oy + oh && oy < y + h).toBe(false);
      });
      expect(new Set(rows.flat()).size).toBeGreaterThanOrEqual(4);
    }
  });

  it('show every drink whole from a seat beside them: the case has side walls as deep as the frame hides, and each drink its own room between them', () => {
    // From up to 45 degrees aside.
    expect(MACHINE_RECESS_M * 1000).toBeLessThanOrEqual(CASE_SIDE);
    for (const make of MAKES) {
      const { window, rows } = MACHINES[make];
      for (const kinds of rows) for (const kind of kinds) expect(DRINK_MM[kind][0], `${make}: ${kind}`).toBeLessThanOrEqual((window[2] - 2 * CASE_SIDE) / kinds.length);
    }
  });

  it('look like no maker’s: no red label has a line drawn across it, and the red head no sweep', () => {
    const lines = (colours: number, look: number): number => DRINK_KINDS.reduce((sum, kind) => sum + askedOf((p) => drink(p, 0, 0, kind, colours, look)).filter(({ name }) => name === 'stroke').length, 0);
    const [red] = DRAWN.drinks[RED_LABEL]!;
    expect((red >> 16) - ((red >> 8) & 255)).toBeGreaterThan(100);
    // All that is drawn as a line is each one's own outline.
    for (let look = 0; look < 10; look++) expect(lines(RED_LABEL, look), `look ${look}`).toBe(DRINK_KINDS.length);
    expect(lines(0, 0)).toBeGreaterThan(DRINK_KINDS.length);
    for (let colours = 0; colours < DRAWN.drinks.length; colours++) {
      for (let look = 0; look < 5; look++) expect(askedOf((p) => drink(p, 0, 0, 'can', colours, look)).some(({ name }) => name === 'bezierCurveTo')).toBe(false);
    }
    expect(askedOf(FRONT_PAINTERS.machineRed).some(({ name }) => name === 'bezierCurveTo')).toBe(false);
  });

  it('stand their window back in the front behind four reveals, the rest flat and whole, in the picture’s own shape', () => {
    for (const make of MAKES) {
      const quads = machineFront(make, 0.9, 1.8, 0.05);
      const [wx, wy, ww, wh] = MACHINES[make].window;
      const area = (z: number): number => quads.filter((q) => q.corners.every((c) => Math.abs(c[2] - z) < 1e-9)).reduce((sum, { corners: [a, , c] }) => sum + Math.abs((c[0] - a[0]) * (c[1] - a[1])), 0);
      expect(area(-0.05)).toBeCloseTo((ww * wh) / 1e6, 6);
      expect(area(0)).toBeCloseTo(0.9 * 1.8 - (ww * wh) / 1e6, 6);
      expect(quads.filter((q) => q.facing[2] === 0)).toHaveLength(4);
      // One from farther off is a quad of the whole picture.
      const cellOf = frontPart(MACHINE_CELLS[make], [0, 0, 900, 1800]);
      const far = machineFront(make, 0.9, 1.8);
      expect(far).toHaveLength(1);
      expect(far[0]!.uvs[0]).toEqual([cellOf.u1, cellOf.v0]);
      expect(far[0]!.corners[0]).toEqual([-0.45, 0, 0]);
      // Read left to right on screen, the world a mirror image: the picture's left at +x.
      const back = quads.find((q) => q.corners.every((c) => c[2] === -0.05))!;
      const cell = frontPart(MACHINE_CELLS[make], MACHINES[make].window);
      back.corners.forEach(([x, y], i) => {
        expect(back.uvs[i]).toEqual([x > (0.5 - (wx + ww / 2) / 900) * 0.9 ? cell.u0 : cell.u1, y > (1 - (wy + wh / 2) / 1800) * 1.8 ? cell.v1 : cell.v0]);
      });
    }
  });

  it('shine by night from their windows, their heads and their pictures, less from the rest, and nothing else does', () => {
    for (const name of FRONT_NAMES) {
      const [, , w, h] = FRONT_CELLS[name];
      const data = new Uint8Array(w * h * 4).fill(9);
      layGlow(name, data, w);
      const share = ([x, y, bw, bh]: Box): number => 1 - data[(Math.floor(((y + bh / 2) / 1800) * h) * w + Math.floor(((x + bw / 2) / 900) * w)) * 4 + 3]! / 255;
      const make = MAKES.find((m) => MACHINE_CELLS[m] === name);
      if (!make) {
        for (let i = 3; i < data.length; i += 4) expect(data[i]).toBe(255);
        continue;
      }
      const { window, head, poster, flap } = MACHINES[make];
      expect(share(window)).toBeGreaterThan(0.7);
      for (const lit of [head, poster]) expect(share(lit)).toBeGreaterThan(3 * share(flap));
      expect(share([20, 1470, 20, 20])).toBeLessThan(0.2);
    }
  });

  it('are plain where their sides take their colour', () => {
    for (const make of MAKES) {
      const { u0, u1, v0, v1 } = machineBody(make);
      for (const part of ['head', 'window', 'payment', 'poster', 'flap'] as const) {
        const cell = frontPart(MACHINE_CELLS[make], MACHINES[make][part]);
        expect(u0 < cell.u1 && u1 > cell.u0 && v0 < cell.v1 && v1 > cell.v0).toBe(false);
      }
    }
  });
});

describe('the plants', () => {
  /** The quads a writer took, as corners and their places in the atlas. */
  const drawn = (write: (w: TrimWriter) => void): { x: number; y: number; z: number; u: number; v: number }[] => {
    const w = new TrimWriter(200);
    write(w);
    expect(w.dropped).toBe(0);
    return Array.from({ length: w.count * 4 }, (_, i) => ({ x: w.position[i * 3]!, y: w.position[i * 3 + 1]!, z: w.position[i * 3 + 2]!, u: w.uv[i * 2]!, v: w.uv[i * 2 + 1]! }));
  };

  it('are cut along the outline they are drawn in, from the soil up, and never level', () => {
    for (const name of CLUMPS) {
      const cell = plantCell(name);
      for (const [line, far] of [[OUTLINES[name], false], [FAR_OUTLINES[name], true]] as const) {
        const tops = line.map(([, top]) => top);
        expect(Math.max(...tops)).toBeLessThan(1);
        expect(Math.max(...tops)).toBeGreaterThan(0.75);
        if (!far) expect(new Set(tops.map((y) => y.toFixed(3))).size).toBeGreaterThan(tops.length / 2);
        for (const [x, top, foot] of line) {
          expect(foot >= 0 && foot < top).toBe(true);
          expect(outlineAt(line, x)[0]).toBeCloseTo(top, 9);
        }
        for (const { x, y, z, u, v } of drawn((w) => clumpAt(w, name, { x0: 2, x1: 3, foot: 1, height: 0.5, lateral: 6, lean: 0.1, far }))) {
          const h = (y - 1) / 0.5;
          expect(u).toBeCloseTo(cell.u0 + (cell.u1 - cell.u0) * (x - 2), 5);
          expect(v).toBeCloseTo(cell.v0 + (cell.v1 - cell.v0) * h, 5);
          expect(outlineAt(line, x - 2).some((edge) => Math.abs(h - edge) < 1e-5)).toBe(true);
          expect(z).toBeCloseTo(-(6 + 0.1 * h), 5);
        }
      }
    }
  });

  it('are mounds that come down to the soil at both ends, with every flower whole inside the cell and the outline', () => {
    for (const [name, { from, to, flowers }] of Object.entries(MOUNDS) as [keyof typeof MOUNDS, (typeof MOUNDS)[keyof typeof MOUNDS]][]) {
      const [wide, high] = plantSize(name);
      const line = OUTLINES[name];
      const tallest = Math.max(...line.map(([, top]) => top));
      // Its leaves lie out past it at the sides: where it starts, it is about half as high at the most.
      for (const x of [from, to]) expect(outlineAt(line, x / wide)[0], `${name} at ${x}`).toBeLessThan(0.55 * tallest);
      for (const flower of flowers) {
        for (const [x, y] of flowerShape(flower)) {
          expect(x >= 0 && x <= wide && y >= 0 && y <= high, `${name}: ${x}, ${y}`).toBe(true);
          expect(y / high, `${name} at ${x}`).toBeLessThanOrEqual(outlineAt(line, x / wide)[0] + 0.012);
        }
      }
    }
  });

  it('keep their own ink round them in the atlas, and the hedge its own next copy, so that no smaller level takes in a neighbour', () => {
    for (const name of CLUMPS) {
      const [side, end] = plantMargins(name);
      expect(Math.min(side, end)).toBeGreaterThanOrEqual(4);
      const [own, all] = [plantCell(name), frontCell(name)];
      expect((own.u0 - all.u0) * STATION_ATLAS_SIZE).toBeGreaterThan(side - 1.01);
      expect((all.u1 - own.u1) * STATION_ATLAS_SIZE).toBeGreaterThan(side - 1.01);
      expect((own.v0 - all.v0) * STATION_ATLAS_HEIGHT).toBeGreaterThan(end - 1.01);
      expect((all.v1 - own.v1) * STATION_ATLAS_HEIGHT).toBeGreaterThan(end - 1.01);
    }
    expect(plantMargins('hedge')[0]).toBeGreaterThanOrEqual(8);
    for (const line of [OUTLINES.hedge, FAR_OUTLINES.hedge]) expect(outlineAt(line, 0)).toEqual(outlineAt(line, 1));
  });

  it('end a hedge in leaves that stand past where it is cut, by turns farther and less far, all on one side', () => {
    const place = { x0: 0, x1: 1.08, foot: 0, height: 0.9, lateral: 6 };
    for (const out of [1, -1] as const) {
      const xs = drawn((w) => clumpEnd(w, 'hedge', place, 0.5, out, 0.04)).map(({ x }) => (x - 0.5) * out);
      expect(Math.min(...xs)).toBeCloseTo(0, 5);
      expect(Math.max(...xs)).toBeCloseTo(0.04, 5);
      expect(new Set(xs.map((x) => x.toFixed(4))).size).toBeGreaterThan(4);
    }
  });

  it('are joined by the cats on the benches, cut along their ears and backs and looking either way', () => {
    const xs = CAT_OUTLINE.map(([x]) => x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(xs[0]).toBeGreaterThan(0);
    expect(xs.at(-1)).toBeLessThan(1);
    // Two ears stand over the back.
    const tips = CAT_OUTLINE.filter(([x, y], i) => x > 0.6 && y > CAT_OUTLINE[i - 1]![1] && y > (CAT_OUTLINE[i + 1]?.[1] ?? 0));
    expect(tips).toHaveLength(2);
    for (const [, y] of CAT_OUTLINE) expect(y > 0 && y < 1).toBe(true);
    for (const name of CATS) {
      const cell = frontPart(name, [0, 0, FRONT_CELLS[name][4], frontHeight(name)]);
      for (const flip of [false, true]) {
        for (const { x, y, z, u, v } of drawn((w) => catAt(w, name, 2, 3, 1, 0.5, 6, flip))) {
          expect(u).toBeCloseTo(cell.u0 + (cell.u1 - cell.u0) * (flip ? 3 - x : x - 2), 5);
          expect(v).toBeCloseTo(cell.v0 + (cell.v1 - cell.v0) * ((y - 1) / 0.5), 5);
          expect(z).toBeLessThanOrEqual(-6 + 1e-6);
        }
      }
    }
  });

  it('are cut off where something stands, turned round where they are flipped, and coarser farther off', () => {
    const cut = drawn((w) => clumpAt(w, 'hedge', { x0: 0, x1: 1, from: 0.25, to: 0.6, foot: 0, height: 1, lateral: 6 }));
    expect(Math.min(...cut.map(({ x }) => x))).toBeCloseTo(0.25, 6);
    expect(Math.max(...cut.map(({ x }) => x))).toBeCloseTo(0.6, 6);
    const place = { x0: 0, x1: 1, foot: 0, height: 1, lateral: 6 };
    const [plain, flipped] = [drawn((w) => clumpAt(w, 'border', place)), drawn((w) => clumpAt(w, 'border', { ...place, flip: true }))];
    const { u0, u1 } = plantCell('border');
    for (const { x, u } of plain) expect((u - u0) / (u1 - u0)).toBeCloseTo(x, 4);
    for (const { x, u } of flipped) expect((u - u0) / (u1 - u0)).toBeCloseTo(1 - x, 4);
    expect(drawn((w) => clumpAt(w, 'border', { ...place, far: true })).length).toBeLessThan(plain.length / 2);
  });

  it('have round heads and dials whose pictures read the right way round on screen', () => {
    for (const [name, write] of [
      ['sunflower', (w) => sunflowerAt(w, 1, 2, 6, 0.2, true)],
      ['sunflower', (w) => sunflowerAt(w, 1, 2, 6, 0.2, false)],
      ['clock', (w) => dialAt(w, 1, 2, 6, 0.2)],
    ] as [FrontName, (w: TrimWriter) => void][]) {
      const cell = frontPart(name, [0, 0, 100, 100]);
      for (const { x, y, u, v } of drawn(write)) {
        expect(Math.hypot(x - 1, y - 2)).toBeLessThanOrEqual(0.2 + 1e-6);
        expect(u).toBeCloseTo((cell.u0 + cell.u1) / 2 - ((x - 1) / 0.4) * (cell.u1 - cell.u0), 2);
        expect(v).toBeCloseTo((cell.v0 + cell.v1) / 2 + ((y - 2) / 0.4) * (cell.v1 - cell.v0), 2);
      }
    }
  });

  it('have leaves and buds on the sunflowers that lie in their own cells, a leaf hanging from its stem to the side it is on, and heads narrower as they turn aside', () => {
    const within = (name: FrontName, points: { u: number; v: number }[]): void => {
      const { u0, u1, v0, v1 } = frontCell(name);
      for (const { u, v } of points) expect(u > u0 - 0.002 && u < u1 + 0.002 && v > v0 - 0.002 && v < v1 + 0.002).toBe(true);
    };
    for (const near of [true, false]) {
      for (const out of [1, -1] as const) {
        const leaf = drawn((w) => sunflowerLeafAt(w, 1, 2, 6, out, 0.2, near));
        within('sunflowerLeaf', leaf);
        for (const { x } of leaf) expect((x - 1) * out).toBeGreaterThan(-0.06);
        expect(Math.max(...leaf.map(({ x }) => (x - 1) * out))).toBeGreaterThan(0.12);
        if (near) expect(leaf.reduce((tip, c) => ((c.x - tip.x) * out > 0 ? c : tip)).y).toBeLessThan(2);
      }
    }
    within('sunflowerBud', drawn((w) => budAt(w, 1, 2, 6, 0.07)));
    const width = (turn: number): number => {
      const xs = drawn((w) => sunflowerAt(w, 1, 2, 6, 0.2, true, turn)).map(({ x }) => x);
      return Math.max(...xs) - Math.min(...xs);
    };
    expect(width(0.5)).toBeCloseTo(width(0) * Math.cos(0.5), 3);
  });

  it('are of every kind along a line', () => {
    expect(new Set(Array.from({ length: 40 }, (_, i) => kindAt(PLANTER_KINDS, i * 731.7))).size).toBe(PLANTER_KINDS.length);
    // Before the line's start and however far along it too.
    for (const at of [-392.2, 3e11 + 16.6]) expect(PLANTER_KINDS).toContain(kindAt(PLANTER_KINDS, at));
  });
});

describe('Fronts', () => {
  /** An atlas, a canvas whose picture is one number throughout, a new one each time it is asked, and idle moments the test gives. */
  function shop(send?: SendCell) {
    const data = new Uint8Array(STATION_ATLAS_SIZE * STATION_ATLAS_HEIGHT * 4);
    const texture = new DataTexture(data, STATION_ATLAS_SIZE, STATION_ATLAS_HEIGHT);
    let letters = 0;
    let pictures = 0;
    const surfaces: [number, number][] = [];
    const gradient = { addColorStop: () => undefined };
    const surface = (width: number, height: number): PosterSurface => {
      surfaces.push([width, height]);
      const context = new Proxy({} as Record<string, unknown>, {
        get: (own, key) => {
          if (key === 'fillText') return () => letters++;
          if (key === 'measureText') return () => ({ width: 100, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 100 });
          if (key === 'getImageData') return (_x: number, _y: number, w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(++pictures) });
          if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => gradient;
          return own[key as string] ?? (() => undefined);
        },
      });
      return { image: { width, height } as unknown as TexImageSource, context: context as unknown as PosterSurface['context'] };
    };
    const waiting: ((left: () => number) => void)[] = [];
    const onDrawn = vi.fn();
    const fronts = new Fronts(texture, { surface, idle: (work) => void waiting.push(work), onDrawn, ...(send ? { send } : {}) });
    const moment = (): boolean => {
      const work = waiting.shift();
      work?.(() => 0);
      return work !== undefined;
    };
    return { data, texture, fronts, moment, onDrawn, surfaces, letters: () => letters };
  }
  const all = (moment: () => boolean): number => {
    let moments = 0;
    while (moment()) moments++;
    return moments;
  };

  it('draws one an idle moment once the faces have come, into the atlas’s picture and the texture, on one small canvas', () => {
    const sent: { x: number; y: number; width: number; height: number; last: boolean }[] = [];
    const { data, texture, fronts, moment, onDrawn, surfaces, letters } = shop((_, { width, height }, x, y, last) => sent.push({ x, y, width, height, last }));
    const { version } = texture;
    expect(moment()).toBe(false);
    fronts.fontsReady();
    expect(surfaces).toEqual([]);
    FRONT_NAMES.forEach((name, i) => {
      expect(fronts.printed).toBe(false);
      moment();
      const [x, y, width, height] = FRONT_CELLS[name];
      expect(sent.at(-1)).toEqual({ x, y: STATION_ATLAS_SIZE + y, width, height, last: i === FRONT_NAMES.length - 1 });
      for (const [cx, cy] of [[x, y], [x + width - 1, y + height - 1]] as const) expect(data[((STATION_ATLAS_SIZE + cy) * STATION_ATLAS_SIZE + cx) * 4]).toBe(i + 1);
    });
    expect(fronts.printed).toBe(true);
    expect(onDrawn).toHaveBeenCalledTimes(1);
    expect(moment()).toBe(false);
    expect(letters()).toBeGreaterThan(200);
    // A canvas as large as the largest of them; the bands above untouched; and nothing sent whole.
    expect(surfaces).toEqual([[372, 512]]);
    expect(data.subarray(0, STATION_ATLAS_SIZE * STATION_ATLAS_SIZE * 4).every((v) => v === 0)).toBe(true);
    expect(texture.version).toBe(version);
  });

  it('draws them wordless while the faces do not come, and again with their words when they do', () => {
    const { texture, fronts, moment, letters, onDrawn } = shop();
    const { version } = texture;
    fronts.fontsLate();
    fronts.fontsLate();
    expect(all(moment)).toBe(FRONT_NAMES.length);
    expect(letters()).toBe(0);
    expect(fronts.printed).toBe(false);
    expect(onDrawn).toHaveBeenCalledTimes(1);
    // With no way to send a part, the atlas goes up whole, once.
    expect(texture.version).toBe(version + 1);
    fronts.fontsReady();
    expect(all(moment)).toBe(FRONT_NAMES.length);
    expect(fronts.printed).toBe(true);
    expect(letters()).toBeGreaterThan(200);
  });

  it('lets a printing under way go when the faces come', () => {
    const { fronts, moment } = shop();
    fronts.fontsLate();
    moment();
    fronts.fontsReady();
    // The wordless one's next moment comes to nothing.
    expect(all(moment)).toBe(FRONT_NAMES.length + 1);
    expect(fronts.printed).toBe(true);
    fronts.fontsLate();
    expect(moment()).toBe(false);
  });

  it('draws another season’s ahead and keeps them, and sends them in a turn’s frames, one each (#379)', () => {
    const send = vi.fn<SendCell>();
    const { data, fronts, moment, onDrawn } = shop(send);
    fronts.fontsReady();
    fronts.seasonsReady(SEASON_NOTICES);
    fronts.seasonFontsReady();
    all(moment);
    send.mockClear();
    onDrawn.mockClear();
    const before = data.slice();
    fronts.prepare('autumn');
    expect(all(moment)).toBe(SEASON_FRONTS.length);
    expect(Buffer.compare(data, before)).toBe(0);
    expect([send.mock.calls.length, fronts.printed, fronts.next()]).toEqual([0, true, false]);
    fronts.turn('autumn');
    SEASON_FRONTS.forEach((name, i) => {
      expect(fronts.printed).toBe(false);
      expect(fronts.next()).toBe(true);
      const [x, y] = FRONT_CELLS[name];
      expect(send.mock.calls.at(-1)!.slice(2)).toEqual([x, STATION_ATLAS_SIZE + y, i === SEASON_FRONTS.length - 1]);
    });
    expect([send.mock.calls.length, fronts.printed, fronts.next(), moment()]).toEqual([SEASON_FRONTS.length, true, false, false]);
    expect(onDrawn).toHaveBeenCalledTimes(1);
  });

  it('leaves no cell of a season whose turn was broken off, and draws one that comes unprepared when it can', () => {
    const { fronts, moment } = shop();
    fronts.fontsReady();
    all(moment);
    fronts.prepare('autumn');
    expect(moment()).toBe(false);
    fronts.seasonsReady(SEASON_NOTICES);
    fronts.seasonFontsReady();
    all(moment);
    fronts.turn('autumn');
    fronts.next();
    // One of the three is in: the summer's are drawn again.
    fronts.turn('summer');
    expect(fronts.printed).toBe(false);
    expect(all(moment)).toBe(SEASON_FRONTS.length);
    expect(fronts.printed).toBe(true);
    fronts.turn('winter');
    expect([fronts.next(), fronts.printed]).toEqual([false, false]);
    expect(all(moment)).toBe(SEASON_FRONTS.length);
    expect(fronts.printed).toBe(true);
    // And back before anything is drawn of the next: nothing is left to do.
    fronts.turn('spring');
    fronts.turn('winter');
    all(moment);
    expect(fronts.printed).toBe(true);
  });

  it('draws a season’s own plain while what it says does not come, and then whole', () => {
    const { fronts, moment, letters } = shop();
    fronts.fontsReady();
    all(moment);
    const before = letters();
    fronts.turn('winter');
    expect(moment()).toBe(false);
    fronts.fontsLate();
    expect(all(moment)).toBe(SEASON_FRONTS.length);
    expect([letters(), fronts.printed]).toEqual([before, false]);
    fronts.seasonsReady(SEASON_NOTICES);
    fronts.seasonFontsReady();
    expect(all(moment)).toBe(SEASON_FRONTS.length);
    expect(fronts.printed).toBe(true);
    expect(letters()).toBeGreaterThan(before);
  });

  it('sends a cell where it lies, the atlas’s rows running down as its picture’s do, its smaller levels with the last', () => {
    const texture = new DataTexture(new Uint8Array(4 * 100 * 4), 4, 100);
    const copies: unknown[] = [];
    const upload = frontUpload(() => ({ initTexture: () => undefined, copyTextureToTexture: (from: { image: unknown }, to: unknown, _: unknown, at: { x: number; y: number }) => copies.push([from.image, to, at.x, at.y, texture.mipmapsAutoUpdate]) }) as never);
    const cell = { width: 2, height: 10 } as ImageData;
    upload(texture, cell, 1, 30, false);
    upload(texture, cell, 1, 90, true);
    expect(copies).toEqual([[cell, texture, 1, 60, false], [cell, texture, 1, 0, true]]);
  });
});
