/**
 * Base-path asset check for the GitHub Pages build (`npm run check:base`).
 *
 * The site is served from https://zeikar.dev/window-seat/, so every asset URL in the
 * build must live under `/window-seat/` and point at a file that exists in `dist/`.
 * This scans every HTML, CSS, JS and XML file in the build for asset URLs:
 *
 * - HTML: `src`, `href`, `poster` and `srcset` attributes, plus inline CSS `url()`.
 * - CSS: `url()` and `@import` (so self-hosted fonts are covered automatically).
 * - HTML and XML: whole URLs of our own site, wherever they stand (the share card's tags, the canonical
 *   link, JSON-LD, the sitemap), which must resolve under the base as well. A plain link to
 *   the hub, the site's bare root, is let through: the credit is one.
 * - JS: quoted root-absolute paths that end in a file extension, e.g. `"/window-seat/assets/a.png"`.
 *
 * External URLs (`https:`, `data:`, `//host`, `#fragment`, ...) are skipped. Relative URLs in
 * HTML and CSS are resolved against the file that contains them, the same way the browser does.
 *
 * Run with `node scripts/check-base-paths.ts [distDir]` (Node 22.18+ strips the types itself).
 */
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Must match `BASE` in vite.config.ts (a unit test keeps them in sync). */
export const BASE = '/window-seat/';

/** Where the site is served from. */
export const SITE = 'https://zeikar.dev';

/** A file in the build output. `path` is relative to the output dir, with `/` separators. */
export interface BuiltFile {
  readonly path: string;
  /** Contents, for the files that are scanned (HTML, CSS, JS, XML). Other files only need to exist. */
  readonly text?: string;
}

export interface CheckResult {
  /** Number of asset URLs that were checked. */
  readonly checked: number;
  /** One message per bad URL; empty when the build is fine. */
  readonly problems: string[];
}

type Kind = 'html' | 'css' | 'js' | 'xml';

const KIND_BY_EXTENSION: Readonly<Record<string, Kind>> = {
  '.html': 'html',
  '.htm': 'html',
  '.css': 'css',
  '.js': 'js',
  '.mjs': 'js',
  '.xml': 'xml',
};

const HTML_ATTRIBUTE = /\b(?:src|href|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
const SITE_URL = new RegExp(`(${SITE.replaceAll('.', '\\.')}/[^\\s"'<>]*)`, 'g');
/** The credit's link out of the page, to the hub, whatever else the tag says. */
const HUB_LINK = `<a href="${SITE}/"`;
const HTML_SRCSET = /\bsrcset\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const CSS_URL = /\burl\(\s*(?:"([^"]*)"|'([^']*)'|([^\s"')]+))\s*\)/gi;
const CSS_IMPORT = /@import\s+(?:"([^"]*)"|'([^']*)')/gi;
const JS_ABSOLUTE_PATH = /(["'`])(\/(?!\/)[^"'`\s\\${}]*\.[A-Za-z0-9]{1,8}(?:[?#][^"'`\s\\${}]*)?)\1/g;

/** Returns the file's kind if its contents should be scanned for asset URLs. */
export function kindOf(path: string): Kind | undefined {
  return KIND_BY_EXTENSION[extname(path).toLowerCase()];
}

function firstGroup(match: RegExpMatchArray): string {
  return match.slice(1).find((group) => group !== undefined) ?? '';
}

function collect(text: string, pattern: RegExp): string[] {
  return [...text.matchAll(pattern)].map(firstGroup);
}

/** Extracts the asset URLs referenced by one file, as written in the file. */
export function extractUrls(kind: Kind, text: string): string[] {
  switch (kind) {
    case 'html': {
      text = text.replaceAll(HUB_LINK, '');
      const srcsets = collect(text, HTML_SRCSET).flatMap((value) =>
        value
          .split(',')
          .map((candidate) => candidate.trim().split(/\s+/)[0] ?? '')
          .filter((url) => url !== ''),
      );
      return [...collect(text, HTML_ATTRIBUTE).filter((url) => !url.startsWith(SITE)), ...srcsets, ...extractUrls('css', text), ...collect(text, SITE_URL)];
    }
    case 'css':
      return [...collect(text, CSS_URL), ...collect(text, CSS_IMPORT)];
    case 'xml':
      return collect(text, SITE_URL);
    case 'js':
      return [...text.matchAll(JS_ABSOLUTE_PATH)].map((match) => match[2] ?? '');
  }
}

/** True for URLs that do not point into this site: other origins, data, fragments, ... */
function isExternal(url: string): boolean {
  return url === '' || url.startsWith('#') || url.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(url);
}

/**
 * Checks that every asset URL in the build resolves under `base` to a file in the build.
 * Pure: takes the build as a list of files, so tests can feed it any output.
 */
export function checkBasePaths(files: readonly BuiltFile[], base: string = BASE): CheckResult {
  if (!base.startsWith('/') || !base.endsWith('/')) {
    throw new Error(`base must start and end with "/": ${base}`);
  }
  const present = new Set(files.map((file) => file.path));
  const problems: string[] = [];
  let checked = 0;

  for (const file of files) {
    const kind = kindOf(file.path);
    if (kind === undefined || file.text === undefined) continue;
    for (const raw of extractUrls(kind, file.text)) {
      const url = raw.trim().replace(new RegExp(`^${SITE}(?=/)`), '');
      if (isExternal(url)) continue;
      checked += 1;
      // Resolve the way the browser does: relative URLs against the referencing file.
      const origin = 'http://check.invalid';
      let pathname: string;
      try {
        pathname = decodeURIComponent(new URL(url, origin + base + file.path).pathname);
      } catch {
        problems.push(`${file.path}: ${url} is not a valid URL`);
        continue;
      }
      if (!pathname.startsWith(base)) {
        problems.push(`${file.path}: ${url} is outside the ${base} base`);
        continue;
      }
      let target = pathname.slice(base.length);
      if (target === '' || target.endsWith('/')) target += 'index.html';
      if (!present.has(target)) {
        problems.push(`${file.path}: ${url} points at a missing file (${target} is not in the build)`);
      }
    }
  }
  return { checked, problems };
}

/** Reads a build output dir into `BuiltFile`s (text only for the scanned kinds). */
export function readBuild(dir: string): BuiltFile[] {
  const entries = readdirSync(dir, { recursive: true, encoding: 'utf8' });
  return entries
    .filter((entry) => statSync(join(dir, entry)).isFile())
    .sort()
    .map((entry) => {
      const path = entry.split(sep).join('/');
      return kindOf(path) === undefined ? { path } : { path, text: readFileSync(join(dir, entry), 'utf8') };
    });
}

function main(argv: readonly string[]): number {
  const dir = resolve(argv[0] ?? 'dist');
  let files: BuiltFile[];
  try {
    files = readBuild(dir);
  } catch (error) {
    console.error(`check:base: cannot read ${dir} (run \`npm run build\` first): ${String(error)}`);
    return 1;
  }
  if (!files.some((file) => file.path === 'index.html')) {
    console.error(`check:base: ${dir} has no index.html (run \`npm run build\` first)`);
    return 1;
  }
  const { checked, problems } = checkBasePaths(files);
  if (problems.length > 0) {
    console.error(`check:base: ${problems.length} asset URL(s) do not resolve under ${BASE}:`);
    for (const problem of problems) console.error(`  ${problem}`);
    return 1;
  }
  console.log(`check:base: ${checked} asset URL(s) in ${files.length} file(s) resolve under ${BASE}`);
  return 0;
}

// Compare real paths: import.meta.url is resolved through symlinks, argv[1] is as typed.
const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(realpathSync(resolve(entry))).href) {
  process.exitCode = main(process.argv.slice(2));
}
