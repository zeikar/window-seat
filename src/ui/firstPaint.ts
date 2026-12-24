import { CONTEXT_LOST_WORDS_MS, FIRST_PAINT_FADE_MS } from '../config';

// The page before the ride's first picture, and where there is none: the sky and the name that stand in
// index.html (scripts/first-paint.ts gives their colours) give way to the picture, and come back with a few
// words if the browser takes the graphics context away for good. What stops the start itself is said by
// index.html alone, as this code may be what did not come.

/** The parts of the first paint's element used here. */
export type FirstPaintElement = Pick<HTMLElement, 'dataset' | 'animate'>;

export class FirstPaint {
  private fade: Animation | null = null;

  constructor(private readonly element: FirstPaintElement | null) {}

  /** There is a picture: give way to it softly, or at once. */
  pass(atOnce: boolean): void {
    const { element } = this;
    if (!element) return;
    // From here on index.html takes no error for a failed start.
    element.dataset.passed = '';
    this.fade?.cancel();
    this.fade = null;
    if (atOnce) {
      this.leave(element);
      return;
    }
    this.fade = element.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FIRST_PAINT_FADE_MS, easing: 'ease' });
    this.fade.onfinish = () => this.leave(element);
  }

  /** The picture is gone, and does not come back by itself. */
  lost(): void {
    const { element } = this;
    if (!element) return;
    this.fade?.cancel();
    this.fade = null;
    delete element.dataset.gone;
    element.dataset.says = 'lost';
  }

  private leave(element: FirstPaintElement): void {
    element.dataset.gone = '';
    delete element.dataset.says;
  }
}

/** Resolves once `drawn` says that the first picture is there, within the frame that drew it. */
export function firstPicture(drawn: () => boolean, nextFrame: (callback: () => void) => unknown): Promise<void> {
  return new Promise((resolve) => {
    const look = (): void => void (drawn() ? resolve() : nextFrame(look));
    nextFrame(look);
  });
}

/** How often to look for a context that the page has already said is gone (ms). */
const LOOK_AGAIN_MS = 250;

/**
 * Tells when the canvas has been without its graphics context for {@link CONTEXT_LOST_WORDS_MS} in view, and
 * when it has it again after that. Most often the browser gives it back at once (render/Engine.ts,
 * restoreContext) and nothing need be said; to a hidden page it may only do so on its return.
 */
export function watchContext(
  canvas: EventTarget,
  isLost: () => boolean,
  doc: Pick<Document, 'hidden' | 'addEventListener'>,
  on: { lost(): void; back(): void },
): void {
  let told = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const count = (): void => {
    if (told) return;
    clearTimeout(timer);
    if (!doc.hidden && isLost()) timer = setTimeout(say, CONTEXT_LOST_WORDS_MS);
  };
  const say = (): void => {
    if (!isLost()) return;
    told = true;
    on.lost();
    const look = setInterval(() => {
      if (isLost()) return;
      clearInterval(look);
      told = false;
      on.back();
    }, LOOK_AGAIN_MS);
  };
  canvas.addEventListener('webglcontextlost', count);
  doc.addEventListener('visibilitychange', count);
}
