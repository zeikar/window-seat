import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { build } from 'vite';
import { BASE } from '../vite.config';

type Output = { output: Array<{ type: string; fileName: string; code?: string; source?: unknown }> };
type File = { fileName: string; text: string };

async function bundle(mode: string): Promise<File[]> {
  const result = (await build({
    configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)),
    mode,
    logLevel: 'silent',
    build: { write: false },
  })) as unknown as Output | Output[];
  const outputs = Array.isArray(result) ? result : [result];
  return outputs
    .flatMap((o) => o.output)
    .map((chunk) => ({
      fileName: chunk.fileName,
      text: chunk.type === 'chunk' ? (chunk.code ?? '') : String(chunk.source ?? ''),
    }));
}

const allText = (files: File[]): string => files.map((f) => f.text).join('\n');

describe('build', () => {
  it('references every asset in index.html under the /window-seat/ base', async () => {
    expect(BASE).toBe('/window-seat/');
    const files = await bundle('production');
    const html = files.find((f) => f.fileName === 'index.html')?.text ?? '';
    // The canonical link names the page itself by its whole address, and the credit links to the hub and to the code, each in a tab of its own; every
    // other URL is under the base.
    const canonical = '<link rel="canonical" href="https://zeikar.dev/window-seat/" />';
    const hub = '<a href="https://zeikar.dev/" target="_blank" rel="noopener" title="Opens in a new tab">';
    expect(html).toContain(canonical);
    const code = '<a href="https://github.com/zeikar/window-seat" target="_blank" rel="noopener" title="The code of this ride. Opens in a new tab">';
    expect(html).toContain(hub);
    expect(html).toContain(code);
    const urls = [...html.replace(canonical, '').replace(hub, '').replace(code, '').matchAll(/\s(?:src|href)="([^"]+)"/g)].map((m) => m[1] ?? '');
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url.startsWith(BASE), url).toBe(true);
      expect(files.some((f) => url === BASE + f.fileName), `${url} is not in the build`).toBe(true);
    }
  }, 60_000);

  it('leaves the e2e debug handle out of the production bundle', async () => {
    const production = allText(await bundle('production'));
    expect(production).not.toContain('__windowSeat');
  }, 60_000);

  it('includes the e2e debug handle in the e2e bundle', async () => {
    const e2e = allText(await bundle('e2e'));
    expect(e2e).toContain('__windowSeat');
  }, 60_000);

  it('keeps the measuring run (?measure) in a chunk of its own, which index.html does not name', async () => {
    const files = await bundle('production');
    const html = files.find((f) => f.fileName === 'index.html')?.text ?? '';
    const chunks = files.filter((f) => f.text.includes('Window Seat: measured frame times'));
    expect(chunks).toHaveLength(1);
    expect(html).not.toContain(chunks[0]?.fileName);
    // It carries the commit it was built from.
    expect(chunks[0]?.text).toMatch(/commit:[`'"](?:[0-9a-f]{7,40}(?:-dirty)?|unknown)[`'"]/);
  }, 60_000);
});
