import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CRUISE_SPEED } from '../config';
import { Ride } from '../sim/Ride';
import { Engine } from './Engine';

describe('Engine', () => {
  it('imports nothing from src/ui/', () => {
    const source = readFileSync(new URL('./Engine.ts', import.meta.url), 'utf8');
    const specifiers = [
      ...source.matchAll(
        /\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g,
      ),
    ].map((m) => m[1] ?? m[2] ?? m[3] ?? '');
    expect(specifiers.length).toBeGreaterThan(0);
    for (const spec of specifiers) expect(spec, spec).not.toMatch(/(^|\/)ui(\/|$)/);
  });

  it('takes and reports the target speed in m/s, straight through to the ride', () => {
    // The speed API needs no renderer: call it on a stand-in that holds only the ride.
    const ride = new Ride();
    const engine = { ride } as unknown as Engine;
    const targetSpeed = Object.getOwnPropertyDescriptor(Engine.prototype, 'targetSpeed')?.get;
    expect(targetSpeed?.call(engine)).toBe(CRUISE_SPEED);
    Engine.prototype.setSpeed.call(engine, 25);
    expect(ride.targetSpeed).toBe(25);
    expect(targetSpeed?.call(engine)).toBe(25);
    // No km/h conversion anywhere on the way.
    Engine.prototype.setSpeed.call(engine, CRUISE_SPEED);
    expect(targetSpeed?.call(engine)).toBe(CRUISE_SPEED);
  });
});
