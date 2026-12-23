import { describe, expect, it } from 'vitest';
import { formatReport, type MeasureReport } from './report';

const time = (p50: number, p90: number, samples = 150) => ({ p50, p90, samples });

const REPORT: MeasureReport = {
  gpu: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M9)',
  browser: 'Google Chrome 149 on macOS',
  commit: '0123456789ab',
  started: new Date('2026-12-23T10:20:30Z'),
  tookMs: 141_400,
  source: 'gpu',
  hasTimer: true,
  window: { width: 1440, height: 810, ratio: 2 },
  drawn: [{ preset: 'high', width: 2160, height: 1215, ratio: 1.5 }],
  short: false,
  resized: false,
  hidden: 0,
  failed: null,
  auto: { from: 'medium', to: 'high', moves: [{ to: 'high', atS: 12.2 }], seconds: 18.3 },
  views: [
    { preset: 'high', view: 'paddies', time: time(6.123, 7.456) },
    { preset: 'high', view: 'station', time: time(7, 9.9, 148) },
  ],
  passes: [
    { pass: 'gtao', view: 'paddies', cost: { median: 0.8, low: 0.7, high: 0.95, rounds: 8 } },
    { pass: 'bloom', view: 'paddies', cost: { median: 0.1, low: -0.05, high: 0.3, rounds: 8 } },
    { pass: 'shafts', view: 'paddies', cost: null },
  ],
  rides: [{ preset: 'high', gpu: time(8, 9, 470), pace: { fps: 59.94, frames: 480, late: 2, longest: 33.4 } }],
};

describe('formatReport', () => {
  it('heads the tables with all that is needed to judge them', () => {
    const text = formatReport(REPORT);
    const head = text.slice(0, text.indexOf('####'));
    for (const line of [
      "- Times: GPU timer (the GPU's own time for each frame)",
      '- GPU: ANGLE (Apple, ANGLE Metal Renderer: Apple M9)',
      '- Browser: Google Chrome 149 on macOS',
      '- Window: 1440×810 CSS px, device pixel ratio 2',
      '- Drawn size: High 2160×1215 px (ratio 1.5)',
      '- Build: 0123456789ab',
      '- Run: 2026-12-23 10:20 UTC, 141 s',
      '- Tab hidden: never',
      '- Auto picks: High (as on a first visit, it started at Medium and went to High after 12 s; watched for 18 s)',
      "- High's budget of 10 ms: within it at every view (worst p90 9.90 ms, station)",
    ]) {
      expect(head.split('\n')).toContain(line);
    }
    expect(head).not.toMatch(/\*\*/);
  });

  it('is Markdown: every table has a blank line before it and as many cells in every row', () => {
    const lines = formatReport(REPORT).split('\n');
    const starts = lines.flatMap((line, i) => (line.startsWith('|') && !lines[i - 1]?.startsWith('|') ? [i] : []));
    expect(starts).toHaveLength(3);
    for (const start of starts) {
      expect(lines[start - 1]).toBe('');
      expect(lines[start + 1]).toMatch(/^(\|-+:?)+\|$/);
      const cells = lines[start]!.split('|').length;
      for (let i = start; lines[i]?.startsWith('|'); i++) expect(lines[i]!.split('|'), lines[i]).toHaveLength(cells);
    }
    expect(lines).toContain('| High | paddies | 6.12 | 7.46 | 150 |');
    expect(lines).toContain('| High | 59.9 | 2 of 480 | 33.40 | 8.00 | 9.00 | 470 |');
  });

  it('says of each table whether the cap was on', () => {
    const sections = formatReport(REPORT).split('#### ').slice(1);
    expect(sections.map((s) => /60 fps cap (on|off)/.exec(s)?.[1])).toEqual(['off', 'off', 'on']);
  });

  it('gives a pass its spread, and says when its cost is not clear of the noise', () => {
    const lines = formatReport(REPORT).split('\n');
    expect(lines).toContain('| GTAO | paddies | 0.80 | 0.70 to 0.95 | 8 |');
    expect(lines).toContain('| Bloom | paddies | 0.10 (not clear of the noise) | -0.05 to 0.30 | 8 |');
    expect(lines).toContain('| Sun shafts | paddies | not drawn here | – | 0 |');
  });

  it('never passes a CPU estimate off as a GPU time', () => {
    for (const hasTimer of [false, true]) {
      const text = formatReport({ ...REPORT, source: 'cpu', hasTimer });
      expect(text.split('\n')[2]).toMatch(/^\*\*No GPU timer, CPU estimate only\.\*\*/);
      expect(text).toContain('- Times: no GPU timer, CPU estimate only');
      expect(text).toContain('#### Standing at each view: CPU estimate per frame (ms)');
      expect(text).toContain("#### What High's passes cost: CPU estimate (ms)");
      expect(text).not.toMatch(/GPU time |GPU p50|budget/);
    }
  });

  it('says where High is over its budget, or where that is not known', () => {
    const views = (p90: number, samples = 100) => [REPORT.views[0]!, { preset: 'high' as const, view: 'coast' as const, time: time(9, p90, samples) }];
    expect(formatReport({ ...REPORT, views: views(10.4) })).toContain("- High's budget of 10 ms: over it at coast (worst p90 10.40 ms, coast)");
    expect(formatReport({ ...REPORT, views: views(Number.NaN, 0) })).toContain("- High's budget of 10 ms: can't tell, nothing was timed at coast");
  });

  it('puts what spoils a run at the top', () => {
    const text = formatReport({ ...REPORT, short: true, resized: true, hidden: 2, failed: 'context | lost\nagain' });
    const head = text.slice(0, text.indexOf('- Times:'));
    expect(head).toContain('**This run is unfinished.** It stopped with: context lost again');
    expect(head).toContain('**A shortened run');
    expect(head).toContain('**The window changed size during the run**');
    expect(text).toContain('- Tab hidden: 2 times; each time the step under way was measured again from its start');
    expect(text).not.toContain('budget');
  });

  it('is only a header when nothing was measured', () => {
    expect(formatReport({ ...REPORT, auto: null, drawn: [], views: [], passes: [], rides: [] })).not.toContain('####');
  });
});
