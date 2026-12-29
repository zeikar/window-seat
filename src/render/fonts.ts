import gothicUrl from '../assets/fonts/poster-gothic.woff2?url';
import minchoUrl from '../assets/fonts/poster-mincho.woff2?url';
import roundUrl from '../assets/fonts/poster-round.woff2?url';
import stationFontUrl from '../assets/fonts/station-names.woff2?url';
import { FONT_RETRY } from '../config';
import { FACE_FAMILY, type Face as PosterFace } from './posters/print';

/*
 * The station-name font: a Noto Sans JP Bold subset (SIL OFL 1.1, src/assets/fonts/OFL.txt)
 * holding exactly the characters the name generator produces (scripts/subset-font.ts). It is
 * bundled as an asset, so its URL is hashed and lives under the site's base path. Japanese text
 * reaches the screen only through this face, and on the carriage's advertisements (posters/) through three of their own.
 */

/** The CSS family the station boards draw with. */
export const STATION_FONT_FAMILY = 'Window Seat Station';
/** The subset's one weight. */
export const STATION_FONT_WEIGHT = '700';
/** The bundled subset's URL, under the base path. */
export const STATION_FONT_URL: string = stationFontUrl;

/** The parts of `FontFace` and `document.fonts` the loader uses. */
export interface FontFaceLike {
  load(): Promise<FontFaceLike>;
}
export type FontFaceConstructor = new (
  family: string,
  source: string,
  descriptors?: FontFaceDescriptors,
) => FontFaceLike;
export interface FontSetLike {
  add(font: FontFaceLike): unknown;
  delete(font: FontFaceLike): unknown;
}

/**
 * Registers the station-name face with `fonts` (the page's `document.fonts`) and starts
 * loading it. Resolves once the face is ready to draw, and rejects if it fails to load, the face
 * taken out again: a failed one never loads any more. Async,
 * so a synchronous failure (no `FontFace`, no `document.fonts`) is a rejection too, never a
 * throw that would stop the caller.
 */
export async function loadStationFont(
  fonts: FontSetLike,
  Face: FontFaceConstructor = FontFace,
  url: string = STATION_FONT_URL,
): Promise<FontFaceLike> {
  const face = new Face(STATION_FONT_FAMILY, `url(${JSON.stringify(url)}) format("woff2")`, {
    weight: STATION_FONT_WEIGHT,
    style: 'normal',
    display: 'block',
  });
  fonts.add(face);
  try {
    const loaded = await face.load();
    stationFontIsLoaded = true;
    return loaded;
  } catch (error) {
    fonts.delete(face);
    throw error;
  }
}

/**
 * Asks for a face until it comes, so that one lost request does not leave the boards or the
 * advertisements without words for the visit: again after some seconds, then twice as long each time (FONT_RETRY).
 * `failed` hears of the first failure alone. Resolves once the face is ready to draw.
 */
export async function keepLoadingFont(
  load: () => Promise<unknown>,
  failed: (error: unknown) => void,
  wait: (seconds: number) => Promise<unknown> = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000)),
): Promise<void> {
  for (let seconds: number = FONT_RETRY.firstS; ; seconds = Math.min(seconds * 2, FONT_RETRY.mostS)) {
    try {
      await load();
      return;
    } catch (error) {
      if (seconds === FONT_RETRY.firstS) failed(error);
    }
    await wait(seconds);
  }
}

/** The advertisements' faces: subsets of open fonts with the characters of the sheets alone (scripts/subset-font.ts), and the weights each has. */
export const POSTER_FONTS: Readonly<Record<PosterFace, { readonly url: string; readonly weight: string }>> = {
  gothic: { url: gothicUrl, weight: '100 900' },
  mincho: { url: minchoUrl, weight: '200 900' },
  round: { url: roundUrl, weight: '700' },
};

/**
 * What loads the advertisements' faces: resolves once all are ready to draw, and rejects where one fails,
 * which alone is asked for when it is called again.
 */
export function loadPosterFonts(fonts: FontSetLike, Face?: FontFaceConstructor): () => Promise<void> {
  const missing = new Set(Object.keys(POSTER_FONTS) as PosterFace[]);
  return async () => {
    const tries = await Promise.allSettled(
      [...missing].map(async (name) => {
        const { url, weight } = POSTER_FONTS[name];
        const face = new (Face ?? FontFace)(FACE_FAMILY[name], `url(${JSON.stringify(url)}) format("woff2")`, { weight, style: 'normal', display: 'block' });
        fonts.add(face);
        try {
          await face.load();
          missing.delete(name);
        } catch (error) {
          fonts.delete(face);
          throw error;
        }
      }),
    );
    const failed = tries.find((one) => one.status === 'rejected');
    if (failed) throw failed.reason;
  };
}

let stationFontIsLoaded = false;

/**
 * Whether the station-name face has loaded (loadStationFont resolved), so Canvas2D can draw
 * with it. The station boards are painted without text until then, and painted again once it
 * is (render/stations.ts). Cheap: a flag, safe to ask every frame.
 */
export function stationFontLoaded(): boolean {
  return stationFontIsLoaded;
}
