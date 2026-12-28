import type { Engine } from '../render/Engine';
import type { SkyLight } from '../render/light/ibl';
import type { Sun } from '../render/light/Sun';
import { PRESETS, type QualityPreset } from '../render/quality';
import { DataUtils, type WebGLRenderTarget } from 'three';
import { uiCssVariables } from '../palette';
import { beep, Diary, keepDiary, type WatchedSound } from './diary';
import { flicker, lumas, unlike } from './flicker';

// `?check` (#267): for a fault that shows on the rider's machine alone. The ride is as ever, with one more button. Where
// something flickers the rider presses it and then that place: the same few metres are drawn over and over, the train a hair
// farther each time, first as they are and then without one effect after another. One picture shows them all beside each other, and
// what blinked in each. With it comes what happened to the sound since the page was opened. Loaded only for that flag. Nothing is stored and
// nothing leaves the page.

/** What the check needs of the page (main.ts). */
export interface CheckTarget {
  readonly engine: Engine;
  readonly sun: Sun;
  readonly skyLight: SkyLight;
  readonly sound: WatchedSound;
  /** Put a preset in force everywhere, storing nothing. */
  readonly setPreset: (preset: QualityPreset) => void;
  /** Only the first two of what is compared, to try the check out (`?check=short`, e2e and dev builds). */
  readonly short: boolean;
  /** The line's seed, the hour and the weather, in words. */
  readonly where: () => string;
}

declare const __BUILD_COMMIT__: string;

/** The place looked at (CSS px), and the size of its picture on the sheet. */
const PLACE = { width: 240, height: 150 } as const;
const TILE = { width: 480, height: 300, label: 28, gap: 8, across: 4 } as const;
/** Frames drawn of each, and how far (m) the train goes between two. */
const FRAMES = 9;
const STEP_M = 0.01;
/** Frames left out after a change, and at most so many while the sky's light is made anew. */
const WARM = 3;
const WARM_MOST = 60;
/** How much stronger than it is the blinking is drawn. */
const HEAT = 10;

const CSS = `
#check { position: fixed; top: 16px; left: 16px; z-index: 5; box-sizing: border-box; display: flex; flex-direction: column; gap: 10px;
  max-width: min(420px, calc(100vw - 32px)); max-height: calc(100vh - 32px); overflow: auto; padding: 14px; border: 1px solid var(--ws-ui-edge); border-radius: 16px;
  background: var(--ws-ui-menu-surface); color: var(--ws-ui-ink); font: 500 14px/1.45 system-ui, -apple-system, "Hiragino Sans", sans-serif; }
#check.ws-done { max-width: min(1100px, calc(100vw - 32px)); }
#check p { margin: 0; }
#check div { display: flex; flex-wrap: wrap; gap: 8px; }
#check canvas { width: 100%; }
#check pre { margin: 0; flex: none; max-height: 200px; overflow: auto; font: 12px/1.5 ui-monospace, Menlo, monospace; user-select: text; }
#check button { appearance: none; height: 38px; padding: 0 18px; border: 1px solid var(--ws-ui-edge); border-radius: 19px; background: var(--ws-ui-highlight); color: inherit; font: inherit; cursor: pointer; }
#check button:focus-visible { outline: 2px solid var(--ws-ui-focus); outline-offset: 2px; }
#check-shade { position: fixed; inset: 0; z-index: 4; cursor: crosshair; }
`;

interface Variant {
  readonly name: string;
  readonly set: () => void;
  /** Puts back what {@link set} took away. */
  readonly undo: () => void;
}

interface Row {
  readonly name: string;
  readonly size: string;
  readonly mean: number;
  readonly blinking: number;
  readonly unlike: number;
}

export function startCheck(target: CheckTarget): void {
  const diary = new Diary();
  const { engine } = target;
  keepDiary(diary, target.sound, () => `${engine.rideState}${engine.paused ? ', paused' : ''}, ${engine.quality}`);
  for (const [name, value] of Object.entries(uiCssVariables())) document.documentElement.style.setProperty(name, value);
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);

  const root = document.createElement('section');
  root.id = 'check';
  root.setAttribute('aria-label', 'Check');
  const say = document.createElement('p');
  say.setAttribute('role', 'status');
  say.textContent = 'Checking. Turn the sound on and ride as usual. When something flickers, press Flicker, then click on it. When the sound fails, press Sound.';
  const buttons = document.createElement('div');
  const button = (name: string, press: () => void): HTMLButtonElement => {
    const el = document.createElement('button');
    el.type = 'button';
    el.textContent = name;
    el.addEventListener('click', press);
    return el;
  };
  const about = (): string => [`### Window Seat: check`, '', `- Build: ${__BUILD_COMMIT__.slice(0, 12)}`, `- GPU: ${gpuName(engine)}`, `- Browser: ${navigator.userAgent}`, `- Window: ${innerWidth}×${innerHeight} at ${devicePixelRatio}`, `- Ride: ${target.where()}, ${engine.ride.distance.toFixed(1)} m, ${engine.quality}`].join('\n');
  const show = (text: string, picture: HTMLCanvasElement | null): void => {
    const full = `${text}\n\n\`\`\`text\n${diary.text()}\n\`\`\``;
    const pre = document.createElement('pre');
    pre.tabIndex = 0;
    pre.textContent = full;
    const done = (what: Promise<unknown>): void => {
      what.then(
        () => (say.textContent = 'Copied.'),
        () => (say.textContent = 'The browser blocked copying. Select the text, or save the picture.'),
      );
    };
    buttons.replaceChildren();
    if (picture) {
      const blob = new Promise<Blob>((resolve, reject) => picture.toBlob((made) => (made ? resolve(made) : reject(new Error('no picture'))), 'image/png'));
      buttons.append(
        button('Copy picture', () => done(Promise.resolve().then(() => navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])))),
        button('Save picture', () => {
          void blob.then((made) => {
            const link = document.createElement('a');
            link.href = URL.createObjectURL(made);
            link.download = 'window-seat-check.png';
            link.click();
          });
        }),
      );
    }
    buttons.append(button('Copy text', () => done(Promise.resolve().then(() => navigator.clipboard.writeText(full)))), button('Again', () => location.reload()));
    root.classList.add('ws-done');
    say.textContent = 'Done. Copy the picture and the text and send both. Nothing has been sent anywhere.';
    root.replaceChildren(say, buttons, ...(picture ? [picture] : []), pre);
  };

  const flickers = button('Flicker', () => {
    // The ride holds still from here, so that what is clicked on is what was seen.
    engine.measureFrames(null);
    engine.pause();
    buttons.hidden = true;
    buttons.replaceChildren();
    say.textContent = 'Now click on what flickered.';
    const shade = document.createElement('div');
    shade.id = 'check-shade';
    document.body.append(shade);
    shade.addEventListener('click', (event) => {
      shade.remove();
      compare(target, event.clientX, event.clientY, (what) => (say.textContent = what)).then(
        ({ rows, picture }) => show(`${about()}\n\n${table(rows)}`, picture),
        (error: unknown) => {
          diary.write(`the check stopped: ${String(error)}`);
          show(about(), null);
        },
      );
    });
  });
  const sounds = button('Sound', () => {
    say.textContent = 'You should hear one short beep.';
    void beep(diary).then(() => show(about(), null));
  });
  buttons.append(flickers, sounds);
  root.append(say, buttons);
  document.body.append(root);
}

/** What is taken away in turn, from the preset in force. */
function variants({ engine, sun, skyLight, setPreset }: CheckTarget): Variant[] {
  const base = engine.quality;
  const { shadows, gtao, shafts, bloom, grade, depthEdges } = PRESETS[base];
  const { post, renderer } = engine;
  const other: QualityPreset = base === 'high' ? 'ultra' : 'high';
  const list: Variant[] = [{ name: `${base}, as it is`, set: () => {}, undo: () => {} }];
  const add = (name: string, set: () => void, undo: () => void): void => void list.push({ name, set, undo });
  if (post) {
    if (gtao.resolution > 0) {
      const undo = (): void => post.setAo(gtao);
      add('no ambient occlusion', () => post.setAo(null), undo);
      add('occlusion with 12 directions', () => post.setAo({ ...gtao, directions: 12 }), undo);
      add('occlusion at full size', () => post.setAo({ ...gtao, resolution: 1 }), undo);
    }
    if (shafts.resolution > 0) add('no sun shafts', () => post.setShafts(null), () => post.setShafts(shafts));
    if (bloom.levels > 0) add('no bloom', () => post.setBloom(null), () => post.setBloom(bloom));
    if (depthEdges) add('no edge lines', () => post.setEdges(false), () => post.setEdges(true));
    add('no lens', () => post.setLens({ vignette: false, chromaticAberration: false }), () => post.setLens(grade));
  }
  if (shadows.cascades > 0) {
    const undo = (): void => sun.setQuality(shadows, renderer);
    add('no sun shadows', () => sun.setQuality({ ...shadows, cascades: 0, mapSize: 0, distanceM: 0 }, renderer), undo);
    add('small hard shadows', () => sun.setQuality({ ...shadows, mapSize: 2048, softPcf: false }, renderer), undo);
  }
  const full = renderer.getPixelRatio();
  const size = (ratio: number): void => {
    renderer.setPixelRatio(ratio);
    post?.setSize(innerWidth, innerHeight, ratio);
  };
  add('fewer pixels', () => size(0.75 * full), () => size(full));
  add(`the sky’s light of ${other}`, () => skyLight.setQuality(other), () => skyLight.setQuality(base));
  add(other, () => setPreset(other), () => setPreset(base));
  add('medium', () => setPreset('medium'), () => setPreset(base));
  return list;
}

/** Draws the place under a point in every variant: the numbers, and one picture of them all. */
async function compare(target: CheckTarget, x: number, y: number, say: (what: string) => void): Promise<{ rows: Row[]; picture: HTMLCanvasElement }> {
  const { engine, skyLight } = target;
  const { ride, renderer } = engine;
  const from = ride.distance;
  const all = variants(target).slice(0, target.short ? 2 : undefined);
  const left = Math.min(Math.max(x - PLACE.width / 2, 0), Math.max(0, innerWidth - PLACE.width));
  const top = Math.min(Math.max(y - PLACE.height / 2, 0), Math.max(0, innerHeight - PLACE.height));

  const tiles: { name: string; pictures: HTMLCanvasElement[] }[] = [];
  const rows: Row[] = [];
  const scratch = document.createElement('canvas');
  const pen = scratch.getContext('2d', { willReadFrequently: true })!;
  const draw = (distance: number): void => {
    ride.distance = distance;
    engine.advance(0);
    engine.renderFrame();
  };
  // In the task that drew it: the canvas keeps no picture after it.
  const take = (distance: number): ImageData => {
    draw(distance);
    pen.drawImage(renderer.domElement, -left * renderer.getPixelRatio(), -top * renderer.getPixelRatio());
    return pen.getImageData(0, 0, scratch.width, scratch.height);
  };
  for (const [i, { name, set, undo }] of all.entries()) {
    say(`${i + 1} of ${all.length}: ${name}`);
    await rest();
    set();
    engine.compile();
    for (let warm = 0; warm < WARM || (skyLight.stats.pending && warm < WARM_MOST); warm++) {
      draw(from);
      await rest();
    }
    const ratio = renderer.getPixelRatio();
    scratch.width = Math.round(PLACE.width * ratio);
    scratch.height = Math.round(PLACE.height * ratio);
    const still = lumas(take(from).data);
    const frames: Float32Array[] = [];
    let first: ImageData | null = null;
    for (let k = 0; k < FRAMES; k++) {
      const image = take(from + k * STEP_M);
      first ??= image;
      frames.push(lumas(image.data));
      await rest();
    }
    const { mean, blinking, most } = flicker(frames);
    rows.push({ name, size: `${renderer.domElement.width}×${renderer.domElement.height}`, mean, blinking, unlike: unlike(still, frames[0]!) });
    tiles.push({ name: `${name}: ${mean.toFixed(2)}, ${(100 * blinking).toFixed(1)} %`, pictures: [asCanvas(first!), greys(most, scratch.width, HEAT)] });
    if (i === 0) for (const [k, made] of (engine.post?.ao?.targets ?? []).entries()) tiles.push({ name: k === 0 ? 'the occlusion alone, raw' : 'the occlusion alone, smoothed', pictures: [red(target, made, left, top)] });
    undo();
  }
  say('Putting the picture together');
  engine.compile();
  draw(from);
  return { rows, picture: sheet(tiles) };
}

/** Part of a target's red channel as greys, where the place is on it. */
function red({ engine }: CheckTarget, from: WebGLRenderTarget, left: number, top: number): HTMLCanvasElement {
  const [w, h] = [PLACE.width, PLACE.height].map((px, i) => Math.floor((px * (i === 0 ? from.width : from.height)) / (i === 0 ? innerWidth : innerHeight))) as [number, number];
  const data = new Uint16Array(w * h * 4);
  // A target's rows go up.
  engine.renderer.readRenderTargetPixels(from, Math.floor((left * from.width) / innerWidth), Math.max(0, Math.floor(from.height - ((top + PLACE.height) * from.height) / innerHeight)), w, h, data);
  const values = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) values[(h - 1 - y) * w + x] = DataUtils.fromHalfFloat(data[4 * (y * w + x)]!);
  return greys(values, w, 255);
}

function greys(values: Float32Array, width: number, gain: number): HTMLCanvasElement {
  const image = new ImageData(width, values.length / width);
  for (let i = 0; i < values.length; i++) image.data.set([values[i]! * gain, values[i]! * gain, values[i]! * gain, 255], 4 * i);
  return asCanvas(image);
}

function asCanvas(image: ImageData): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [image.width, image.height];
  canvas.getContext('2d')!.putImageData(image, 0, 0);
  return canvas;
}

function sheet(tiles: readonly { name: string; pictures: readonly HTMLCanvasElement[] }[]): HTMLCanvasElement {
  const { width, height, label, gap, across } = TILE;
  const tall = label + 2 * height + gap;
  const canvas = document.createElement('canvas');
  canvas.width = across * (width + gap);
  canvas.height = Math.ceil(tiles.length / across) * tall;
  const pen = canvas.getContext('2d')!;
  pen.imageSmoothingEnabled = false;
  pen.fillStyle = 'CanvasText';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.font = '600 18px system-ui, sans-serif';
  for (const [i, { name, pictures }] of tiles.entries()) {
    const x = (i % across) * (width + gap);
    const y = Math.floor(i / across) * tall;
    pen.fillStyle = 'Canvas';
    pen.fillText(name, x + 6, y + 20, width - 12);
    for (const [k, picture] of pictures.entries()) pen.drawImage(picture, x, y + label + k * height, width, height);
  }
  return canvas;
}

const table = (rows: readonly Row[]): string =>
  ['| Drawn | Size | Blinks by | Pixels that blink | Unlike when still |', '|---|---|---:|---:|---:|', ...rows.map((r) => `| ${r.name} | ${r.size} | ${r.mean.toFixed(3)} | ${(100 * r.blinking).toFixed(2)} % | ${(100 * r.unlike).toFixed(2)} % |`)].join('\n');

const rest = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function gpuName({ renderer }: Engine): string {
  const gl = renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
}
