import { describe, expect, it } from 'vitest';
import { REFERENCE_VIEWS, type ReferenceViewName } from '../referenceViews';
import { formatReport, type AutoResult, type MeasureReport } from './report';

const time = (p50: number, p90: number, samples = 150) => ({ p50, p90, samples });

const NO_ROOM = { ms: 0, bestMs: 0, overMs: 0, late: false };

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
  display: { hz: 143.8, held: 2 },
  short: false,
  resized: false,
  hidden: 0,
  failed: null,
  auto: { from: 'medium', to: 'high', moves: [{ to: 'high', atS: 12.2, read: { source: 'gpu', measured: 9.432, budget: 10, late: 0 } }], last: { source: 'gpu', measured: 14.5, budget: 10, late: 0.01 }, room: NO_ROOM, seconds: 18.3 },
  views: [
    { preset: 'high', view: 'paddies', time: time(6.123, 7.456), wall: time(7.5, 8.25) },
    { preset: 'high', view: 'station', time: time(7, 9.9, 148), wall: time(8.1, 11) },
  ],
  passes: [
    { preset: 'high', pass: 'gtao', view: 'paddies', cost: { median: 0.8, low: 0.7, high: 0.95, rounds: 8 }, wall: { median: 0.9, low: 0.6, high: 1.2, rounds: 8 } },
    { preset: 'high', pass: 'bloom', view: 'paddies', cost: { median: 0.1, low: -0.05, high: 0.3, rounds: 8 }, wall: { median: 0.2, low: 0.1, high: 0.4, rounds: 8 } },
    { preset: 'ultra', pass: 'shafts', view: 'paddies', cost: null, wall: null },
  ],
  bloom: [
    { levels: 5, time: time(6.1, 7.4), wall: time(7.5, 8.2) },
    { levels: 2, time: time(5.9, 7.1), wall: time(7.3, 8) },
  ],
  rides: [{ preset: 'high', gpu: time(8, 9, 470), pace: { fps: 59.94, frames: 480, late: 2, longest: 33.4, changes: 4 } }],
};

describe('formatReport', () => {
  it('heads the tables with all that is needed to judge them', () => {
    const text = formatReport(REPORT);
    const head = text.slice(0, text.indexOf('####'));
    for (const line of [
      "- Times: GPU timer, and the clock from a frame's start until the GPU was done with it",
      '- GPU: ANGLE (Apple, ANGLE Metal Renderer: Apple M9)',
      '- Browser: Google Chrome 149 on macOS',
      '- Window: 1440×810 CSS px, device pixel ratio 2',
      '- Drawn size: High 2160×1215 px (ratio 1.5)',
      '- Display: about 144 Hz, each picture held for 2 refreshes',
      '- Build: 0123456789ab',
      '- Run: 2026-12-23 10:20 UTC, 141 s',
      '- Tab hidden: never',
      '- Auto picks: High (as on a first visit, it started at Medium and went to High after 12 s; watched for 18 s)',
      "  - Went to High on: GPU timer p90 9.43 ms, under the 10.00 ms for a step up to High; at least 0.0% of the display's slots without a frame (late: over 5%, or a late frame every second or two)",
      "  - Last read on High: GPU timer p90 14.50 ms, steps down over 10.00 ms if frames come late too; at least 1.0% of the display's slots without a frame (late: over 5%, or a late frame every second or two)",
      "- High's target, 60 fps with no late frame: can't tell on a display of about 144 Hz (2 of 480 late, 59.9 fps)",
    ]) {
      expect(head.split('\n')).toContain(line);
    }
    expect(head).not.toMatch(/\*\*/);
  });

  it('says what auto read at each move, on the timer or on frame intervals', () => {
    const lines = (auto: NonNullable<MeasureReport['auto']>) =>
      formatReport({ ...REPORT, auto })
        .split('\n')
        .filter((line) => line.startsWith('  - '));
    const last = { source: 'gpu', measured: 0, budget: Number.POSITIVE_INFINITY, late: Number.NaN } as const;
    expect(
      lines({ from: 'medium', to: 'low', moves: [{ to: 'low', atS: 4.1, read: { source: 'gpu', measured: 21.3, budget: 10, late: 0.172 } }], last: { ...last, measured: 6.5 }, room: NO_ROOM, seconds: 9 }),
    ).toEqual([
      "  - Went to Low on: GPU timer p90 21.30 ms, steps down over 10.00 ms if frames come late too; at least 17.2% of the display's slots without a frame (late: over 5%)",
      '  - Last read on Low: GPU timer p90 6.50 ms, no limit; how late the frames came is unknown',
    ]);
    // On intervals the average is the lateness; and nothing was read after the move.
    expect(
      lines({ from: 'medium', to: 'low', moves: [{ to: 'low', atS: 4.1, read: { source: 'raf', measured: 33.3, budget: 20.83, late: Number.NaN } }], last, room: NO_ROOM, seconds: 5 }),
    ).toEqual(['  - Went to Low on: frames 33.30 ms apart on average, limit 20.83 ms']);
  });

  it('says, where auto stayed on Medium, how near it came to High and what broke it off (#372)', () => {
    const last = { source: 'gpu', measured: 7.41, budget: 10, late: 0 } as const;
    const why = (room: Partial<AutoResult['room']>, source: 'gpu' | 'raf' = 'gpu', to: 'low' | 'medium' = 'medium') =>
      formatReport({ ...REPORT, auto: { from: 'medium', to, moves: to === 'low' ? [{ to, atS: 5, read: last }] : [], last: { ...last, source }, room: { ...NO_ROOM, ...room }, seconds: 40 } })
        .split('\n')
        .filter((line) => line.includes('Why not High'));
    const text = (had: string) => `  - Why not High: at best it had counted ${had} of the 10 s it takes with the GPU timer's p90 under 10.00 ms and the frames in time (time over the limit takes 1.5 times as much off)`;
    expect(why({ bestMs: 7390, overMs: 12.4 })).toEqual([`${text('7.3')}; then the p90 read up to 12.40 ms`]);
    expect(why({ bestMs: 4000, late: true })).toEqual([`${text('4.0')}; then frames came late`]);
    expect(why({ overMs: 14, late: true })).toEqual([`${text('0.0')}; then the p90 read up to 14.00 ms, and frames came late`]);
    // Still counting as the ride ended.
    expect(why({ ms: 6000, bestMs: 6000 })).toEqual([`${text('6.0')}; nothing had taken from that by the end`]);
    // No question of it after a move, or without the timer.
    expect([...why({}, 'gpu', 'low'), ...why({}, 'raf')]).toEqual([]);
  });

  it('is Markdown: every table has a blank line before it and as many cells in every row', () => {
    const lines = formatReport(REPORT).split('\n');
    const starts = lines.flatMap((line, i) => (line.startsWith('|') && !lines[i - 1]?.startsWith('|') ? [i] : []));
    expect(starts).toHaveLength(4);
    for (const start of starts) {
      expect(lines[start - 1]).toBe('');
      expect(lines[start + 1]).toMatch(/^(\|-+:?)+\|$/);
      const cells = lines[start]!.split('|').length;
      for (let i = start; lines[i]?.startsWith('|'); i++) expect(lines[i]!.split('|'), lines[i]).toHaveLength(cells);
    }
    expect(lines).toContain('| High | paddies | 6.12 | 7.46 | 7.50 | 8.25 | 150 |');
    expect(lines).toContain('| High | 59.9 | 2 of 480 | 4 | 33.40 | 8.00 | 9.00 | 470 |');
  });

  it('says of each table whether the cap was on', () => {
    const sections = formatReport(REPORT).split('#### ').slice(1);
    expect(sections.map((s) => /60 fps cap (on|off)/.exec(s)?.[1])).toEqual(['off', 'off', 'off', 'on']);
  });

  it('gives a pass its spread, and says when its cost is not clear of the noise', () => {
    const lines = formatReport(REPORT).split('\n');
    expect(lines).toContain('| High | GTAO | paddies | 0.80 | 0.70 to 0.95 | 0.90 | 0.60 to 1.20 | 8 |');
    expect(lines).toContain('| High | Bloom | paddies | 0.10 (not clear of the noise) | -0.05 to 0.30 | 0.20 | 0.10 to 0.40 | 8 |');
    expect(lines).toContain('| Ultra | Sun shafts | paddies | not drawn here | – | not drawn here | – | 0 |');
  });

  it('never passes a CPU estimate off as a GPU time', () => {
    for (const hasTimer of [false, true]) {
      const text = formatReport({ ...REPORT, source: 'cpu', hasTimer });
      expect(text.split('\n')[2]).toMatch(/^\*\*No GPU timer, CPU estimate only\.\*\*/);
      expect(text).toContain('- Times: no GPU timer, CPU estimate only');
      expect(text).toContain('#### Standing at each view: CPU estimate per frame (ms)');
      expect(text).toContain("#### What the passes cost: CPU estimate (ms)");
      expect(text).not.toMatch(/GPU time |GPU p50|budget|clock p50|by the clock/);
      expect(text).toContain('| High | paddies | 6.12 | 7.46 | 150 |');
    }
  });

  it('judges High by its ride: 60 fps with no late frame', () => {
    const verdict = (late: number, frames: number, fps: number, hz: number, more: Partial<MeasureReport> = {}) =>
      formatReport({ ...REPORT, display: { hz, held: 0 }, rides: [{ preset: 'high', gpu: time(19.5, 20.2), pace: { fps, frames, late, longest: 33.4, changes: 0 } }], ...more })
        .split('\n')
        .find((line) => line.startsWith("- High's target"));
    // The M4's ride of 2026-12-31, by whatever clock and however long its standing frames took.
    const met = "- High's target, 60 fps with no late frame: met (0 of 420 late, 60.0 fps)";
    expect(verdict(0, 420, 60, 60)).toBe(met);
    expect(verdict(0, 420, 60, 60, { source: 'cpu' })).toBe(met);
    expect(verdict(0, 420, 59.94, 119.88)).toBe("- High's target, 60 fps with no late frame: met (0 of 420 late, 59.9 fps)");
    for (const hz of [59.94, 60, 120, 240]) expect(verdict(1, 419, 59.9, hz)).toBe("- High's target, 60 fps with no late frame: not met (1 of 419 late, 59.9 fps)");
    expect(verdict(210, 210, 30, 60)).toContain('not met (210 of 210 late, 30.0 fps)');
    // Frames 20.8 ms apart at 240 Hz, a refresh short of late: the rate is High's own all the same.
    expect(verdict(0, 336, 48, 240)).toContain('not met (0 of 336 late, 48.0 fps)');
  });

  it('never takes a display’s fault for High’s', () => {
    const verdict = (late: number, fps: number, hz: number, held = 0) =>
      formatReport({ ...REPORT, display: { hz, held }, rides: [{ preset: 'high', gpu: time(8, 9), pace: { fps, frames: 420, late, longest: 27, changes: 0 } }] });
    // Too slow for 60 fps, and in time by its own refresh.
    expect(verdict(0, 50, 50)).toContain("no late frame: can't tell on a display of about 50 Hz (0 of 420 late, 50.0 fps)");
    // 75 Hz on the cap's grid, 13.3 and 26.7 ms apart; and a frame a refresh late where each is due after 13.3 ms.
    expect(verdict(105, 60, 75)).toContain("can't tell on a display of about 75 Hz (105 of 420 late, 60.0 fps)");
    expect(verdict(3, 74.5, 75, 1)).toContain("can't tell on a display of about 75 Hz");
    // In time at 75 fps is more than was asked.
    expect(verdict(0, 75, 75, 1)).toContain('met (0 of 420 late, 75.0 fps)');
    expect(verdict(3, 59.6, Number.NaN)).toContain("can't tell, as the display's refresh is unknown (3 of 420 late, 59.6 fps)");
    expect(verdict(0, 60, Number.NaN)).toContain('met (0 of 420 late, 60.0 fps)');
    // Within 5% of 60 Hz, or of twice it, and still no even grid; and 57.5 Hz shows no more than its own rate.
    for (const hz of [62, 62.5, 124, 125, 185]) expect(verdict(5, 61, hz), `${hz} Hz`).toContain("can't tell on a display of about");
    expect(verdict(0, 57.5, 57.5)).toContain("can't tell on a display of about 58 Hz");
    for (const hz of [50, 75, 90, 100, 144, 165]) for (const late of [0, 1, 420]) expect(verdict(late, 45, hz)).not.toContain('not met');
  });

  it('gives no verdict on High without a whole ride of it', () => {
    const ride = REPORT.rides[0]!;
    for (const more of [
      { short: true },
      { failed: 'stopped' },
      { rides: [] },
      { rides: [{ ...ride, preset: 'medium' as const }] },
      { rides: [{ ...ride, pace: { fps: Number.NaN, frames: 0, late: 0, longest: Number.NaN, changes: 0 } }] },
    ]) {
      expect(formatReport({ ...REPORT, ...more })).not.toContain("High's target");
    }
  });

  it('judges Low on an Apple M4 by the clock at its slowest view: a p90 of 5.5 ms or less', () => {
    const M4 = 'ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)';
    // The M4's run of 2026-12-31, by the clock; its timer read more.
    const read: Record<ReferenceViewName, number> = { paddies: 4.6, village: 4.5, station: 4.5, coast: 4.8, portal: 4.7, interior: 5, facing: 5.2 };
    const verdict = (clock: Partial<Record<ReferenceViewName, number>>, more: Partial<MeasureReport> = {}) =>
      formatReport({ ...REPORT, gpu: M4, views: (Object.entries(clock) as [ReferenceViewName, number][]).map(([view, p90]) => ({ preset: 'low', view, time: time(6, 7), wall: time(3.7, p90) })), ...more })
        .split('\n')
        .find((line) => line.startsWith("- Low's target"));
    expect(Object.keys(read).sort()).toEqual(Object.keys(REFERENCE_VIEWS).sort());
    expect(verdict(read)).toBe("- Low's target, p90 of 5.50 ms or less by the clock at every view: met (5.20 ms at the slowest, facing)");
    expect(verdict({ ...read, coast: 5.5 })).toContain('met (5.50 ms at the slowest, coast)');
    expect(verdict({ ...read, coast: 5.6 })).toContain('not met (5.60 ms at the slowest, coast)');
    // Not on part of the views, nor of a run cut short, nor on another GPU.
    const { facing, ...rest } = read;
    expect(facing).toBeDefined();
    expect(verdict(rest)).toBeUndefined();
    for (const more of [{ short: true }, { failed: 'stopped' }, { gpu: REPORT.gpu }, { gpu: M4.replace('M4', 'M4 Pro') }, { gpu: M4.replace('M4', 'M4 Max') }]) expect(verdict(read, more)).toBeUndefined();
  });

  it('says where the timer reads more than a frame took', () => {
    const at = (view: 'paddies' | 'coast', p50: number, p90: number, clock50: number, clock90: number) => ({
      preset: 'high' as const, view, time: time(p50, p90), wall: time(clock50, clock90),
    });
    // The Mac's reading of 2026-12-27: 20 ms by the timer for frames of 13 at most, at 60 fps.
    const rides = [{ preset: 'high' as const, gpu: time(20, 22), pace: { fps: 60, frames: 420, late: 0, longest: 17.6, changes: 0 } }];
    const text = formatReport({ ...REPORT, rides, views: [at('paddies', 20, 21.4, 12, 13), at('coast', 7, 8, 8, 9)] });
    expect(text).toContain('**The GPU timer reads too high here**: more than the whole frame took by the clock, High at paddies; High riding.');
    expect(formatReport({ ...REPORT, views: [at('paddies', 20, 21.4, 8, 9.5), at('coast', 20, 21.4, 8, 9)] })).toContain('High at every view.');
    expect(formatReport(REPORT)).not.toContain('reads too high');
  });

  it('puts what spoils a run at the top', () => {
    const text = formatReport({ ...REPORT, short: true, resized: true, hidden: 2, failed: 'context | lost\nagain' });
    const head = text.slice(0, text.indexOf('- Times:'));
    expect(head).toContain('**This run is unfinished.** It stopped with: context lost again');
    expect(head).toContain('**A shortened run');
    expect(head).toContain('**The window changed size during the run**');
    expect(text).toContain('- Tab hidden: 2 times; each time the step under way was measured again from its start');
    expect(text).not.toContain("High's target");
  });

  it('is only a header when nothing was measured', () => {
    expect(formatReport({ ...REPORT, auto: null, drawn: [], views: [], passes: [], bloom: [], rides: [] })).not.toContain('####');
  });
});
