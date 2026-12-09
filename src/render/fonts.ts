import stationFontUrl from '../assets/fonts/station-names.woff2?url';

/*
 * The station-name font: a Noto Sans JP Bold subset (SIL OFL 1.1, src/assets/fonts/OFL.txt)
 * holding exactly the characters the name generator produces (scripts/subset-font.ts). It is
 * bundled as an asset, so its URL is hashed and lives under the site's base path. Japanese text
 * reaches the screen only through this face.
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
}

/**
 * Registers the station-name face with `fonts` (the page's `document.fonts`) and starts
 * loading it. Resolves once the face is ready to draw, and rejects if it fails to load. Async,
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
  const loaded = await face.load();
  stationFontIsLoaded = true;
  return loaded;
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
