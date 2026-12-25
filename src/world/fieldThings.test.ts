import { describe, expect, it } from 'vitest';
import { FIELD_THINGS, MIDDLE_BAND_MIN, RICE } from '../config';
import { FIELD_THING_KINDS, fieldThingBox } from './fieldThings';
import { footprints, gaugeIntrusion } from './gauge';
import { generateChunk } from './generate';
import { overlapsAny, type LandBox } from './landuse';

// What a farmer leaves in the fields (#223): where each stands, and how seldom.

const CHUNKS = [11, 23, 58, 91].flatMap((seed) => Array.from({ length: 80 }, (_, k) => generateChunk(seed, k)));
const inside = (a: LandBox, b: LandBox): boolean => a.x0 >= b.x0 && a.x1 <= b.x1 && a.lateral0 >= b.lateral0 && a.lateral1 <= b.lateral1;

describe('what is left in the fields', () => {
  it('stands scarecrows in planted paddies, water gates in their near levees, and trucks on the farm tracks, off everything else', () => {
    const seen = { scarecrow: 0, gate: 0, truck: 0 };
    for (const chunk of CHUNKS) {
      const { fieldThings, parcels, roads, ditches, groundStrips } = chunk.middle;
      const boxes = fieldThings.map(fieldThingBox);
      fieldThings.forEach((t, i) => {
        const where = `${t.kind} at ${(chunk.start + t.x).toFixed(1)}, ${t.lateral.toFixed(1)}, seed ${chunk.seed}`;
        const box = boxes[i]!;
        seen[t.kind]++;
        expect(t.x >= 0 && t.x < chunk.length, where).toBe(true);
        expect(boxes.some((b, j) => j !== i && overlapsAny([b], box.x0, box.x1, box.lateral0, box.lateral1)), where).toBe(false);
        if (t.kind === 'truck') {
          expect(roads.filter((r) => inside(box, r)).map((r) => r.kind), where).toEqual(['track']);
          return;
        }
        expect(overlapsAny([...roads, ...ditches], box.x0, box.x1, box.lateral0, box.lateral1), where).toBe(false);
        const paddy = parcels.find((p) => inside(box, p));
        expect(paddy?.kind, where).toBe('paddy');
        if (t.kind === 'gate') expect(box.lateral0 - paddy!.lateral0, where).toBeLessThan(FIELD_THINGS.gate.width);
        else expect((groundStrips.find((s) => s.parcel === paddy!.id)!.shade * RICE.stages) % 1, where).toBeGreaterThanOrEqual(RICE.openShare);
      });
    }
    for (const kind of FIELD_THING_KINDS) expect(seen[kind], kind).toBeGreaterThan(10);
    // Seldom: a truck or a scarecrow is an event, some kilometres apart (64 km here).
    expect(seen.truck).toBeLessThan(80);
    expect(seen.scarecrow).toBeLessThan(110);
  });

  it('keeps them out of the gauge and the near band, and in the footprints', () => {
    for (const chunk of CHUNKS) {
      const marks = footprints(chunk).filter((f) => f.source === 'middle.fieldThings');
      expect(marks.length).toBe(chunk.middle.fieldThings.length);
      for (const f of marks) {
        expect(gaugeIntrusion(f, chunk.start)).toBeNull();
        expect(f.lateral0).toBeGreaterThan(MIDDLE_BAND_MIN);
      }
    }
  });

  it('lays the same things again for the same seed', () => {
    expect(generateChunk(11, 40).middle.fieldThings).toEqual(CHUNKS[40]!.middle.fieldThings);
  });
});
