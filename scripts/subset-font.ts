/**
 * Builds the font subsets in `src/assets/fonts/`, all under the SIL Open Font License 1.1 (the
 * licence texts are beside them):
 *
 * - `station-names.woff2`, from Noto Sans JP: exactly the characters the station name generator can
 *   produce (`STATION_NAME_CHARACTERS` in src/world/stationNames.ts), at one weight (Bold, 700);
 * - `poster-gothic.woff2`, `poster-mincho.woff2` and `poster-round.woff2`, from Noto Sans JP, Noto
 *   Serif JP and Zen Maru Gothic Bold: exactly the characters the carriage's advertisements set in
 *   each (scripts/poster-characters.ts), the first two in every weight;
 * - `seasons-gothic.woff2`, `seasons-mincho.woff2` and `seasons-round.woff2`, from the same three: the characters that only the
 *   other three seasons' advertisements and notices set, which a summer never loads.
 *
 * They are committed, so the build and CI need no Python; a unit test (scripts/subset-font.test.ts)
 * fails when the characters drift from a subset's cmap, and then this script is re-run, with the
 * source file of the subset's font at its URL below:
 *
 *   curl -fLo font.ttf "<the subset's url below>"
 *   python3 -m pip install fonttools==4.69.1 brotli==1.2.1
 *   node scripts/subset-font.ts <station-names|poster-gothic|poster-mincho|poster-round|seasons-gothic|seasons-mincho|seasons-round> font.ttf
 *
 * Set PYTHON to use another interpreter than `python3`. The source files are pinned by URL (a
 * fixed commit of github.com/google/fonts) and checked by SHA-256 before use.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runnerImport } from 'vite';

/** Google Fonts' OFL fonts at a fixed commit. */
const GOOGLE_FONTS = 'https://raw.githubusercontent.com/google/fonts/1179807583d55291a13604e30b6affd988d08bb4/ofl';

interface Source {
  readonly url: string;
  readonly sha256: string;
}

const NOTO_SANS_JP: Source = {
  url: `${GOOGLE_FONTS}/notosansjp/NotoSansJP%5Bwght%5D.ttf`,
  sha256: 'c2f3b4d463500a2ddcd3849cded1fceeb9fd6d1c32e6cbecd568453ba50fc68f',
};
const NOTO_SERIF_JP: Source = {
  url: `${GOOGLE_FONTS}/notoserifjp/NotoSerifJP%5Bwght%5D.ttf`,
  sha256: '2fd527ba12b6a44ec30d796d633360da0aeba6c5d4af1304ce12bb4dc15a7dfc',
};
const ZEN_MARU_GOTHIC_BOLD: Source = {
  url: `${GOOGLE_FONTS}/zenmarugothic/ZenMaruGothic-Bold.ttf`,
  sha256: 'fe24426b9c8b5523a0146a8235c8674eccf0493af354a53ec895c3596d9eb745',
};

/** A subset: the font it is cut from, the one weight it keeps of a variable one (else all), and its licence's file. */
export interface Subset {
  readonly source: Source;
  readonly weight?: number;
  readonly licence: string;
}

export const SUBSETS = {
  'station-names': { source: NOTO_SANS_JP, weight: 700, licence: 'OFL.txt' },
  'poster-gothic': { source: NOTO_SANS_JP, licence: 'OFL.txt' },
  'poster-mincho': { source: NOTO_SERIF_JP, licence: 'OFL-NotoSerifJP.txt' },
  'poster-round': { source: ZEN_MARU_GOTHIC_BOLD, licence: 'OFL-ZenMaruGothic.txt' },
  'seasons-gothic': { source: NOTO_SANS_JP, licence: 'OFL.txt' },
  'seasons-mincho': { source: NOTO_SERIF_JP, licence: 'OFL-NotoSerifJP.txt' },
  'seasons-round': { source: ZEN_MARU_GOTHIC_BOLD, licence: 'OFL-ZenMaruGothic.txt' },
} as const satisfies Record<string, Subset>;
export type SubsetName = keyof typeof SUBSETS;

/** Where a subset is written, relative to the repository root. */
export const outputOf = (name: SubsetName): string => `src/assets/fonts/${name}.woff2`;

/** The subsets' timestamp (2026-01-01T00:00:00Z), for byte-for-byte reproducible output. */
const SOURCE_DATE_EPOCH = '1767225600';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** The fontTools subsetter arguments (after the input font). */
export function subsetArguments(textFile: string, output: string): string[] {
  return [
    `--text-file=${textFile}`,
    '--flavor=woff2',
    // Kerning only: the boards are horizontal and the advertisements' columns are set by hand, so no vertical forms or alternates.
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

/** The characters a subset holds. */
async function charactersOf(name: SubsetName): Promise<string> {
  if (name === 'station-names') {
    return (await load<typeof import('../src/world/stationNames')>('src/world/stationNames.ts')).STATION_NAME_CHARACTERS;
  }
  const { posterCharacters, seasonCharacters } = await load<typeof import('./poster-characters')>('scripts/poster-characters.ts');
  const [set, face] = name.split('-') as ['poster' | 'seasons', 'gothic' | 'mincho' | 'round'];
  return (set === 'seasons' ? seasonCharacters() : posterCharacters())[face];
}

async function main(argv: readonly string[]): Promise<number> {
  const [name, file] = argv;
  if (name === undefined || !(name in SUBSETS) || file === undefined) {
    console.error('usage: node scripts/subset-font.ts <subset> <source font>');
    for (const [each, { source }] of Object.entries(SUBSETS)) console.error(`  ${each} from ${source.url}`);
    return 1;
  }
  const subset: Subset = SUBSETS[name as SubsetName];
  const { url, sha256 } = subset.source;
  const sha = createHash('sha256').update(readFileSync(file)).digest('hex');
  if (sha !== sha256) {
    console.error(`subset-font: ${file} has SHA-256 ${sha}, expected ${sha256} (${url})`);
    return 1;
  }

  const characters = await charactersOf(name as SubsetName);
  const { cmapCodePoints, glyphCount, readWoff2 } = await load<typeof import('./woff2')>('scripts/woff2.ts');

  const python = process.env.PYTHON ?? 'python3';
  // A fixed head.modified time, so the same inputs give the same bytes.
  const env = { ...process.env, SOURCE_DATE_EPOCH: SOURCE_DATE_EPOCH };
  const work = mkdtempSync(join(tmpdir(), 'subset-font-'));
  const output = join(ROOT, outputOf(name as SubsetName));
  try {
    const textFile = join(work, 'characters.txt');
    writeFileSync(textFile, characters, 'utf8');
    let font = resolve(file);
    if (subset.weight !== undefined) {
      const instance = join(work, 'instance.ttf');
      execFileSync(python, ['-m', 'fontTools.varLib.instancer', font, `wght=${subset.weight}`, '--update-name-table', '-o', instance], {
        stdio: 'inherit',
        env,
      });
      font = instance;
    }
    execFileSync(python, ['-m', 'fontTools.subset', font, ...subsetArguments(textFile, output)], { stdio: 'inherit', env });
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
    `subset-font: wrote ${outputOf(name as SubsetName)}: ${bytes.byteLength} bytes, ${expected.size} characters, ${glyphCount(font)} glyphs`,
  );
  return 0;
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(realpathSync(resolve(entry))).href) {
  process.exitCode = await main(process.argv.slice(2));
}
