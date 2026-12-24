import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { stripComments } from './testing/source';

// The simulation and world generator, and the config and motion preferences they import, stay
// pure: no Three.js, no renderer, no DOM UI. And the engine knows nothing about the DOM UI:
// nothing under src/render/ imports src/ui/.

const SRC = dirname(fileURLToPath(import.meta.url));
/** Directories and files under src/ the purity guard checks. */
const GUARDED = ['sim', 'world', 'config.ts', 'motion.ts'];
const FORBIDDEN_DIRS = ['render', 'ui'];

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

/**
 * Why `specifier`, imported from `file`, breaks the guard, or null when it is allowed. The
 * guard forbids the `forbidden` directories under src/, and Three.js unless `allowThree`.
 */
function violation(
  file: string,
  specifier: string,
  forbidden: readonly string[] = FORBIDDEN_DIRS,
  allowThree = false,
): string | null {
  if (!allowThree && (specifier === 'three' || specifier.startsWith('three/'))) return `imports ${specifier}`;
  if (!specifier.startsWith('.')) return null;
  const target = relative(SRC, resolve(dirname(file), specifier));
  for (const dir of forbidden) {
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
    // The render guard: Three.js and the rest of src/ are fine, src/ui/ is not.
    const engine = join(SRC, 'render', 'Engine.ts');
    expect(violation(engine, 'three', ['ui'], true)).toBeNull();
    expect(violation(engine, '../sim/Ride', ['ui'], true)).toBeNull();
    expect(violation(engine, '../motion', ['ui'], true)).toBeNull();
    expect(violation(engine, './toon', ['ui'], true)).toBeNull();
    expect(violation(engine, '../ui/controls', ['ui'], true)).not.toBeNull();
    expect(violation(engine, '../ui', ['ui'], true)).not.toBeNull();
    expect(violation(engine, '../uikit', ['ui'], true)).toBeNull();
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

  it('keeps src/audio free of three, src/render and src/ui', () => {
    const files = tsFiles(join(SRC, 'audio'));
    expect(files).toContain(join(SRC, 'audio', 'TrainSynth.ts'));
    const problems = files.flatMap((file) =>
      importSpecifiers(readFileSync(file, 'utf8'))
        .map((specifier) => violation(file, specifier))
        .filter((v): v is string => v !== null)
        .map((v) => `${relative(SRC, file)} ${v}`),
    );
    expect(problems).toEqual([]);
  });

  it('keeps src/render free of src/ui', () => {
    const files = tsFiles(join(SRC, 'render'));
    expect(files).toContain(join(SRC, 'render', 'Engine.ts'));
    const problems = files.flatMap((file) =>
      importSpecifiers(readFileSync(file, 'utf8'))
        .map((specifier) => violation(file, specifier, ['ui'], true))
        .filter((v): v is string => v !== null)
        .map((v) => `${relative(SRC, file)} ${v}`),
    );
    expect(problems).toEqual([]);
  });
});
