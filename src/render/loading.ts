import { LOAD_RETRY } from '../config';

/**
 * Asks for what comes after the start until it is there, so that one lost request does not leave the boards without names, or the
 * advertisements without words or figures, for the visit: again after some seconds, then twice as long each time (LOAD_RETRY).
 * `failed` hears of the first failure alone. Resolves once `load` has.
 */
export async function keepLoading(
  load: () => Promise<unknown>,
  failed: (error: unknown) => void,
  wait: (seconds: number) => Promise<unknown> = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000)),
): Promise<void> {
  for (let seconds: number = LOAD_RETRY.firstS; ; seconds = Math.min(seconds * 2, LOAD_RETRY.mostS)) {
    try {
      await load();
      return;
    } catch (error) {
      if (seconds === LOAD_RETRY.firstS) failed(error);
    }
    await wait(seconds);
  }
}
