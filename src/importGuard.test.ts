import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The simulation and world generator stay pure: no Three.js, no renderer, no DOM UI.

const SRC = dirname(fileURLToPath(import.meta.url));
const GUARDED = ['sim', 'world'];
const FORBIDDEN_DIRS = ['render', 'ui'];

/** Every module specifier a TypeScript source imports or re-exports, static or dynamic. */
export function importSpecifiers(source: string): string[] {
  const patterns = [
    /\b(?:import|export)\s[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/g,
    /\brequire\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/g,
  ];
  return patterns.flatMap((re) => [...source.matchAll(re)].map((m) => m[1] ?? ''));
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
    ].join('\n');
    expect(importSpecifiers(sample).sort()).toEqual(
      ['three', '../render/Engine', '../ui/controls', './y', 'three/addons/foo.js', '../config'].sort(),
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

  it('keeps src/sim and src/world free of three, src/render and src/ui', () => {
    const files = GUARDED.flatMap((dir) => tsFiles(join(SRC, dir)));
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
