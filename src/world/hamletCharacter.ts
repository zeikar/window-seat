import { HAMLET_CHARACTERS, type HamletCharacter } from '../config';
import { hash01 } from '../sim/random';

/*
 * What sort of place each hamlet is (#252): the houses along its lanes are of one age and kept in one way, as
 * neighbours' are, and the next hamlet's are not. It only leans what each lot draws for itself
 * (HAMLET_CHARACTERS). A segment of the line has one village (world/biomes.ts), so its number names the hamlet.
 */

const SALT_CHARACTER = 0xb201;

/** The character of segment `k`'s hamlet. Every other one is an old village or a new one, so that no two alike follow each other; the first, by the ride's first station, is mixed. */
export function hamletCharacter(seed: number, k: number): HamletCharacter {
  const first = hash01(seed, k, SALT_CHARACTER) < 0.5;
  if (k % 2 !== 0) return first ? HAMLET_CHARACTERS.farming : HAMLET_CHARACTERS.newer;
  return first || k === 0 ? HAMLET_CHARACTERS.mixed : HAMLET_CHARACTERS.fading;
}
