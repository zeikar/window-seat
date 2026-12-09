import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The simulation and world generator, and the config they import, stay pure: no Three.js, no
// renderer, no DOM UI.

const SRC = dirname(fileURLToPath(import.meta.url));
/** Directories and files under src/ the guard checks. */
const GUARDED = ['sim', 'world', 'config.ts'];
const FORBIDDEN_DIRS = ['render', 'ui'];

/**
 * `source` with its `//` and `/* *\/` comments blanked out (newlines kept). String-aware for
 * '…', "…" and `…` literals, so comment markers inside strings survive; it does not parse
 * regex literals or `${}` nesting, which the guarded files do not need.
 */
export function stripComments(source: string): string {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const c = source[i] ?? '';
    const next = source[i + 1];
    if (c === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i++;
      out += ' ';
    } else if (c === '/' && next === '*') {
      const close = source.indexOf('*/', i + 2);
      const stop = close === -1 ? source.length : close + 2;
      out += ' ' + source.slice(i, stop).replace(/[^\n]/g, '');
      i = stop;
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < source.length && source[j] !== c && (c === '`' || source[j] !== '\n')) {
        j += source[j] === '\\' ? 2 : 1;
      }
      out += source.slice(i, j + 1);
      i = j + 1;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Every module specifier a TypeScript source imports or re-exports, static or dynamic. */
export function importSpecifiers(source: string): string[] {
  const code = stripComments(source);
  const patterns = [
    /\b(?:import|export)\s[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/g,
    /\brequire\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/g,
  ];
  return patterns.flatMap((re) => [...code.matchAll(re)].map((m) => m[1] ?? ''));
}

/** Why `specifier`, imported from `file`, breaks the guard, or null when it is allowed. */
function violation(file: string, specifier: string): string | null {
  if (specifier === 'three' || specifier.startsWith('three/')) return `imports ${specifier}`;
  if (!specifier.startsWith('.')) return null;
  const target = relative(SRC, resolve(dirname(file), specifier));
  for (const dir of FORBIDDEN_DIRS) {
    if (target === dir || target.startsWith(dir + sep)) return `imports src/${target}`;
  }
  return null;
}

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return tsFiles(path);
    return /\.(?:ts|tsx|mts|js)$/.test(entry.name) ? [path] : [];
  });
}

describe('import guard', () => {
  it('finds static, side-effect, re-export and dynamic imports', () => {
    const sample = [
      "import { Mesh } from 'three';",
      "import type { X } from '../render/Engine';",
      "import '../ui/controls';",
      "export { y } from './y';",
      "const m = await import('three/addons/foo.js');",
      'import {\n  a,\n  b,\n} from "../config";',
      "import {\n  // don't\n  Mesh,\n} from 'three/src/Three.js';",
      'import {\n  /* "quoted" `tick` */ Group,\n} from \'../render/group\';',
      "const s = '// not a comment'; import('../ui/later');",
      "// import { gone } from 'commented-out';",
      "/* import { gone } from 'commented-out'; */",
    ].join('\n');
    expect(importSpecifiers(sample).sort()).toEqual(
      [
        'three',
        '../render/Engine',
        '../ui/controls',
        './y',
        'three/addons/foo.js',
        '../config',
        'three/src/Three.js',
        '../render/group',
        '../ui/later',
      ].sort(),
    );
    const file = join(SRC, 'world', 'x.ts');
    expect(violation(file, 'three')).not.toBeNull();
    expect(violation(file, 'three/addons/foo.js')).not.toBeNull();
    expect(violation(file, '../render/Engine')).not.toBeNull();
    expect(violation(file, '../ui')).not.toBeNull();
    expect(violation(file, '../config')).toBeNull();
    expect(violation(file, '../sim/random')).toBeNull();
    expect(violation(file, '../renderer-free')).toBeNull();
  });

  it('keeps src/sim, src/world and src/config.ts free of three, src/render and src/ui', () => {
    const files = GUARDED.flatMap((entry) => {
      const path = join(SRC, entry);
      return statSync(path).isDirectory() ? tsFiles(path) : [path];
    });
    expect(files).toContain(join(SRC, 'config.ts'));
    expect(files.length).toBeGreaterThan(0);
    const problems = files.flatMap((file) =>
      importSpecifiers(readFileSync(file, 'utf8'))
        .map((specifier) => violation(file, specifier))
        .filter((v): v is string => v !== null)
        .map((v) => `${relative(SRC, file)} ${v}`),
    );
    expect(problems).toEqual([]);
  });
});
