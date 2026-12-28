import { describe, expect, it } from 'vitest';
import { Diary } from './diary';

describe('the sound’s diary (#267)', () => {
  it('says when each thing happened, on one line, and counts what is said again', () => {
    let now = 1000;
    const diary = new Diary(() => now);
    diary.write('one\n  thing');
    now = 2500;
    diary.write('another');
    diary.write('another');
    expect(diary.text()).toBe('1.0 s  one thing\n2.5 s  another  (×2)');
    diary.write('last');
    expect(diary.text().split('\n')).toHaveLength(3);
  });

  it('keeps the first and the last of a long story', () => {
    const diary = new Diary(() => 0);
    for (let i = 1; i <= 1000; i++) diary.write(`line ${i}`);
    const lines = diary.text().split('\n');
    expect(lines.length).toBeLessThan(200);
    expect(lines[0]).toContain('line 1');
    expect(lines.at(-1)).toContain('line 1000');
    expect(diary.text()).toContain('lines left out');
  });
});
