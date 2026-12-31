import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';
import { BASE as VITE_BASE } from '../vite.config';
import { BASE, type BuiltFile, checkBasePaths, extractUrls, kindOf, readBuild } from './check-base-paths';

const html = (body: string): BuiltFile => ({ path: 'index.html', text: `<!doctype html><html>${body}</html>` });

/** A small build that is correct: every URL resolves under the base to a file that exists. */
const goodBuild: BuiltFile[] = [
  html(
    [
      '<link rel="icon" href="/window-seat/favicon.svg">',
      '<link rel="stylesheet" crossorigin href="/window-seat/assets/index-abc.css">',
      '<script type="module" crossorigin src="/window-seat/assets/index-abc.js"></script>',
      '<img srcset="/window-seat/assets/a.png 1x, assets/a@2x.png 2x">',
      '<a href="https://github.com/zeikar/window-seat">source</a><a href="#top">top</a>',
      '<style>body{background:url(/window-seat/assets/bg.png)}</style>',
    ].join(''),
  ),
  {
    path: 'assets/index-abc.css',
    text: '@font-face{src:url("/window-seat/assets/font.woff2") format("woff2"),url(font.woff)}' +
      '.x{background:url(data:image/png;base64,AAAA)}.y{background:url(./bg.png?v=1#frag)}',
  },
  {
    path: 'assets/index-abc.js',
    text: 'const a="/window-seat/assets/a.png",b=new URL("/window-seat/assets/bg.png",import.meta.url);' +
      'fetch("https://example.com/x.json");const r=/x/;const s="/";',
  },
  { path: 'favicon.svg' },
  { path: 'assets/a.png' },
  { path: 'assets/a@2x.png' },
  { path: 'assets/bg.png' },
  { path: 'assets/font.woff2' },
  { path: 'assets/font.woff' },
];

describe('checkBasePaths', () => {
  it('uses the same base as vite.config.ts', () => {
    expect(BASE).toBe(VITE_BASE);
  });

  it('passes a build whose asset URLs all resolve under the base', () => {
    const result = checkBasePaths(goodBuild, BASE);
    expect(result.problems).toEqual([]);
    expect(result.checked).toBe(11);
  });

  it('fails on an absolute path outside the base in index.html', () => {
    const files = [html('<script type="module" src="/assets/x.js"></script>'), { path: 'assets/x.js', text: '' }];
    expect(checkBasePaths(files, BASE).problems).toEqual(['index.html: /assets/x.js is outside the /window-seat/ base']);
  });

  it('fails on an absolute path outside the base in JS and CSS', () => {
    const files: BuiltFile[] = [
      html('<script type="module" src="/window-seat/assets/x.js"></script>'),
      { path: 'assets/x.js', text: 'const img = "/assets/a.png";' },
      { path: 'assets/x.css', text: '.a{background:url(/assets/a.png)}' },
      { path: 'assets/a.png' },
    ];
    expect(checkBasePaths(files, BASE).problems).toEqual([
      'assets/x.js: /assets/a.png is outside the /window-seat/ base',
      'assets/x.css: /assets/a.png is outside the /window-seat/ base',
    ]);
  });

  it('fails on a URL under the base that points at a missing file', () => {
    const files = [html('<link rel="stylesheet" href="/window-seat/assets/gone.css">')];
    expect(checkBasePaths(files, BASE).problems).toEqual([
      'index.html: /window-seat/assets/gone.css points at a missing file (assets/gone.css is not in the build)',
    ]);
  });

  it('fails on a relative URL that climbs out of the base', () => {
    const files = [{ path: 'assets/x.css', text: '.a{background:url(../../a.png)}' }, { path: 'a.png' }];
    expect(checkBasePaths(files, BASE).problems).toEqual([
      'assets/x.css: ../../a.png is outside the /window-seat/ base',
    ]);
  });

  it('holds whole URLs of our own site to the same, in tags, JSON-LD and the sitemap', () => {
    const page = (card: string): BuiltFile[] => [
      html(
        `<link rel="canonical" href="https://zeikar.dev/window-seat/"><meta property="og:image" content="https://zeikar.dev/${card}">` +
          `<script type="application/ld+json">{"image": "https://zeikar.dev/${card}"}</script>`,
      ),
      { path: 'sitemap.xml', text: '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://zeikar.dev/window-seat/</loc></url></urlset>' },
      { path: 'share.jpg' },
    ];
    expect(checkBasePaths(page('window-seat/share.jpg'), BASE)).toEqual({ checked: 4, problems: [] });
    expect(checkBasePaths(page('window-seat/gone.jpg'), BASE).problems).toHaveLength(2);
    expect(checkBasePaths(page('share.jpg'), BASE).problems).toHaveLength(2);
  });

  it('lets a link to the hub, the bare root of our own site, through', () => {
    const page = (href: string): BuiltFile[] => [html(`<a href="${href}">the hub</a>`)];
    expect(checkBasePaths(page('https://zeikar.dev/'), BASE)).toEqual({ checked: 0, problems: [] });
    expect(checkBasePaths([html('<a href="https://zeikar.dev/" target="_blank" rel="noopener">the hub</a>')], BASE)).toEqual({ checked: 0, problems: [] });
    expect(checkBasePaths(page('/'), BASE).problems).toHaveLength(1);
    // Only as a link: the page's own address must not become the hub's.
    expect(checkBasePaths([html('<link rel="canonical" href="https://zeikar.dev/">')], BASE).problems).toHaveLength(1);
  });

  it('maps a URL of the base itself to index.html', () => {
    const files = [html('<a href="/window-seat/">home</a><a href="./">home</a>')];
    expect(checkBasePaths(files, BASE)).toEqual({ checked: 2, problems: [] });
  });

  it('rejects a base without leading and trailing slashes', () => {
    expect(() => checkBasePaths([], 'window-seat')).toThrow(/base must start and end/);
  });
});

describe('extractUrls', () => {
  it('finds quoted root-absolute file paths in JS only', () => {
    const js = 'a="/window-seat/assets/a.png";b=\'/x/y.woff2?v=2\';c=`/z.js`;d="/";e="//cdn.example/x.js";f="a/b.png"';
    expect(extractUrls('js', js)).toEqual(['/window-seat/assets/a.png', '/x/y.woff2?v=2', '/z.js']);
  });

  it('skips template-literal paths with interpolation', () => {
    expect(extractUrls('js', 'const u=`/window-seat/assets/${name}.png`;')).toEqual([]);
  });
});

describe('readBuild', () => {
  it('reads nested files with text only for HTML, CSS and JS', () => {
    const dir = mkdtempSync(join(tmpdir(), 'check-base-'));
    try {
      mkdirSync(join(dir, 'assets'));
      writeFileSync(join(dir, 'index.html'), '<script src="/window-seat/assets/a.js"></script>');
      writeFileSync(join(dir, 'assets', 'a.js'), 'x');
      writeFileSync(join(dir, 'assets', 'b.png'), 'png');
      expect(readBuild(dir)).toEqual([
        { path: 'assets/a.js', text: 'x' },
        { path: 'assets/b.png' },
        { path: 'index.html', text: '<script src="/window-seat/assets/a.js"></script>' },
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the production build', () => {
  type Output = { output: Array<{ type: string; fileName: string; code?: string; source?: unknown }> };

  let built: Promise<BuiltFile[]> | undefined;
  /** The production build, in memory, made once for the tests below. */
  const productionBuild = (): Promise<BuiltFile[]> =>
    (built ??= (
      build({
        configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)),
        mode: 'production',
        logLevel: 'silent',
        build: { write: false },
      }) as unknown as Promise<Output | Output[]>
    ).then((result) =>
      (Array.isArray(result) ? result : [result])
        .flatMap((o) => o.output)
        .map((chunk) => ({
          path: chunk.fileName,
          text: chunk.type === 'chunk' ? (chunk.code ?? '') : String(chunk.source ?? ''),
        }))
        // A build in memory leaves out public/, which goes into dist/ as it is.
        .concat(readBuild(fileURLToPath(new URL('../public', import.meta.url))) as { path: string; text: string }[]),
    ));

  it('passes the base-path check', async () => {
    const files = await productionBuild();
    const { checked, problems } = checkBasePaths(files, BASE);
    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThan(0);
  }, 60_000);

  it('emits the station-name font subset and resolves its URL under /window-seat/', async () => {
    const files = await productionBuild();
    const fonts = files.filter((file) => /^assets\/station-names-[\w-]+\.woff2$/.test(file.path));
    expect(fonts.map((file) => file.path)).toHaveLength(1);
    const url = BASE + (fonts[0]?.path ?? '');
    const scripts = files.filter((file) => kindOf(file.path) === 'js');
    // The loader's URL is in the bundle as a root-absolute path the check reads and resolves.
    expect(scripts.flatMap((file) => extractUrls('js', file.text ?? ''))).toContain(url);
    expect(checkBasePaths(files, BASE).problems).toEqual([]);
    // Drop the font from the build and the check reports its URL.
    const without = files.filter((file) => file !== fonts[0]);
    expect(checkBasePaths(without, BASE).problems.join('\n')).toContain(`${url} points at a missing file`);
  }, 60_000);
});
