import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTEXT_LOST_WORDS_MS, FIRST_PAINT_FADE_MS } from '../config';
import { FirstPaint, firstPicture, watchContext } from './firstPaint';

const fakeElement = () => {
  const fades: { duration: unknown; cancel(): void; onfinish: (() => void) | null; cancelled: boolean }[] = [];
  const element = {
    dataset: {} as DOMStringMap,
    animate: (_: unknown, options: KeyframeAnimationOptions) => {
      const fade = { duration: options.duration, onfinish: null, cancelled: false, cancel: () => void (fade.cancelled = true) };
      fades.push(fade);
      return fade as unknown as Animation;
    },
  };
  return { element, fades };
};

describe('FirstPaint', () => {
  it('gives way softly, and then keeps out of sight', () => {
    const { element, fades } = fakeElement();
    new FirstPaint(element).pass(false);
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
