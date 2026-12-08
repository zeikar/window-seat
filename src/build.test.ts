import { describe, expect, it } from 'vitest';
import { build } from 'vite';
import { BASE } from '../vite.config';

type Output = { output: Array<{ type: string; fileName: string; code?: string; source?: unknown }> };

async function bundle(mode: string): Promise<string> {
  const result = (await build({
    configFile: new URL('../vite.config.ts', import.meta.url).pathname,
    mode,
    logLevel: 'silent',
    build: { write: false },
  })) as unknown as Output | Output[];
  const outputs = Array.isArray(result) ? result : [result];
  return outputs
    .flatMap((o) => o.output)
    .map((chunk) => (chunk.type === 'chunk' ? (chunk.code ?? '') : String(chunk.source ?? '')))
    .join('\n');
}

describe('build', () => {
  it('serves every asset under the /window-seat/ base', () => {
    expect(BASE).toBe('/window-seat/');
  });

  it('leaves the e2e debug handle out of the production bundle', async () => {
    const production = await bundle('production');
    expect(production).not.toContain('__windowSeat');
  }, 60_000);

  it('includes the e2e debug handle in the e2e bundle', async () => {
    const e2e = await bundle('e2e');
    expect(e2e).toContain('__windowSeat');
  }, 60_000);
});
