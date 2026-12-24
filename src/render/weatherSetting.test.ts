import { describe, expect, it } from 'vitest';
import { weatherParam } from './weatherSetting';

describe('weatherParam', () => {
  it('takes a choice by its name, and nothing else', () => {
    expect(weatherParam('?weather=rain&seed=7')).toBe('rain');
    expect(weatherParam('?weather=%20Clear')).toBe('clear');
    expect(weatherParam('?weather=snow')).toBeNull();
    expect(weatherParam('')).toBeNull();
  });
});
