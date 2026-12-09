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
// missing. The parser and checker live in src/testing/verification.ts; the fixtures below show
// they catch a renamed file, a changed title and a dropped item.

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
  it('finds literal describe and test titles in Vitest and Playwright files', () => {
    const titles = testTitles(`
describe('outer', () => {
  describe.skip("inner \\"quoted\\"", () => {
    it('a', () => {});
    it.only("it's b", () => {});
    test.skip(\`c\`, () => {});
  });
});
test.describe('pw group', () => {
  test.use({ deviceScaleFactor: 3 });
  test(
    'pw test on its own line',
    async () => {},
  );
});
`);
    expect([...titles.describes].sort()).toEqual(['inner "quoted"', 'outer', 'pw group']);
    expect([...titles.tests].sort()).toEqual(['a', 'c', "it's b", 'pw test on its own line']);
  });

  it('ignores titles in comments, .each titles, interpolated templates and method calls named test', () => {
    const titles = testTitles(`
// it('commented out', () => {});
/* describe('block comment', () => {}); */
it.each([1, 2])('each %i', () => {});
it(\`interpolated \${name}\`, () => {});
const ok = /x/.test('not a title');
`);
    expect(titles.describes.size).toBe(0);
    expect(titles.tests.size).toBe(0);
  });
});

describe('verification guard', () => {
  it('passes a sound map', () => {
    expect(checkVerification(MAP, PLAN, reader(FILES))).toEqual([]);
  });

  it('fails when a cited file is renamed', () => {
    const { 'src/ride.test.ts': ride = '', ...rest } = FILES;
    const renamed = reader({ ...rest, 'src/sim/ride.test.ts': ride });
    expect(checkVerification(MAP, PLAN, renamed)).toEqual([
      'line 5: cited file src/ride.test.ts does not exist',
    ]);
  });

  it('fails when a cited test title is changed', () => {
    const changed = edited('src/ride.test.ts', 'starts on load', 'starts');
    expect(checkVerification(MAP, PLAN, changed)).toEqual([
      'line 5: no test titled "starts on load" in src/ride.test.ts',
    ]);
  });

  it('fails when an enclosing describe title is changed', () => {
    const changed = edited('src/ride.test.ts', "'Ride'", "'The ride'");
    expect(checkVerification(MAP, PLAN, changed)).toEqual([
      'line 5: no describe block titled "Ride" in src/ride.test.ts',
    ]);
  });

  it('fails when a test is commented out', () => {
    const commented = edited('e2e/seed.spec.ts', /^test\(/m, '// test(');
    expect(checkVerification(MAP, PLAN, commented)).toEqual([
      'line 6: no test titled "the same seed gives the same frames" in e2e/seed.spec.ts',
    ]);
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
