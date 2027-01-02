import gothicUrl from '../assets/fonts/poster-gothic.woff2?url';
import minchoUrl from '../assets/fonts/poster-mincho.woff2?url';
import roundUrl from '../assets/fonts/poster-round.woff2?url';
import seasonsGothicUrl from '../assets/fonts/seasons-gothic.woff2?url&no-inline';
import seasonsMinchoUrl from '../assets/fonts/seasons-mincho.woff2?url&no-inline';
import seasonsRoundUrl from '../assets/fonts/seasons-round.woff2?url&no-inline';
import stationFontUrl from '../assets/fonts/station-names.woff2?url';
import { FACE_FAMILY, seasonFamily, type Face as PosterFace } from './posters/print';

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

/** A file for each of the advertisements' faces. */
export type PosterFonts = Readonly<Record<PosterFace, { readonly url: string; readonly weight: string; readonly family: string }>>;

/** The advertisements' faces: subsets of open fonts with the characters of the sheets alone (scripts/subset-font.ts), and the weights each has. */
export const POSTER_FONTS: PosterFonts = {
  gothic: { url: gothicUrl, weight: '100 900', family: FACE_FAMILY.gothic },
  mincho: { url: minchoUrl, weight: '200 900', family: FACE_FAMILY.mincho },
  round: { url: roundUrl, weight: '700', family: FACE_FAMILY.round },
};

/** What the other three seasons' sheets and notices set beyond those (#379), which a page that stays in summer never asks for. */
export const SEASON_FONTS: PosterFonts = {
  gothic: { url: seasonsGothicUrl, weight: '100 900', family: seasonFamily('gothic') },
  mincho: { url: seasonsMinchoUrl, weight: '200 900', family: seasonFamily('mincho') },
  round: { url: seasonsRoundUrl, weight: '700', family: seasonFamily('round') },
};

/**
 * What loads the advertisements' faces: resolves once all are ready to draw, and rejects where one fails,
 * which alone is asked for when it is called again.
 */
export function loadPosterFonts(fonts: FontSetLike, Face?: FontFaceConstructor, files: PosterFonts = POSTER_FONTS): () => Promise<void> {
  const missing = new Set(Object.keys(files) as PosterFace[]);
  return async () => {
    const tries = await Promise.allSettled(
      [...missing].map(async (name) => {
        const { url, weight, family } = files[name];
        const face = new (Face ?? FontFace)(family, `url(${JSON.stringify(url)}) format("woff2")`, { weight, style: 'normal', display: 'block' });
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
