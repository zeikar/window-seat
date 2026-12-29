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

/**
 * A chunk's `import()` that can be asked for again. A browser may keep a module that failed to load as failed for the visit, and
 * answers the same import from memory without asking the network (Chrome did up to 153 at the least): from the second time on the
 * chunk is asked for under another query, at the address that Chrome's and Firefox's errors name. Where one names none, the same import is made again.
 * Only for a chunk whose own imports are there already, as they are kept too.
 */
export function importAgain<T>(load: () => Promise<T>, from: (url: string) => Promise<T> = (url) => import(/* @vite-ignore */ url) as Promise<T>): () => Promise<T> {
  let failed: string | undefined;
  let times = 0;
  return async () => {
    try {
      return await (failed ? from(`${failed}?again=${++times}`) : load());
    } catch (error) {
      failed ??= /https?:\/\/[^\s?#]+\.js/.exec(String(error))?.[0];
      throw error;
    }
  };
}
