import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  checklistItems,
  checkVerification,
  parseEvidence,
  parseStatus,
  parseVerificationMap,
  testTitles,
  type ReadFile,
} from './testing/verification';

// The verification-map guard (docs/PLAN.md section 10): docs/VERIFICATION.md maps every
// checklist item to tests or manual steps, and this fails when a cited file or test title goes
// missing, moves out of its cited describe path, is skipped or is expected to fail. The parser
// and checker live in src/testing/verification.ts; the fixtures below show they catch a renamed
// file, a changed or moved title, a skipped or failing test and a dropped item.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const readRepoFile: ReadFile = (path) => {
  const full = join(ROOT, path);
  try {
    return statSync(full).isFile() ? readFileSync(full, 'utf8') : undefined;
  } catch {
    return undefined;
  }
};

const PLAN = `# Plan

## 9. Phases

- [ ] Not a checklist item.

## 10. Verification checklist

- [ ] The ride starts on page load.
- [x] The same seed gives the
  same line.
- [ ] Stations come later.

Each item maps to a test.

## 11. Instructions

- [ ] Not a checklist item either.
`;

const MAP = `# Verification map

| Item | Status | Evidence |
|---|---|---|
| The ride starts on page load. | covered | \`test: src/ride.test.ts › Ride › starts on load\`<br>\`manual: open the page\` |
| The same seed gives the same line. | covered | test: e2e/seed.spec.ts › the same seed gives the same frames |
| Stations come later. | pending: Phase 2 | |

Text after the table.
`;

const FILES: Record<string, string> = {
  'src/ride.test.ts': `
import { describe, it } from 'vitest';
describe('Ride', () => {
  it('starts on load', () => {});
});
`,
  'e2e/seed.spec.ts': `
import { test } from '@playwright/test';
test('the same seed gives the same frames', async () => {});
`,
};

const reader =
  (files: Record<string, string>): ReadFile =>
  (path) =>
    files[path];

/** The fixture files with one of them edited. */
const edited = (path: string, from: string | RegExp, to: string): ReadFile =>
  reader({ ...FILES, [path]: (FILES[path] ?? '').replace(from, to) });

describe('verification map parser', () => {
  it('reads the rows, statuses and evidence of the table', () => {
    const { rows, problems } = parseVerificationMap(MAP);
    expect(problems).toEqual([]);
    expect(rows.map((r) => [r.item, r.status])).toEqual([
      ['The ride starts on page load.', { kind: 'covered' }],
      ['The same seed gives the same line.', { kind: 'covered' }],
      ['Stations come later.', { kind: 'pending', phase: 2 }],
    ]);
    expect(rows[0]?.evidence).toEqual([
      { kind: 'test', file: 'src/ride.test.ts', describes: ['Ride'], title: 'starts on load' },
      { kind: 'manual', step: 'open the page' },
    ]);
    expect(rows[1]?.evidence).toEqual([
      { kind: 'test', file: 'e2e/seed.spec.ts', describes: [], title: 'the same seed gives the same frames' },
    ]);
    expect(rows[2]?.evidence).toEqual([]);
  });

  it('parses every status and rejects anything else', () => {
    expect(parseStatus('covered')).toEqual({ kind: 'covered' });
    expect(parseStatus('manual')).toEqual({ kind: 'manual' });
    expect(parseStatus('partial: Phase 2')).toEqual({ kind: 'partial', phase: 2 });
    expect(parseStatus('pending: Phase 3')).toEqual({ kind: 'pending', phase: 3 });
    expect(parseStatus('pending: #9')).toEqual({ kind: 'pending', issue: 9 });
    for (const bad of ['', 'Covered', 'done', 'pending', 'pending: phase 2', 'pending: 9']) {
      expect(parseStatus(bad)).toBeNull();
    }
  });

  it('rejects malformed evidence', () => {
    expect(parseEvidence('see the tests')).toMatch(/neither/);
    expect(parseEvidence('manual:')).toMatch(/empty manual step/);
    expect(parseEvidence('test: src/a.test.ts')).toMatch(/no test title/);
    expect(parseEvidence('test: src/a.test.ts ›  › title')).toMatch(/no test title/);
    expect(parseEvidence('test: /abs/a.test.ts › title')).toMatch(/repository-relative/);
    expect(parseEvidence('test: ../a.test.ts › title')).toMatch(/repository-relative/);
  });

  it('reports a missing table and rows with the wrong number of cells', () => {
    expect(parseVerificationMap('# Nothing here\n').problems).toEqual([
      'no table with the header | Item | Status | Evidence |',
    ]);
    const short = MAP.replace('| Stations come later. | pending: Phase 2 | |', '| Stations come later. |');
    expect(parseVerificationMap(short).problems).toEqual(['line 7: expected 3 cells, found 1']);
  });

  it('reads the section 10 checklist items, and only those', () => {
    expect(checklistItems(PLAN)).toEqual([
      'The ride starts on page load.',
      'The same seed gives the same line.',
      'Stations come later.',
    ]);
  });
});

describe('test titles', () => {
  it('keys literal tests by their describe path, outermost first, in Vitest and Playwright files', () => {
    const index = testTitles(`
describe('outer', () => {
  describe.concurrent("inner \\"quoted\\"", () => {
    it('a', () => {});
    it.only("it's b", () => {});
  });
  it('c', () => {});
});
test.describe('pw group', () => {
  test.use({ deviceScaleFactor: 3 });
  test(
    'pw test on its own line',
    async () => {},
  );
});
test('top level', async () => {});
`);
    expect([...index.tests].sort()).toEqual([
      'outer › c',
      'outer › inner "quoted" › a',
      "outer › inner \"quoted\" › it's b",
      'pw group › pw test on its own line',
      'top level',
    ]);
    expect(index.skipped.size).toBe(0);
  });

  it('keeps skipped and expected-to-fail tests and the tests in skipped describe blocks apart', () => {
    const index = testTitles(`
describe('runs', () => {
  it.skip('skipped', () => {});
  it.todo('to do');
  test.fixme('to fix', async () => {});
  it.fails('expected to fail', () => {});
  test.fail('expected to fail in Playwright', async () => {});
  it('runs', () => {});
});
describe.skip('skipped group', () => {
  describe('inner', () => {
    it('inside', () => {});
  });
});
test.describe.fixme('pw group', () => {
  test('inside', async () => {});
});
`);
    expect([...index.tests].sort()).toEqual(['runs › runs']);
    expect([...index.skipped].sort()).toEqual([
      'pw group › inside',
      'runs › expected to fail',
      'runs › expected to fail in Playwright',
      'runs › skipped',
      'runs › to do',
      'runs › to fix',
      'skipped group › inner › inside',
    ]);
  });

  it('treats curried .each and .for describes as describes without a citable title', () => {
    const index = testTitles(`
describe.each([1, 2])('table %i', (n) => {
  it('inside each', () => {});
});
describe.for([1, 2])('for %i', (n) => {
  describe('inner', () => {
    it('inside for', () => {});
  });
});
describe.concurrent.each\`
  a | b
  \${1} | \${2}
\`('tagged $a', ({ a }) => {
  it('inside tagged each', () => {});
});
it.each([1, 2])('each %i', () => {});
test.for([1, 2])('for %i', () => {});
describe('plain', () => {
  it('after them', () => {});
});
`);
    expect([...index.tests]).toEqual(['plain › after them']);
    expect(index.skipped.size).toBe(0);
  });

  it('counts curried .skipIf and .runIf tests and describes as conditional, so not as running', () => {
    const index = testTitles(`
describe.skipIf(process.env.CI)('skipped on CI', () => {
  it('inside skipIf', () => {});
});
describe.runIf(isLinux())('linux only', () => {
  describe('inner', () => {
    it('inside runIf', () => {});
  });
});
describe('runs', () => {
  it.skipIf(slow)('conditional test', () => {});
  test.runIf(fast())('another conditional', () => {});
  it('always', () => {});
});
describe.skipIf(a).each([1])('both %i', () => {
  it('inside both', () => {});
});
`);
    expect([...index.tests]).toEqual(['runs › always']);
    expect([...index.skipped].sort()).toEqual([
      'linux only › inner › inside runIf',
      'runs › another conditional',
      'runs › conditional test',
      'skipped on CI › inside skipIf',
    ]);
  });

  it('counts a test annotated from inside with test.skip, test.fixme or test.fail as skipped', () => {
    const index = testTitles(`
test.describe('group', () => {
  test('skips on a condition', async ({ browserName }) => {
    test.skip(browserName === 'firefox', 'why');
  });
  test('skips on a computed reason', async ({ browserName }) => {
    test.skip(browserName === 'firefox', reason);
  });
  test('skips on a string comparison', async ({ browserName }) => {
    test.skip('firefox' === browserName, 'why');
  });
  test('skips in a branch', async () => {
    if (slow) test.skip();
  });
  test('to fix', async () => {
    test.fixme();
  });
  test('fails in a step', async () => {
    await test.step('step', async () => {
      test.fail(true, 'why');
    });
  });
  test('runs', async () => {
    test.slow();
    test.setTimeout(60_000);
  });
});
`);
    expect([...index.tests]).toEqual(['group › runs']);
    expect([...index.skipped].sort()).toEqual([
      'group › fails in a step',
      'group › skips in a branch',
      'group › skips on a computed reason',
      'group › skips on a condition',
      'group › skips on a string comparison',
      'group › to fix',
    ]);
  });

  it('applies an annotation outside a test to the innermost describe, or else to the whole file', () => {
    const inDescribe = testTitles(`
test.describe('outer', () => {
  test('before', async () => {});
  test.describe('on some browsers', () => {
    test('above the skip', async () => {});
    test.skip(({ browserName }) => browserName !== 'chromium', 'why');
    test.describe('inner', () => {
      test('inside', async () => {});
    });
  });
  test.describe('skips in a hook', () => {
    test.beforeEach(({ isMobile }) => {
      test.fixme(isMobile, 'why');
    });
    test('hooked', async () => {});
  });
});
`);
    expect([...inDescribe.tests]).toEqual(['outer › before']);
    expect([...inDescribe.skipped].sort()).toEqual([
      'outer › on some browsers › above the skip',
      'outer › on some browsers › inner › inside',
      'outer › skips in a hook › hooked',
    ]);
    const inFile = testTitles(`
test.skip(({ browserName }) => browserName !== 'chromium');
test('top level', async () => {});
test.describe('group', () => {
  test('inside', async () => {});
});
`);
    expect(inFile.tests.size).toBe(0);
    expect([...inFile.skipped].sort()).toEqual(['group › inside', 'top level']);
  });

  it('does not take a skipped test with a computed title for an annotation', () => {
    const index = testTitles(`
describe('group', () => {
  it.skip(\`interpolated \${name}\`, body);
  it.skip('x' + 'y', () => {});
  it.skip(name, async () => {});
  it.skip(name, ({ task }): void => {});
  test.fixme(name, { tag: '@slow' }, async () => {});
  test.fail(name, function () {});
  it('runs', () => {});
});
`);
    expect([...index.tests]).toEqual(['group › runs']);
    expect(index.skipped.size).toBe(0);
  });

  it('keeps the tests in a describe with an unknown modifier uncitable, rather than dropping the block', () => {
    const index = testTitles(`
describe('outer', () => {
  describe.shuffle('A', () => {
    it('shuffled', () => {});
  });
  describe.someday(1)('B', () => {
    it('curried', () => {});
  });
  it('plain', () => {});
});
test.describe.configure({ mode: 'parallel' });
test('after configure', async () => {});
`);
    expect([...index.tests].sort()).toEqual(['after configure', 'outer › plain']);
    expect(index.skipped.size).toBe(0);
  });

  it('reads `x++ / 2` and `x-- / 2` as division, and a slash after a prefix ++ as a regex', () => {
    const index = testTitles(`
let x = 4;
const half = x++ / 2; it('after a postfix increment', () => {}); const z = 1 / 2;
const third = (x)-- / 3; it('after a postfix decrement', () => {}); const w = 1 / 3;
const re = ++/['"]/.lastIndex; it('after a prefix increment', () => {});
`);
    expect([...index.tests]).toEqual([
      'after a postfix increment',
      'after a postfix decrement',
      'after a prefix increment',
    ]);
  });

  it('decodes the escapes in a title', () => {
    const index = testTitles(String.raw`
it('tab\there, \'quoted\', \"double\", back\\slash, \u0041\u{42}\x43, new\nline', () => {});
it("a line \
continued", () => {});
it(` + '`template \\` tick`' + String.raw`, () => {});
`);
    expect([...index.tests]).toEqual([
      'tab\there, \'quoted\', "double", back\\slash, ABC, new\nline',
      'a line continued',
      'template ` tick',
    ]);
  });

  it('ignores calls in comments and literals, and titles that are not a whole literal', () => {
    const index = testTitles(`
// it('commented out', () => {});
/* describe('block comment', () => {}); */
const fixture = "describe('in a string', () => { it('in a string', () => {}); });";
const other = 'it("in a single-quoted string", () => {});';
const template = \`
  it('in a template', () => {});
  \${render(\`it('in a nested template', () => {});\`)}
\`;
const re = /it\\('in a regex'\\)['"(]/;
it.each([1, 2])('each %i', () => {});
it(\`interpolated \${name}\`, () => {});
it('x' + 'y', () => {});
const ok = /x/.test('not a title');
describe(name, () => {
  it('in a describe without a literal title', () => {});
});
it('still found after all that', () => {});
`);
    expect([...index.tests]).toEqual(['still found after all that']);
    expect(index.skipped.size).toBe(0);
  });
});

describe('verification guard', () => {
  /** The fixture files with src/ride.test.ts replaced by `source`. */
  const ride = (source: string): ReadFile => reader({ ...FILES, 'src/ride.test.ts': source });
  /** The fixture map citing `path` in src/ride.test.ts instead of "Ride › starts on load". */
  const citing = (path: string): string => MAP.replace('Ride › starts on load', path);

  it('passes a sound map', () => {
    expect(checkVerification(MAP, PLAN, reader(FILES))).toEqual([]);
  });

  it('fails when a cited file is renamed', () => {
    const { 'src/ride.test.ts': rideTest = '', ...rest } = FILES;
    const renamed = reader({ ...rest, 'src/sim/ride.test.ts': rideTest });
    expect(checkVerification(MAP, PLAN, renamed)).toEqual([
      'line 5: cited file src/ride.test.ts does not exist',
    ]);
  });

  it('fails when a cited test title is changed', () => {
    const changed = edited('src/ride.test.ts', 'starts on load', 'starts');
    expect(checkVerification(MAP, PLAN, changed)).toEqual([
      'line 5: no test "Ride › starts on load" in src/ride.test.ts',
    ]);
  });

  it('fails when an enclosing describe title is changed', () => {
    const changed = edited('src/ride.test.ts', "'Ride'", "'The ride'");
    expect(checkVerification(MAP, PLAN, changed)).toEqual([
      'line 5: no test "Ride › starts on load" in src/ride.test.ts',
    ]);
  });

  it('fails when a test is commented out', () => {
    const commented = edited('e2e/seed.spec.ts', /^test\(/m, '// test(');
    expect(checkVerification(MAP, PLAN, commented)).toEqual([
      'line 6: no test "the same seed gives the same frames" in e2e/seed.spec.ts',
    ]);
  });

  it('fails when a cited test only appears inside a string', () => {
    const quoted = ride(`const fixture = "describe('Ride', () => { it('starts on load', () => {}); });";`);
    expect(checkVerification(MAP, PLAN, quoted)).toEqual([
      'line 5: no test "Ride › starts on load" in src/ride.test.ts',
    ]);
  });

  it('checks the describe path of a citation as a path', () => {
    const missing = ['line 5: no test "Ride › starts on load" in src/ride.test.ts'];
    const movedToSibling = ride(`
describe('Ride', () => {});
describe('Station', () => {
  it('starts on load', () => {});
});
`);
    expect(checkVerification(MAP, PLAN, movedToSibling)).toEqual(missing);
    const staleWithDuplicate = ride(`
describe('Ride', () => {
  it('starts at once', () => {});
});
describe('Station', () => {
  it('starts on load', () => {});
});
`);
    expect(checkVerification(MAP, PLAN, staleWithDuplicate)).toEqual(missing);
    const topLevel = ride(`
describe('Ride', () => {
  it('stops', () => {});
});
it('starts on load', () => {});
`);
    expect(checkVerification(MAP, PLAN, topLevel)).toEqual(missing);
    const nestedButCitedTopLevel = edited('e2e/seed.spec.ts', /^test\((.*)$/m, "test.describe('seed', () => { test($1 });");
    expect(checkVerification(MAP, PLAN, nestedButCitedTopLevel)).toEqual([
      'line 6: no test "the same seed gives the same frames" in e2e/seed.spec.ts',
    ]);
  });

  it('needs every enclosing describe, in order', () => {
    const nested = `
describe('Ride', () => {
  describe('cruising', () => {
    it('starts on load', () => {});
  });
});
`;
    expect(checkVerification(citing('Ride › cruising › starts on load'), PLAN, ride(nested))).toEqual([]);
    expect(checkVerification(citing('cruising › Ride › starts on load'), PLAN, ride(nested))).toEqual([
      'line 5: no test "cruising › Ride › starts on load" in src/ride.test.ts',
    ]);
    expect(checkVerification(citing('cruising › starts on load'), PLAN, ride(nested))).toEqual([
      'line 5: no test "cruising › starts on load" in src/ride.test.ts',
    ]);
    const missingEnclosing = ride(`
describe('Ride', () => {
  it('starts on load', () => {});
});
describe('cruising', () => {});
`);
    expect(checkVerification(citing('Ride › cruising › starts on load'), PLAN, missingEnclosing)).toEqual([
      'line 5: no test "Ride › cruising › starts on load" in src/ride.test.ts',
    ]);
  });

  it('fails when a cited test is skipped, conditional or expected to fail, unless its row is pending', () => {
    const skipped = ['line 5: cited test "Ride › starts on load" in src/ride.test.ts is skipped, conditional or expected to fail'];
    expect(checkVerification(MAP, PLAN, edited('src/ride.test.ts', "it('", "it.skip('"))).toEqual(skipped);
    expect(checkVerification(MAP, PLAN, edited('src/ride.test.ts', "it('starts on load', () => {})", "it.todo('starts on load')"))).toEqual(skipped);
    expect(checkVerification(MAP, PLAN, edited('src/ride.test.ts', "describe('", "describe.skip('"))).toEqual(skipped);
    expect(checkVerification(MAP, PLAN, edited('e2e/seed.spec.ts', /^test\(/m, 'test.fixme('))).toEqual([
      'line 6: cited test "the same seed gives the same frames" in e2e/seed.spec.ts is skipped, conditional or expected to fail',
    ]);
    expect(checkVerification(MAP, PLAN, edited('src/ride.test.ts', "describe('Ride'", "describe.skipIf(process.env.CI)('Ride'"))).toEqual(skipped);
    expect(checkVerification(MAP, PLAN, edited('src/ride.test.ts', "it('", "it.runIf(fast)('"))).toEqual(skipped);
    expect(checkVerification(MAP, PLAN, edited('src/ride.test.ts', "describe('Ride'", "describe.each([1])('Ride'"))).toEqual([
      'line 5: no test "Ride › starts on load" in src/ride.test.ts',
    ]);
    const partial = MAP.replace('| covered | `test: src/ride', '| partial: Phase 2 | `test: src/ride');
    expect(checkVerification(partial, PLAN, edited('src/ride.test.ts', "it('", "it.skip('"))).toEqual(skipped);
    const pending = MAP.replace('| covered | `test: src/ride', '| pending: #7 | `test: src/ride');
    expect(checkVerification(pending, PLAN, edited('src/ride.test.ts', "it('", "it.skip('"))).toEqual([]);
    expect(checkVerification(MAP, PLAN, edited('src/ride.test.ts', "it('", "it.only('"))).toEqual([]);
  });

  it('fails when a cited test is expected to fail, or skips itself at run time, unless its row is pending', () => {
    const skipped = ['line 5: cited test "Ride › starts on load" in src/ride.test.ts is skipped, conditional or expected to fail'];
    const pending = MAP.replace('| covered | `test: src/ride', '| pending: #7 | `test: src/ride');
    for (const file of [
      edited('src/ride.test.ts', "it('", "it.fails('"),
      edited('src/ride.test.ts', "it('", "test.fail('"),
      edited('src/ride.test.ts', '() => {});\n}', "() => { test.skip(slow, 'why'); });\n}"),
      edited('src/ride.test.ts', '() => {});\n}', '() => { test.fail(); });\n}'),
      edited('src/ride.test.ts', "  it('", "  test.fixme(({ isMobile }) => isMobile);\n  it('"),
    ]) {
      expect(checkVerification(MAP, PLAN, file)).toEqual(skipped);
      expect(checkVerification(pending, PLAN, file)).toEqual([]);
    }
  });

  it('fails when an enclosing describe has an unknown modifier, whatever path is cited', () => {
    const shuffled = edited('src/ride.test.ts', "describe('Ride'", "describe.shuffle('Ride'");
    for (const path of ['Ride › starts on load', 'starts on load']) {
      expect(checkVerification(citing(path), PLAN, shuffled)).toEqual([`line 5: no test "${path}" in src/ride.test.ts`]);
    }
  });

  it('fails when a checklist item has no row, or a row is not a checklist item', () => {
    const dropped = MAP.replace(/^\| Stations come later\..*\n/m, '');
    expect(checkVerification(dropped, PLAN, reader(FILES))).toEqual([
      'no row for the section 10 item "Stations come later."',
    ]);
    const reworded = MAP.replace('| Stations come later.', '| Stations come much later.');
    expect(checkVerification(reworded, PLAN, reader(FILES))).toEqual([
      'line 7: "Stations come much later." is not a section 10 checklist item',
      'no row for the section 10 item "Stations come later."',
    ]);
    const duplicated = MAP.replace(/^(\| Stations come later\..*\n)/m, '$1$1');
    expect(checkVerification(duplicated, PLAN, reader(FILES))).toEqual([
      'line 8: duplicate row for "Stations come later."',
    ]);
  });

  it('fails when a non-pending row cites nothing of the kind its status needs', () => {
    const bare = MAP.replace(/\| covered \| test: e2e.*$/m, '| covered | manual: look at it |');
    expect(checkVerification(bare, PLAN, reader(FILES))).toEqual([
      'line 6: "covered" needs at least one test citation',
    ]);
    const partial = MAP.replace('| pending: Phase 2 | |', '| partial: Phase 2 | |');
    expect(checkVerification(partial, PLAN, reader(FILES))).toEqual([
      'line 7: "partial" needs evidence for the part covered now',
    ]);
    const manual = MAP.replace('| pending: Phase 2 | |', '| manual | |');
    expect(checkVerification(manual, PLAN, reader(FILES))).toEqual([
      'line 7: "manual" needs at least one manual step',
    ]);
  });

  it('skips the evidence requirement on pending rows but still checks what they cite', () => {
    const pendingIssue = MAP.replace('| pending: Phase 2 | |', '| pending: #7 | |');
    expect(checkVerification(pendingIssue, PLAN, reader(FILES))).toEqual([]);
    const brokenCite = MAP.replace('| pending: Phase 2 | |', '| pending: Phase 2 | test: src/gone.test.ts › x |');
    expect(checkVerification(brokenCite, PLAN, reader(FILES))).toEqual([
      'line 7: cited file src/gone.test.ts does not exist',
    ]);
  });

  it('reports malformed statuses and evidence in the map', () => {
    const bad = MAP.replace('| pending: Phase 2 | |', '| later | see above |');
    expect(checkVerification(bad, PLAN, reader(FILES))).toEqual([
      'line 7: unknown status "later"',
      'line 7: evidence "see above" is neither "test: …" nor "manual: …"',
    ]);
  });
});

describe('docs/VERIFICATION.md', () => {
  const plan = readRepoFile('docs/PLAN.md') ?? '';
  const map = readRepoFile('docs/VERIFICATION.md') ?? '';

  it('has one row per section 10 checklist item in docs/PLAN.md', () => {
    const items = checklistItems(plan);
    expect(items.length).toBeGreaterThan(0);
    expect(parseVerificationMap(map).rows.map((r) => r.item)).toEqual(items);
  });

  it('cites only files and test titles that exist', () => {
    expect(checkVerification(map, plan, readRepoFile)).toEqual([]);
  });
});
