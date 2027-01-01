import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { firstPaintTags } from '../scripts/first-paint';
import { readLeft, type Comeback, type Left } from './comeback';
import { SPEED_MAX } from './config';
import { SEASON_STORAGE_KEY } from './render/seasonSetting';
import { shareLink } from './share';
import { type Season, SEASONS } from './sim/season';

const PAGE = 'https://example.org/window-seat/?seed=7&time=golden';
const LEFT: Left = { search: new URL(shareLink(PAGE, { seed: 7, distance: 5230.4, time: 'auto', hour: 'dusk', weather: 'rain', season: 'autumn', seasonNow: 'autumn' })).search, speed: SPEED_MAX, paused: true };

const html = readFileSync(fileURLToPath(new URL('../index.html', import.meta.url)), 'utf8');
/** index.html's own script for it: no other code may be there when it is needed. */
const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!).find((code) => code.includes('window.comeback = '))!;
const headScript = (offered: readonly Season[]): string => String(firstPaintTags(offered).find(({ tag }) => tag === 'script')!.children);

/** A tab: what its session keeps through the loads of its pages. */
function tab(storage?: object, offered: readonly Season[] = ['summer', 'autumn']) {
  const kept = new Map<string, string>();
  const sessionStorage = storage ?? {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
  const load = (href = PAGE, season: string | null | (() => never) = null) => {
    const reload = vi.fn();
    const win: { comeback?: Comeback } = {};
    const location = { href, search: new URL(href).search, reload };
    new Function('window', 'sessionStorage', 'location', inline)(win, sessionStorage, location);
    const dataset: { hour?: string; season?: string } = {};
    new Function('comeback', 'location', 'localStorage', 'document', headScript(offered))(win.comeback, location, { getItem: (key: string) => (typeof season === 'function' ? season() : key === SEASON_STORAGE_KEY ? season : 'night') }, { documentElement: { dataset } });
    return { comeback: win.comeback!, reload, hour: dataset.hour, season: dataset.season };
  };
  return { kept, load };
}

describe('the page’s own reload (#342)', () => {
  it('leaves where the rider is for the next load, and for that one alone', () => {
    const { kept, load } = tab();
    const first = load();
    expect(first.comeback.taken).toBeNull();
    expect(first.hour).toBe('golden');
    first.comeback.now = () => LEFT;
    // Nothing is kept until the press.
    expect(kept.size).toBe(0);
    first.comeback.reload();
    expect(first.reload).toHaveBeenCalledOnce();

    const second = load();
    expect(readLeft(second.comeback.taken)).toEqual({ search: '?seed=7&at=5230&time=auto&hour=dusk&weather=rain&season=autumn', speed: SPEED_MAX, paused: true });
    // The sky before the first picture is that hour's and that season's, over the address's and the rider's own.
    expect([second.hour, second.season]).toEqual(['dusk', 'autumn']);
    expect(kept.size).toBe(0);
    expect(load().comeback.taken).toBeNull();
  });

  it('has no sky of a season that is not offered: the address’s, else the rider’s own, else summer’s (#364)', () => {
    const { load } = tab();
    const season = (name: string, kept: string | null = null) => load(`${PAGE}&season=${name}`, kept).season;
    expect([season('autumn'), season('winter'), season('winter', 'autumn'), season('summer', 'autumn'), season('', 'winter')]).toEqual(['autumn', undefined, 'autumn', 'summer', undefined]);
  });

  it('has the address’s hour and season where storage is blocked, and the season as the ride reads it (#364)', () => {
    const { load } = tab();
    const blocked = () => {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    };
    expect(load(`${PAGE}&season=autumn`, blocked)).toMatchObject({ hour: 'golden', season: 'autumn' });
    expect(load(`${PAGE}&season=%20Autumn`).season).toBe('autumn');
  });

  it('has the sky of the season a link names while the year goes by, and summer’s without one (#370)', () => {
    const { load } = tab(undefined, SEASONS);
    const season = (query: string, kept: string | null = null) => load(`${PAGE}${query}`, kept).season;
    expect([season('&season=passing&now=winter'), season('&now=Winter', 'passing'), season('&season=passing'), season('&season=passing&now=x')]).toEqual(['winter', 'winter', undefined, undefined]);
    // A season held is that one, and it is none where not all are offered.
    expect(season('&season=spring&now=winter')).toBe('spring');
    expect(tab().load(`${PAGE}&season=passing&now=autumn`).season).toBeUndefined();
  });

  it('leaves it again from a page whose ride never came, and no more once the ride has taken it', () => {
    const { load } = tab();
    const first = load();
    first.comeback.now = () => LEFT;
    first.comeback.reload();
    for (let i = 0; i < 3; i++) load().comeback.reload();
    const ride = load();
    expect(readLeft(ride.comeback.taken)?.search).toContain('at=5230');
    ride.comeback.taken = null;
    ride.comeback.reload();
    expect(ride.reload).toHaveBeenCalledOnce();
    expect(load().comeback.taken).toBeNull();
  });

  it('is nothing on another address, when it is old, or broken', () => {
    const left = (change: object = {}) => JSON.stringify({ ...LEFT, address: PAGE, at: Date.now(), ...change });
    const taken = (value: string): unknown => {
      const { kept, load } = tab();
      kept.set('window-seat.left', value);
      const { comeback } = load();
      expect(kept.size, value).toBe(0);
      return comeback.taken;
    };
    expect(taken(left())).toMatchObject(LEFT);
    expect(taken(left({ address: 'https://example.org/window-seat/?seed=7&at=90' }))).toBeNull();
    for (const at of [Date.now() - 3.6e6, Date.now() + 3.6e6, 'now', null]) expect(taken(left({ at })), String(at)).toBeNull();
    for (const value of ['', '{', 'null', '7', '[]']) expect(taken(value), value).toBeNull();
  });

  it('reloads as ever where the browser keeps nothing, or the ride can’t say where it is', () => {
    const refuse = () => {
      throw new Error('blocked');
    };
    for (const storage of [null, { getItem: refuse, setItem: refuse, removeItem: refuse }]) {
      const page = tab(storage ?? undefined).load();
      page.comeback.now = storage ? () => LEFT : refuse;
      expect(page.comeback.taken).toBeNull();
      page.comeback.reload();
      expect(page.reload).toHaveBeenCalledOnce();
    }
  });

  it('is what Try again does', () => {
    expect(html).toContain('<button type="button" onclick="comeback.reload()">Try again</button>');
  });

  it('is read as nothing where it names no place, and without a speed no rider can choose', () => {
    for (const taken of [null, undefined, 7, 'x', {}, { search: 7 }, { ...LEFT, search: '?seed=7' }, { ...LEFT, search: '?at=1e30' }]) expect(readLeft(taken), JSON.stringify(taken)).toBeNull();
    for (const speed of [0, -5, 1e9, '20', null, undefined]) expect(readLeft({ ...LEFT, speed })?.speed, String(speed)).toBeNull();
    expect(readLeft({ ...LEFT, paused: 'no' })?.paused).toBe(false);
  });
});
