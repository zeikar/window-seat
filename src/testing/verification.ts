// The verification-map guard (docs/PLAN.md section 10): parses docs/VERIFICATION.md and checks
// that every cited file exists and every cited test title is still in it, and that the map has
// one row per section 10 checklist item. Pure: file access comes in through a callback, so the
// tests can run it against fixtures. The map's format is documented at the top of
// docs/VERIFICATION.md; keep the two in step.

import { stripComments } from './source';

/** Separates the file and the title segments of a test citation. */
export const SEGMENT_SEPARATOR = ' › ';
/** Separates evidence entries within one table cell. */
export const ENTRY_SEPARATOR = '<br>';

export type Evidence =
  | { kind: 'test'; file: string; describes: string[]; title: string }
  | { kind: 'manual'; step: string };

export type Status =
  | { kind: 'covered' }
  | { kind: 'manual' }
  | { kind: 'partial'; phase: number }
  | { kind: 'pending'; phase: number }
  | { kind: 'pending'; issue: number };

export interface Row {
  /** 1-based line number in the map, for messages. */
  line: number;
  item: string;
  status: Status | null;
  evidence: Evidence[];
}

export interface ParsedMap {
  rows: Row[];
  /** Malformed rows, statuses and evidence entries. */
  problems: string[];
}

const HEADER = ['Item', 'Status', 'Evidence'];

/** Collapses runs of whitespace, so line wrapping and spacing don't matter when comparing items. */
function normalise(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** The cells of a Markdown table row; `\|` is a literal pipe. */
function cells(line: string): string[] {
  const inner = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  return inner.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, '|').trim());
}

export function parseStatus(text: string): Status | null {
  if (text === 'covered') return { kind: 'covered' };
  if (text === 'manual') return { kind: 'manual' };
  const phased = /^(partial|pending): Phase (\d+)$/.exec(text);
  if (phased) {
    const phase = Number(phased[2]);
    return phased[1] === 'partial' ? { kind: 'partial', phase } : { kind: 'pending', phase };
  }
  const issue = /^pending: #(\d+)$/.exec(text);
  if (issue) return { kind: 'pending', issue: Number(issue[1]) };
  return null;
}

/** One evidence entry, or an error message. */
export function parseEvidence(entry: string): Evidence | string {
  let text = entry.trim();
  if (text.length >= 2 && text.startsWith('`') && text.endsWith('`')) text = text.slice(1, -1).trim();
  const manual = /^manual:\s*(.*)$/.exec(text);
  if (manual) {
    const step = (manual[1] ?? '').trim();
    return step ? { kind: 'manual', step } : `empty manual step in "${entry}"`;
  }
  const cited = /^test:\s*(.*)$/.exec(text);
  if (!cited) return `evidence "${entry}" is neither "test: …" nor "manual: …"`;
  const [file = '', ...segments] = (cited[1] ?? '').split(SEGMENT_SEPARATOR).map((s) => s.trim());
  if (!file) return `no file in "${entry}"`;
  if (file.startsWith('/') || file.split('/').includes('..') || file.includes('\\')) {
    return `"${file}" must be a repository-relative path with forward slashes`;
  }
  const title = segments.pop();
  if (!title || segments.some((s) => !s)) return `no test title after "${file}" in "${entry}"`;
  return { kind: 'test', file, describes: segments, title };
}

/** Parses the Item | Status | Evidence table in a verification map. */
export function parseVerificationMap(markdown: string): ParsedMap {
  const lines = markdown.split('\n');
  const problems: string[] = [];
  const rows: Row[] = [];
  const headerAt = lines.findIndex((line) => {
    const row = line.trim().startsWith('|') ? cells(line) : [];
    return row.length === HEADER.length && row.every((cell, i) => cell === HEADER[i]);
  });
  if (headerAt === -1) {
    return { rows, problems: [`no table with the header | ${HEADER.join(' | ')} |`] };
  }
  for (let i = headerAt + 2; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (!line.trim().startsWith('|')) break;
    const at = `line ${i + 1}`;
    const row = cells(line);
    if (row.length !== HEADER.length) {
      problems.push(`${at}: expected ${HEADER.length} cells, found ${row.length}`);
      continue;
    }
    const [item = '', statusText = '', evidenceText = ''] = row;
    const status = parseStatus(statusText);
    if (!status) problems.push(`${at}: unknown status "${statusText}"`);
    const evidence: Evidence[] = [];
    for (const entry of evidenceText.split(ENTRY_SEPARATOR)) {
      if (!entry.trim()) continue;
      const parsed = parseEvidence(entry);
      if (typeof parsed === 'string') problems.push(`${at}: ${parsed}`);
      else evidence.push(parsed);
    }
    rows.push({ line: i + 1, item: normalise(item), status, evidence });
  }
  return { rows, problems };
}

/**
 * The checklist items of section 10 ("Verification checklist") of docs/PLAN.md, ticked or not.
 * An item wrapped onto indented lines is joined back into one.
 */
export function checklistItems(plan: string): string[] {
  const lines = plan.split('\n');
  const start = lines.findIndex((line) => /^## 10\.\s/.test(line));
  if (start === -1) return [];
  const items: string[] = [];
  let inItem = false;
  for (const line of lines.slice(start + 1)) {
    if (/^## /.test(line)) break;
    const item = /^- \[[ xX]\] (.*)$/.exec(line);
    if (item) {
      items.push(item[1] ?? '');
      inItem = true;
    } else if (inItem && /^\s+\S/.test(line)) {
      items[items.length - 1] += ' ' + line;
    } else {
      inItem = false;
    }
  }
  return items.map(normalise);
}

const TEST_MODIFIERS = new Set(['only', 'skip', 'todo', 'fails', 'fail', 'fixme', 'slow', 'concurrent', 'sequential']);
const DESCRIBE_MODIFIERS = new Set(['only', 'skip', 'todo', 'fixme', 'concurrent', 'sequential', 'serial', 'parallel']);

/** The string literal starting at `source[start]`, unescaped, or null (template literals with `${` too). */
function stringLiteralAt(source: string, start: number): string | null {
  const quote = source[start];
  if (quote !== "'" && quote !== '"' && quote !== '`') return null;
  let raw = '';
  for (let i = start + 1; i < source.length; i++) {
    const c = source[i];
    if (c === '\\') {
      raw += c + (source[i + 1] ?? '');
      i++;
    } else if (c === quote) {
      if (quote === '`' && raw.includes('${')) return null;
      return raw.replace(/\\(.)/g, '$1');
    } else if (c === '\n' && quote !== '`') {
      return null;
    } else {
      raw += c;
    }
  }
  return null;
}

export interface TestTitles {
  describes: Set<string>;
  tests: Set<string>;
}

/**
 * The literal titles of the describe blocks and tests in a Vitest or Playwright source: the
 * first argument of `describe(…)` / `test.describe(…)` and of `it(…)` / `test(…)` (modifiers
 * such as `.only` and `.skip` allowed), when it is a plain string literal. Titles in comments,
 * `.each` titles (they are format strings) and interpolated template literals are not titles.
 */
export function testTitles(source: string): TestTitles {
  const code = stripComments(source);
  const describes = new Set<string>();
  const tests = new Set<string>();
  const call = /(?<![\w$.])(describe|it|test)((?:\s*\.\s*[A-Za-z]+)*)\s*\(\s*/g;
  for (const match of code.matchAll(call)) {
    const name = match[1] ?? '';
    const modifiers = (match[2] ?? '').split('.').map((m) => m.trim()).filter(Boolean);
    let target: Set<string> | null = null;
    if (name === 'describe' && modifiers.every((m) => DESCRIBE_MODIFIERS.has(m))) {
      target = describes;
    } else if (
      name === 'test' &&
      modifiers[0] === 'describe' &&
      modifiers.slice(1).every((m) => DESCRIBE_MODIFIERS.has(m))
    ) {
      target = describes;
    } else if (name !== 'describe' && modifiers.every((m) => TEST_MODIFIERS.has(m))) {
      target = tests;
    }
    const title = target && stringLiteralAt(code, (match.index ?? 0) + match[0].length);
    if (target && title !== null) target.add(title);
  }
  return { describes, tests };
}

/** Reads a repository-relative file; undefined when it does not exist. */
export type ReadFile = (path: string) => string | undefined;

/**
 * Every problem with a verification map, given the plan and a way to read the repository:
 * malformed rows, rows that don't match the section 10 checklist one to one, rows that cite
 * nothing although they are not pending, and cited files or titles that are missing. Empty
 * when the map is sound. Citations on pending rows are checked too; a pending row just
 * needs none.
 */
export function checkVerification(map: string, plan: string, readFile: ReadFile): string[] {
  const { rows, problems } = parseVerificationMap(map);
  const items = checklistItems(plan);
  if (items.length === 0) problems.push('no checklist items found in section 10 of the plan');

  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.item)) problems.push(`line ${row.line}: duplicate row for "${row.item}"`);
    seen.add(row.item);
    if (!items.includes(row.item)) {
      problems.push(`line ${row.line}: "${row.item}" is not a section 10 checklist item`);
    }
  }
  for (const item of items) {
    if (!seen.has(item)) problems.push(`no row for the section 10 item "${item}"`);
  }

  const sources = new Map<string, TestTitles | null>();
  const titlesOf = (file: string): TestTitles | null => {
    if (!sources.has(file)) {
      const text = readFile(file);
      sources.set(file, text === undefined ? null : testTitles(text));
    }
    return sources.get(file) ?? null;
  };

  for (const row of rows) {
    const at = `line ${row.line}`;
    const tests = row.evidence.filter((e) => e.kind === 'test');
    const manuals = row.evidence.filter((e) => e.kind === 'manual');
    if (row.status?.kind === 'covered' && tests.length === 0) {
      problems.push(`${at}: "covered" needs at least one test citation`);
    }
    if (row.status?.kind === 'manual' && manuals.length === 0) {
      problems.push(`${at}: "manual" needs at least one manual step`);
    }
    if (row.status?.kind === 'partial' && row.evidence.length === 0) {
      problems.push(`${at}: "partial" needs evidence for the part covered now`);
    }
    for (const cite of tests) {
      const titles = titlesOf(cite.file);
      if (!titles) {
        problems.push(`${at}: cited file ${cite.file} does not exist`);
        continue;
      }
      for (const describe of cite.describes) {
        if (!titles.describes.has(describe)) {
          problems.push(`${at}: no describe block titled "${describe}" in ${cite.file}`);
        }
      }
      if (!titles.tests.has(cite.title)) {
        problems.push(`${at}: no test titled "${cite.title}" in ${cite.file}`);
      }
    }
  }
  return problems;
}
