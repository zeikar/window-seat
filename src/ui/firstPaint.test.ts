import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTEXT_LOST_WORDS_MS, FIRST_PAINT_FADE_MS, SEASON_VEIL_MS } from '../config';
import { FirstPaint, firstPicture, watchContext } from './firstPaint';

const fakeElement = () => {
  const fades: { duration: unknown; cancel(): void; onfinish: (() => void) | null; cancelled: boolean; covers: boolean }[] = [];
  const sky: (string | null)[] = [];
  const element = {
    dataset: {} as DOMStringMap,
    style: { setProperty: (_: string, value: string | null) => void sky.push(value), removeProperty: () => (sky.push(null), '') },
    animate: (_: unknown, options: KeyframeAnimationOptions) => {
      const fade = { duration: options.duration, onfinish: null, cancelled: false, covers: true, cancel: () => void (fade.cancelled = true), reverse: () => void (fade.covers = !fade.covers) };
      fades.push(fade);
      return fade as unknown as Animation;
    },
  };
  return { element, fades, sky };
};

describe('FirstPaint', () => {
  it('gives way softly, and then keeps out of sight', () => {
    const { element, fades } = fakeElement();
    new FirstPaint(element).pass(false);
    expect(fades[0]!.covers).toBe(false);
    expect([fades.length, fades[0]!.duration, 'passed' in element.dataset, 'gone' in element.dataset]).toEqual([1, FIRST_PAINT_FADE_MS, true, false]);
    fades[0]!.onfinish!();
    expect('gone' in element.dataset).toBe(true);
  });

  it('gives way at once under reduced motion', () => {
    const { element, fades } = fakeElement();
    new FirstPaint(element).pass(true);
    expect([fades.length, 'gone' in element.dataset]).toEqual([0, true]);
  });

  it('comes back, from half way too, when the picture is lost, and goes with it back', () => {
    const { element, fades } = fakeElement();
    const paint = new FirstPaint(element);
    paint.pass(false);
    paint.lost();
    expect([fades[0]!.cancelled, element.dataset.says, 'gone' in element.dataset]).toEqual([true, 'lost', false]);
    paint.pass(true);
    expect([element.dataset.says, 'gone' in element.dataset]).toEqual([undefined, true]);
    expect(() => new FirstPaint(null).pass(false)).not.toThrow();
  });
});

describe('another picture under the veil (#364)', () => {
  const setUp = () => {
    const made = fakeElement();
    const paint = new FirstPaint(made.element);
    const done: string[] = [];
    let show = (): void => {};
    const drawn = () => new Promise<void>((resolve) => (show = resolve));
    const turn = (to: string): void => paint.turn(`${to} sky`, () => done.push(to), drawn);
    /** The fade comes to its end, and all that waits for it runs. */
    const end = async (): Promise<void> => {
      made.fades.at(-1)!.onfinish!();
      await new Promise((resolve) => setTimeout(resolve));
    };
    const draw = async (): Promise<void> => {
      show();
      await new Promise((resolve) => setTimeout(resolve));
    };
    return { ...made, paint, done, turn, end, draw };
  };
  const passed = () => {
    const made = setUp();
    made.paint.pass(true);
    return made;
  };

  it('is put there only once all is covered, and seen only once it is drawn', async () => {
    const { element, fades, sky, done, turn, end, draw } = passed();
    turn('autumn');
    expect([element.dataset.veil, 'gone' in element.dataset, sky.at(-1), fades[0]!.duration, fades[0]!.covers, done]).toEqual(['', false, 'autumn sky', SEASON_VEIL_MS, true, []]);
    await end();
    expect([done, fades[0]!.covers, fades[0]!.cancelled]).toEqual([['autumn'], true, false]);
    await draw();
    expect(fades[0]!.covers).toBe(false);
    await end();
    expect([fades.length, fades[0]!.cancelled, 'veil' in element.dataset, 'gone' in element.dataset, sky.at(-1)]).toEqual([1, true, false, true, null]);
  });

  it('asked for again on its way, is the last one asked for: as it covers, before it is drawn and as it gives way', async () => {
    const { fades, done, turn, end, draw } = passed();
    turn('autumn');
    turn('winter');
    await end();
    expect(done).toEqual(['winter']);
    turn('spring');
    await draw();
    expect([done, fades[0]!.covers]).toEqual([['winter', 'spring'], true]);
    await draw();
    expect(fades[0]!.covers).toBe(false);
    turn('summer');
    expect([done.length, fades.length, fades[0]!.covers]).toEqual([2, 1, true]);
    await end();
    expect(done.at(-1)).toBe('summer');
  });

  it('leaves off for good where the picture is lost before it is drawn: what comes after has a veil of its own', async () => {
    const { fades, done, paint, turn, end, draw } = passed();
    turn('autumn');
    await end();
    paint.lost();
    paint.pass(true);
    turn('winter');
    // The first one's picture comes after all, as the second covers.
    await draw();
    expect([fades.map(({ covers }) => covers), fades[0]!.cancelled, done]).toEqual([[true, true], true, ['autumn']]);
    await end();
    expect(done).toEqual(['autumn', 'winter']);
  });

  it('is there at once where there is no picture to cover: before the first, without its context, and where that goes meanwhile', async () => {
    const { element, paint, fades, sky, done, turn, end } = setUp();
    turn('autumn');
    expect([done, fades.length]).toEqual([['autumn'], 0]);
    paint.pass(true);
    turn('winter');
    paint.lost();
    // The words are there, on their own sky.
    expect([done.at(-1), fades[0]!.cancelled, 'veil' in element.dataset, element.dataset.says, sky.at(-1)]).toEqual(['winter', true, false, 'lost', null]);
    turn('spring');
    expect([done.at(-1), fades.length]).toEqual(['spring', 1]);
    paint.pass(true);
    turn('summer');
    await end();
    paint.pass(true);
    expect([done.at(-1), 'gone' in element.dataset, fades[1]!.cancelled]).toEqual(['summer', true, true]);
    expect(() => new FirstPaint(null).turn('', () => done.push('none'), () => Promise.resolve())).not.toThrow();
    expect(done.at(-1)).toBe('none');
  });
});

describe('firstPicture', () => {
  it('waits for a frame that has drawn', async () => {
    let frames = 0;
    let looks = 0;
    const next = (callback: () => void) => {
      queueMicrotask(() => {
        if (++looks === 3) frames = 1;
        callback();
      });
    };
    await firstPicture(() => frames > 0, next);
    expect(looks).toBe(3);
  });
});

describe('watchContext', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const setUp = () => {
    const canvas = new EventTarget();
    const doc = Object.assign(new EventTarget(), { hidden: false });
    const said: string[] = [];
    let lost = false;
    watchContext(canvas, () => lost, doc as unknown as Document, { lost: () => said.push('lost'), back: () => said.push('back') });
    const show = (visible: boolean) => {
      doc.hidden = !visible;
      doc.dispatchEvent(new Event('visibilitychange'));
    };
    return { said, show, restore: () => void (lost = false), lose: () => ((lost = true), canvas.dispatchEvent(new Event('webglcontextlost'))) };
  };

  it('says nothing of a context that is given back in time', () => {
    const { said, lose, restore } = setUp();
    lose();
    vi.advanceTimersByTime(CONTEXT_LOST_WORDS_MS - 1);
    restore();
    vi.advanceTimersByTime(CONTEXT_LOST_WORDS_MS * 2);
    expect(said).toEqual([]);
  });

  it('tells of one that stays away, once, and of its return', () => {
    const { said, lose, restore } = setUp();
    lose();
    vi.advanceTimersByTime(CONTEXT_LOST_WORDS_MS * 3);
    expect(said).toEqual(['lost']);
    restore();
    vi.advanceTimersByTime(300);
    expect(said).toEqual(['lost', 'back']);
  });

  it('counts only while the page is seen', () => {
    const { said, show, lose } = setUp();
    show(false);
    lose();
    vi.advanceTimersByTime(CONTEXT_LOST_WORDS_MS * 3);
    expect(said).toEqual([]);
    show(true);
    vi.advanceTimersByTime(CONTEXT_LOST_WORDS_MS - 1);
    expect(said).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(said).toEqual(['lost']);
  });
});
