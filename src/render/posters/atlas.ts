import { POSTER_GUTTER } from '../../config';
import { SHEET_HEIGHT, SHEET_WIDTH } from './print';
import { POSTER_PLACES } from './hang';

/*
 * The advertisements' one texture: a cell for every place in the carriage, five across. Round each sheet its
 * ground is printed on past its edge, for the smaller levels of the texture to take in, not a neighbour.
 * Everything is a share of the sheet's width, so the places' UVs hold at every preset's size.
 */

const COLUMNS = 5;
const ROWS = Math.ceil(POSTER_PLACES / COLUMNS);

/** The texture's size for sheets `texels` wide. */
export function atlasSize(texels: number): readonly [width: number, height: number] {
  const { pitchX, pitchY } = pitch(texels);
  return [Math.round(pitchX * COLUMNS), Math.round(pitchY * ROWS)];
}

function pitch(texels: number) {
  const gutter = texels * POSTER_GUTTER;
  return { gutter, pitchX: texels + 2 * gutter, pitchY: (texels * SHEET_HEIGHT) / SHEET_WIDTH + 2 * gutter };
}

/** Where a place's cell begins, gutter and all, and its size (texels from the top left). */
export function cellOf(place: number, texels: number) {
  const { gutter, pitchX, pitchY } = pitch(texels);
  return { x: (place % COLUMNS) * pitchX, y: Math.floor(place / COLUMNS) * pitchY, width: pitchX, height: pitchY, gutter };
}

/** A place's sheet in the texture (u0, v0, u1, v1; v = 1 at the top), for its quad's UVs. */
export function posterUv(place: number): readonly [number, number, number, number] {
  const { x, y, width, height, gutter } = cellOf(place, 1);
  const [across, down] = [width * COLUMNS, height * ROWS];
  return [(x + gutter) / across, 1 - (y + height - gutter) / down, (x + width - gutter) / across, 1 - (y + gutter) / down];
}
