/**
 * Builds the station-name font subset (`src/assets/fonts/station-names.woff2`) from Noto Sans
 * JP, SIL Open Font License 1.1 (`src/assets/fonts/OFL.txt`).
 *
 * The subset holds exactly the characters the station name generator can produce
 * (`STATION_NAME_CHARACTERS` in src/world/stationNames.ts), at one weight (Bold, 700), as
 * WOFF2. It is committed, so the build and CI need no Python; a unit test
 * (scripts/subset-font.test.ts) fails when the generator's characters drift from the subset's
 * cmap, and then this script is re-run:
 *
 *   curl -fLo NotoSansJP.ttf "<SOURCE_URL below>"
 *   python3 -m pip install fonttools==4.69.1 brotli==1.2.1
 *   node scripts/subset-font.ts NotoSansJP.ttf
 *
 * Set PYTHON to use another interpreter than `python3`. The source file is pinned by URL (a
 * fixed commit of github.com/google/fonts) and checked by SHA-256 before use.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runnerImport } from 'vite';

/** The variable Noto Sans JP (version 2.004) at a fixed commit of github.com/google/fonts. */
export const SOURCE_URL =
  'https://raw.githubusercontent.com/google/fonts/1179807583d55291a13604e30b6affd988d08bb4/ofl/notosansjp/NotoSansJP%5Bwght%5D.ttf';
/** SHA-256 of the file at SOURCE_URL. */
export const SOURCE_SHA256 = 'c2f3b4d463500a2ddcd3849cded1fceeb9fd6d1c32e6cbecd568453ba50fc68f';
/** The one weight the boards use. */
export const WEIGHT = 700;
/** The subset's timestamp (2026-01-01T00:00:00Z), for byte-for-byte reproducible output. */
const SOURCE_DATE_EPOCH = '1767225600';
/** Where the subset is written, relative to the repository root. */
export const OUTPUT = 'src/assets/fonts/station-names.woff2';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** The fontTools subsetter arguments (after the input font). */
export function subsetArguments(textFile: string, output: string): string[] {
  return [
    `--text-file=${textFile}`,
    '--flavor=woff2',
    // Kerning only: the boards are horizontal, so no vertical forms or alternates.
    '--layout-features=kern',
    // Keep the whole name table: the copyright and the licence notice (name IDs 0, 13, 14).
    '--name-IDs=*',
    '--no-hinting',
    '--drop-tables+=vhea,vmtx,BASE',
    `--output-file=${output}`,
  ];
}

/** Loads a TypeScript module of this repository with extensionless imports, through Vite. */
async function load<T>(path: string): Promise<T> {
  const { module } = await runnerImport<T>(join(ROOT, path), { configFile: false, logLevel: 'silent' });
  return module;
}

async function main(argv: readonly string[]): Promise<number> {
  const source = argv[0];
  if (source === undefined) {
    console.error(`usage: node scripts/subset-font.ts <NotoSansJP[wght].ttf from ${SOURCE_URL}>`);
    return 1;
  }
  const sha = createHash('sha256').update(readFileSync(source)).digest('hex');
  if (sha !== SOURCE_SHA256) {
    console.error(`subset-font: ${source} has SHA-256 ${sha}, expected ${SOURCE_SHA256} (${SOURCE_URL})`);
    return 1;
  }

  const { STATION_NAME_CHARACTERS: characters } = await load<typeof import('../src/world/stationNames')>(
    'src/world/stationNames.ts',
  );
  const { cmapCodePoints, glyphCount, readWoff2 } = await load<typeof import('./woff2')>('scripts/woff2.ts');

  const python = process.env.PYTHON ?? 'python3';
  // A fixed head.modified time, so the same inputs give the same bytes.
  const env = { ...process.env, SOURCE_DATE_EPOCH: SOURCE_DATE_EPOCH };
  const work = mkdtempSync(join(tmpdir(), 'subset-font-'));
  const output = join(ROOT, OUTPUT);
  try {
    const textFile = join(work, 'characters.txt');
    const instance = join(work, 'NotoSansJP-Bold.ttf');
    writeFileSync(textFile, characters, 'utf8');
    execFileSync(
      python,
      ['-m', 'fontTools.varLib.instancer', resolve(source), `wght=${WEIGHT}`, '--update-name-table', '-o', instance],
      { stdio: 'inherit', env },
    );
    execFileSync(python, ['-m', 'fontTools.subset', instance, ...subsetArguments(textFile, output)], {
      stdio: 'inherit',
      env,
    });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }

  const bytes = readFileSync(output);
  const font = readWoff2(bytes);
  const expected = new Set([...characters].map((c) => c.codePointAt(0) ?? 0));
  const covered = cmapCodePoints(font);
  const missing = [...expected].filter((c) => !covered.has(c));
  const extra = [...covered].filter((c) => !expected.has(c));
  if (missing.length > 0 || extra.length > 0) {
    const show = (cs: number[]): string => String.fromCodePoint(...cs);
    console.error(`subset-font: cmap mismatch; missing "${show(missing)}", extra "${show(extra)}"`);
    return 1;
  }
  console.log(
    `subset-font: wrote ${OUTPUT}: ${bytes.byteLength} bytes, ${expected.size} characters, ${glyphCount(font)} glyphs`,
  );
  return 0;
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(realpathSync(resolve(entry))).href) {
  process.exitCode = await main(process.argv.slice(2));
}
