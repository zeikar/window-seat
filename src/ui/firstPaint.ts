import { CONTEXT_LOST_WORDS_MS, FIRST_PAINT_FADE_MS, SEASON_VEIL_MS } from '../config';

// The page before the ride's first picture, and where there is none: the sky and the name that stand in
// index.html (scripts/first-paint.ts gives their colours) give way to the picture, and come back with a few
// words if the browser takes the graphics context away for good. What stops the start itself is said by
// index.html alone, as this code may be what did not come. Without its words, it is the veil another season comes over under (#364).

/** The parts of the first paint's element used here. */
export type FirstPaintElement = Pick<HTMLElement, 'dataset' | 'animate'> & { readonly style: Pick<CSSStyleDeclaration, 'setProperty' | 'removeProperty'> };

/** From out of sight to covering all: played backwards it gives way. Held at both ends, so that no frame is without it. */
const COVERS = [{ opacity: 0 }, { opacity: 1 }];

export class FirstPaint {
  private fade: Animation | null = null;
  /** The veil is on its way up, or lies over the picture. */
  private covering = false;
  /** What is still to be done under it. */
  private change: (() => void) | null = null;

  constructor(private readonly element: FirstPaintElement | null) {}

  /** There is a picture: give way to it softly, or at once. */
  pass(atOnce: boolean): void {
    const { element } = this;
    if (!element) return;
    // From here on index.html takes no error for a failed start.
    element.dataset.passed = '';
    this.end();
    if (atOnce) {
      this.leave(element);
      return;
    }
    this.fade = element.animate(COVERS, { duration: FIRST_PAINT_FADE_MS, easing: 'ease', fill: 'both' });
    this.fade.reverse();
    this.fade.onfinish = () => this.leave(element);
  }

  /**
   * Another picture (#364): cover this one softly with a `sky` (firstSky.ts), have `change` put the other there while nothing is
   * seen of either, and give way again once it has been drawn. Asked again meanwhile, the last change counts. Where there is no
   * picture to cover, before the first one or without its graphics context, it is changed at once.
   */
  turn(sky: string, change: () => void, drawn: () => Promise<void>): void {
    const { element } = this;
    if (!element || !('passed' in element.dataset) || element.dataset.says) return change();
    this.change = change;
    element.style.setProperty('--first-sky', sky);
    if (this.covering) return;
    this.covering = true;
    if (this.fade) this.fade.reverse();
    else {
      element.dataset.veil = '';
      delete element.dataset.gone;
      this.fade = element.animate(COVERS, { duration: SEASON_VEIL_MS, easing: 'ease', fill: 'both' });
    }
    const { fade } = this;
    fade.onfinish = () => void (this.covering ? this.under(fade, drawn) : this.leave(element));
  }

  /** All is covered: nobody sees what is done now. */
  private async under(fade: Animation, drawn: () => Promise<void>): Promise<void> {
    while (this.change) {
      const { change } = this;
      this.change = null;
      change();
      await drawn();
      // Left off meanwhile: what is to come has a veil of its own.
      if (this.fade !== fade) return;
    }
    this.covering = false;
    fade.reverse();
  }

  /** Leave off in the middle of a fade: what was to be done under it is done. */
  private end(): void {
    const { fade, change } = this;
    this.fade = this.change = null;
    this.covering = false;
    fade?.cancel();
    change?.();
  }

  /** The picture is gone, and does not come back by itself. */
  lost(): void {
    const { element } = this;
    if (!element) return;
    this.end();
    this.unveil(element);
    delete element.dataset.gone;
    element.dataset.says = 'lost';
  }

  private leave(element: FirstPaintElement): void {
    element.dataset.gone = '';
    delete element.dataset.says;
    this.unveil(element);
    this.fade?.cancel();
    this.fade = null;
  }

  /** The words' own sky again, and the words. */
  private unveil(element: FirstPaintElement): void {
    delete element.dataset.veil;
    element.style.removeProperty('--first-sky');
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
