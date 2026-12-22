// The verification-map guard (docs/PLAN.md section 10): parses docs/VERIFICATION.md and checks
// that every cited file exists and every cited test is still in it, at the cited describe path,
// not skipped and not expected to fail, and that the map has one row per section 10 checklist
// item. Pure: file access comes in through a callback, so the tests can run it against fixtures.
// The map's format is documented at the top of docs/VERIFICATION.md; keep the two in step.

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
/**
 * Modifiers that keep a test, or every test in a describe block, from being evidence: it does
 * not run, or (`.fails` / `.fail`) it passes only when what its title says does not hold.
 */
const SKIP_MODIFIERS = new Set(['skip', 'todo', 'fixme', 'fails', 'fail']);
/** Playwright's modifiers that also annotate from inside: `test.skip(condition, 'why')`, `test.fail()`. */
const ANNOTATION_MODIFIERS = new Set(['skip', 'fixme', 'fail']);
/** Modifiers whose call returns the function that takes the title: `describe.each(table)('title', …)`. */
const CURRIED_MODIFIERS = new Set(['each', 'for', 'skipIf', 'runIf']);
/** Curried modifiers that run a test, or a describe block, once per table row; the title is a format string. */
const TABLE_MODIFIERS = new Set(['each', 'for']);
/** Curried modifiers that run a test, or a describe block, only when a condition holds. */
const CONDITIONAL_MODIFIERS = new Set(['skipIf', 'runIf']);

/** Keywords after which a `/` starts a regex literal rather than dividing. */
const REGEX_KEYWORDS = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await',
]);

const CODE = 0;
const COMMENT = 1;
const LITERAL = 2;

const isSpace = (c: string | undefined): boolean => c !== undefined && /\s/.test(c);
const isWordChar = (c: string | undefined): boolean => c !== undefined && /[\w$]/.test(c);

/**
 * Classifies each character of `source` as CODE, COMMENT or LITERAL (a string, template or
 * regex literal, delimiters included). The code inside a template's `${…}` counts as LITERAL,
 * so calls there are never taken for tests. A `/` starts a regex literal where an operand is
 * expected (after an operator, an opening bracket, a keyword such as `return`, or at the start).
 */
function classify(source: string): Uint8Array {
  const n = source.length;
  const kind = new Uint8Array(n);
  /** The brace depth at which each open `${` of an enclosing template started. */
  const templates: number[] = [];
  let braces = 0;
  /** The index of the last significant code character, 'literal' after a literal, null at the start. */
  let last: number | 'literal' | null = null;
  let i = 0;

  const mark = (from: number, to: number, k: number): void => {
    kind.fill(templates.length > 0 ? LITERAL : k, from, to);
  };
  /** Reads a template chunk from the backtick or `}` at `from` to the closing backtick or next `${`. */
  const templateChunk = (from: number): void => {
    let j = from + 1;
    while (j < n && source[j] !== '`' && !(source[j] === '$' && source[j + 1] === '{')) {
      j += source[j] === '\\' ? 2 : 1;
    }
    kind.fill(LITERAL, from, j + (source[j] === '$' ? 2 : 1));
    if (source[j] === '$') {
      templates.push(braces);
      i = j + 2;
      last = null;
    } else {
      i = j + 1;
      last = 'literal';
    }
  };
  const regexAllowed = (): boolean => {
    if (last === null) return true;
    if (last === 'literal') return false;
    const c = source[last];
    if (isWordChar(c)) {
      let start = last;
      while (start > 0 && isWordChar(source[start - 1])) start--;
      return REGEX_KEYWORDS.has(source.slice(start, last + 1));
    }
    if ((c === '+' || c === '-') && source[last - 1] === c) {
      // `++` / `--`: postfix after an operand (`x++ / 2` divides), prefix otherwise.
      let before = last - 2;
      while (before >= 0 && isSpace(source[before])) before--;
      const b = source[before];
      if (before >= 0 && (b === ')' || b === ']' || isWordChar(b))) {
        if (!isWordChar(b)) return false;
        let start = before;
        while (start > 0 && isWordChar(source[start - 1])) start--;
        return REGEX_KEYWORDS.has(source.slice(start, before + 1));
      }
      return true;
    }
    return c !== ')' && c !== ']' && c !== '}';
  };
  /** The index just past the regex literal starting at `from`, or -1 when there is none. */
  const regexEnd = (from: number): number => {
    let inClass = false;
    for (let j = from + 1; j < n; j++) {
      const c = source[j];
      if (c === '\n') return -1;
      if (c === '\\') j++;
      else if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) {
        j++;
        while (j < n && /[a-z]/i.test(source[j] ?? '')) j++;
        return j;
      }
    }
    return -1;
  };

  while (i < n) {
    const c = source[i];
    const next = source[i + 1];
    if (c === '`') {
      templateChunk(i);
    } else if (c === '}' && templates.length > 0 && templates[templates.length - 1] === braces) {
      templates.pop();
      templateChunk(i);
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < n && source[j] !== c && source[j] !== '\n') j += source[j] === '\\' ? 2 : 1;
      mark(i, j + 1, LITERAL);
      i = j + 1;
      last = 'literal';
    } else if (c === '/' && next === '/') {
      const end = source.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      mark(i, stop, COMMENT);
      i = stop;
    } else if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      mark(i, stop, COMMENT);
      i = stop;
    } else if (c === '/' && regexAllowed() && regexEnd(i) !== -1) {
      const stop = regexEnd(i);
      mark(i, stop, LITERAL);
      i = stop;
      last = 'literal';
    } else {
      if (c === '{') braces++;
      else if (c === '}') braces--;
      mark(i, i + 1, CODE);
      if (!isSpace(c)) last = i;
      i++;
    }
  }
  return kind;
}

/** The largest Unicode code point (written in decimal: the palette guard reads hex as colours). */
const MAX_CODE_POINT = 1_114_111;

const SIMPLE_ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v' };

/** The escape sequence at `source[at]` (a backslash): its value and the index just past it. */
function escapeAt(source: string, at: number): { value: string; end: number } {
  const c = source[at + 1] ?? '';
  const simple = SIMPLE_ESCAPES[c];
  if (simple !== undefined) return { value: simple, end: at + 2 };
  if (c === '0' && !/\d/.test(source[at + 2] ?? '')) return { value: '\0', end: at + 2 };
  if (c === '\r') return { value: '', end: source[at + 2] === '\n' ? at + 3 : at + 2 };
  if (c === '\n' || c === '\u2028' || c === '\u2029') return { value: '', end: at + 2 };
  const hex = c === 'x' ? /^[\da-f]{2}/i.exec(source.slice(at + 2, at + 4)) : null;
  if (hex) return { value: String.fromCodePoint(parseInt(hex[0], 16)), end: at + 4 };
  if (c === 'u') {
    const unicode = /^(?:\{([\da-f]{1,6})\}|([\da-f]{4}))/i.exec(source.slice(at + 2, at + 10));
    const code = unicode ? parseInt(unicode[1] ?? unicode[2] ?? '', 16) : NaN;
    if (unicode && code <= MAX_CODE_POINT) return { value: String.fromCodePoint(code), end: at + 2 + unicode[0].length };
  }
  return { value: c, end: at + 2 };
}

/**
 * The string literal starting at `source[start]` with its escapes decoded, and the index just
 * past it; null when there is none there, or it is a template literal with a `${…}`.
 */
function stringLiteralAt(source: string, start: number): { value: string; end: number } | null {
  const quote = source[start];
  if (quote !== "'" && quote !== '"' && quote !== '`') return null;
  let value = '';
  for (let i = start + 1; i < source.length; ) {
    const c = source[i];
    if (c === '\\') {
      const escape = escapeAt(source, i);
      value += escape.value;
      i = escape.end;
    } else if (c === quote) {
      return { value, end: i + 1 };
    } else if ((c === '\n' && quote !== '`') || (quote === '`' && c === '$' && source[i + 1] === '{')) {
      return null;
    } else {
      value += c;
      i++;
    }
  }
  return null;
}

/** The key of a test in a TestIndex: its enclosing describe titles, outermost first, then its title. */
export function testKey(describes: readonly string[], title: string): string {
  return [...describes, title].join(SEGMENT_SEPARATOR);
}

export interface TestIndex {
  /** The keys (see testKey) of the tests that run and are expected to pass. */
  tests: Set<string>;
  /**
   * The keys of the tests that are no evidence: `.skip`, `.todo`, `.fixme`, `.fails` and `.fail`
   * tests, the conditional `.skipIf(…)` and `.runIf(…)` tests, those annotated from inside with
   * `test.skip(…)`, `test.fixme(…)` or `test.fail(…)`, and every test in such a describe block.
   */
  skipped: Set<string>;
}

/**
 * The tests in a Vitest or Playwright source, each keyed by its full path: the titles of the
 * `describe(…)` / `test.describe(…)` calls that enclose its `it(…)` / `test(…)` call, outermost
 * first, then its own title (see testKey). Modifiers such as `.only` and `.skip` are allowed;
 * skipped, conditional (`.skipIf(…)`, `.runIf(…)`) and expected-to-fail tests are kept apart. A
 * `test.skip(…)`, `test.fixme(…)` or `test.fail(…)` that declares no test annotates the innermost
 * test or describe around it, or the whole file, whatever its condition. A title counts only
 * when it is a plain string literal that is the whole first argument (of the second call, for
 * the curried `.skipIf(…)('title', …)`). Calls in comments and in string, template and regex
 * literals, `.each` / `.for` titles (they are format strings), interpolated template literals,
 * and tests inside a describe block without a literal title (`describe.each(…)('%s', …)`
 * included) or with an unknown modifier are left out: none of them can be cited.
 */
export function testTitles(source: string): TestIndex {
  const kind = classify(source);
  const n = source.length;
  /** The first index at or after `from` that is neither whitespace nor a comment. */
  const skipGap = (from: number): number => {
    let j = from;
    while (j < n && (kind[j] === COMMENT || (kind[j] === CODE && isSpace(source[j])))) j++;
    return j;
  };
  /** The literal title that is the whole first argument after `from`, or null. */
  const titleAt = (from: number): string | null => {
    const start = skipGap(from);
    if (kind[start] !== LITERAL) return null;
    const literal = stringLiteralAt(source, start);
    if (!literal) return null;
    const after = source[skipGap(literal.end)];
    return after === ',' || after === ')' ? literal.value : null;
  };
  /** The index of the `)` closing the `(` at `open`, or the end of the source. */
  const closingParen = (open: number): number => {
    let depth = 0;
    for (let j = open; j < n; j++) {
      if (kind[j] !== CODE) continue;
      if (source[j] === '(') depth++;
      else if (source[j] === ')' && --depth === 0) return j;
    }
    return n;
  };

  /** The index just past the literal starting at `from` (a template table, for `.each`). */
  const literalEnd = (from: number): number => {
    let j = from;
    while (j < n && kind[j] === LITERAL) j++;
    return j;
  };
  /**
   * Whether the `.skip(…)`, `.fixme(…)` or `.fail(…)` call at `open` declares a test: its first
   * argument is a whole string or template literal, or its second is a function or an options
   * object. Otherwise it is an annotation: `test.skip()`, `test.skip(condition, 'why')`.
   */
  const declaresTest = (open: number, close: number): boolean => {
    const first = skipGap(open + 1);
    if (kind[first] === LITERAL && /[,)]/.test(source[skipGap(literalEnd(first))] ?? '')) return true;
    let depth = 0;
    let comma = first;
    for (; comma < close; comma++) {
      if (kind[comma] !== CODE) continue;
      const c = source[comma] ?? '';
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) depth--;
      else if (c === ',' && depth === 0) break;
    }
    const second = skipGap(comma + 1);
    if (second >= close || kind[second] !== CODE) return false;
    if (source[second] === '(') return /^(?:=>|:)/.test(source.slice(skipGap(closingParen(second) + 1)));
    return /^(?:\{|(?:async|function)\b|[\w$]+\s*=>)/.test(source.slice(second, close));
  };
  const identifier = /[A-Za-z]+/y;

  interface Call {
    at: number;
    close: number;
    title: string | null;
    skipped: boolean;
  }
  const describes: Call[] = [];
  const calls: Call[] = [];
  /** Where the annotations (see declaresTest) are. */
  const annotations: number[] = [];
  const head = /(?<![\w$.])(describe|it|test)(?![\w$])/g;
  for (const match of source.matchAll(head)) {
    const at = match.index ?? 0;
    if (kind[at] !== CODE) continue;
    const name = match[1] ?? '';
    // Walk the chain of modifiers and calls: `describe.skipIf(c)('title', …)` and
    // `it.each(table)('title', …)` take one more call for each curried modifier, and the last
    // call holds the title and the body.
    const modifiers: string[] = [];
    let curried = 0;
    let made = 0;
    let open = -1;
    let close = -1;
    let j = at + name.length;
    for (;;) {
      const k = skipGap(j);
      if (source[k] === '.' && kind[k] === CODE) {
        const start = skipGap(k + 1);
        identifier.lastIndex = start;
        const id = kind[start] === CODE ? identifier.exec(source) : null;
        if (!id) break;
        modifiers.push(id[0]);
        if (CURRIED_MODIFIERS.has(id[0])) curried++;
        j = start + id[0].length;
      } else if (source[k] === '(' && kind[k] === CODE) {
        made++;
        if (made === curried + 1) {
          open = k;
          close = closingParen(k);
          break;
        }
        j = closingParen(k) + 1;
      } else if (source[k] === '`' && kind[k] === LITERAL && made < curried) {
        made++; // a tagged-template table: describe.each`…`('title', …)
        j = literalEnd(k);
      } else {
        break;
      }
    }
    if (open === -1) continue;
    const isDescribe = name === 'describe' || (name === 'test' && modifiers[0] === 'describe');
    const own = name === 'test' && isDescribe ? modifiers.slice(1) : modifiers;
    const allowed = isDescribe ? DESCRIBE_MODIFIERS : TEST_MODIFIERS;
    if (!own.every((m) => allowed.has(m) || CURRIED_MODIFIERS.has(m))) {
      if (!isDescribe) continue;
      // An unknown modifier, perhaps a curried one: the block still encloses its tests, so none
      // of them may be indexed as if it were not there.
      while (source[skipGap(close + 1)] === '(') close = closingParen(skipGap(close + 1));
      describes.push({ at, close, title: null, skipped: false });
      continue;
    }
    if (!isDescribe && own.length === 1 && ANNOTATION_MODIFIERS.has(own[0] ?? '') && !declaresTest(open, close)) {
      annotations.push(at);
      continue;
    }
    const skipped = own.some((m) => SKIP_MODIFIERS.has(m) || CONDITIONAL_MODIFIERS.has(m));
    const title = own.some((m) => TABLE_MODIFIERS.has(m)) ? null : titleAt(open + 1);
    (isDescribe ? describes : calls).push({ at, close, title, skipped });
  }

  let fileSkipped = false;
  for (const at of annotations) {
    const enclosing = [...describes, ...calls].filter((c) => c.at < at && at < c.close);
    if (enclosing.length === 0) fileSkipped = true;
    else enclosing.reduce((a, b) => (b.at > a.at ? b : a)).skipped = true;
  }

  const index: TestIndex = { tests: new Set(), skipped: new Set() };
  for (const test of calls) {
    if (test.title === null) continue;
    const enclosing = describes.filter((d) => d.at < test.at && test.at < d.close).sort((a, b) => a.at - b.at);
    const path: string[] = [];
    for (const d of enclosing) if (d.title !== null) path.push(d.title);
    if (path.length < enclosing.length) continue;
    const skipped = fileSkipped || test.skipped || enclosing.some((d) => d.skipped);
    (skipped ? index.skipped : index.tests).add(testKey(path, test.title));
  }
  return index;
}

/** Reads a repository-relative file; undefined when it does not exist. */
export type ReadFile = (path: string) => string | undefined;

/**
 * Every problem with a verification map, given the plan and a way to read the repository:
 * malformed rows, rows that don't match the section 10 checklist one to one, rows that cite
 * nothing although they are not pending, cited files or tests that are missing (a test must
 * sit inside exactly the cited describe blocks, in that order), and cited tests that are
 * skipped, conditional or expected to fail. Empty when the map is sound. Citations on pending
 * rows are checked too, except that they may cite such a test; a pending row just needs none.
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

  const sources = new Map<string, TestIndex | null>();
  const indexOf = (file: string): TestIndex | null => {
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
      const index = indexOf(cite.file);
      if (!index) {
        problems.push(`${at}: cited file ${cite.file} does not exist`);
        continue;
      }
      const key = testKey(cite.describes, cite.title);
      if (index.tests.has(key)) continue;
      if (!index.skipped.has(key)) {
        problems.push(`${at}: no test "${key}" in ${cite.file}`);
      } else if (row.status?.kind !== 'pending') {
        problems.push(`${at}: cited test "${key}" in ${cite.file} is skipped, conditional or expected to fail`);
      }
    }
  }
  return problems;
}
