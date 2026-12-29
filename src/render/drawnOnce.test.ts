import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { stripComments } from '../testing/source';

const SRC = fileURLToPath(new URL('..', import.meta.url));

/** The files whose render targets every frame draws anew: a new graphics context needs nothing of them. */
const EVERY_FRAME = [
  'render/light/Sun.ts', // The shadow maps.
  'render/post/PostChain.ts', // The scene.
  'render/post/bloom.ts',
  'render/post/shafts.ts',
];

/** Draws no target, but sends its texture in pieces, which a lost context leaves unfinished. */
const IN_PIECES = ['render/posters/Posters.ts'];

/** Not in the page a rider sees. */
const TOOLS = ['debug.ts'];

const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .map((file) => file.split(sep).join('/'))
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
  .map((file) => ({ file, source: stripComments(readFileSync(join(SRC, file), 'utf8')) }));

describe('what is drawn on the GPU once', () => {
  const once = sources.filter(({ source }) => /\bclass \w+[^{]*\bimplements\b[^{]*\bDrawnOnce\b/.test(source));

  it('is all that no frame draws anew: a file that makes a render target says which it is', () => {
    const making = sources.filter(({ source }) => /\bnew WebGL\w*RenderTarget\(/.test(source)).map(({ file }) => file);
    expect(making.filter((file) => !TOOLS.includes(file)).sort()).toEqual([...EVERY_FRAME, ...once.map(({ file }) => file).filter((file) => !IN_PIECES.includes(file))].sort());
  });

  it('is given to the engine to draw again on a new graphics context, each of it', () => {
    const { source } = sources.find(({ file }) => file === 'main.ts')!;
    const given = /\bredrawsWhenRestored\(\[([^\]]*)\]\)/.exec(source)![1]!.split(',').map((s) => s.trim());
    // As many as there are classes, by name (main's own names for them, or what makes them).
    const named = (name: string): boolean => given.some((g) => new RegExp(`^${name}(?:\\(|$)`, 'i').test(g));
    const classes = once.map(({ source: s }) => /\bclass (\w+)[^{]*\bimplements\b[^{]*\bDrawnOnce\b/.exec(s)![1]!);
    expect(classes.length).toBeGreaterThan(3);
    expect(classes.filter((name) => !named(name))).toEqual([]);
    expect(given).toHaveLength(classes.length);
    // The sky light captures the sky, so its table comes first.
    expect(given.indexOf('atmosphere')).toBeLessThan(given.indexOf('skyLight'));
  });

  it('has one listener: nobody waits for the context by himself', () => {
    expect(sources.filter(({ source }) => source.includes('webglcontextrestored')).map(({ file }) => file)).toEqual(['render/Engine.ts']);
  });
});
