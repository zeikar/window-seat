import { describe, expect, it, vi } from 'vitest';
import { keepPicture, pictureName, type PicturePage, savePicture, takePicture } from './picture';
import { openingStation } from './world/line';
import { stationName } from './world/stationNames';

const PNG = new Blob(['picture'], { type: 'image/png' });

/** A page that notes what is done with it; a browser without `download` on its links, or one from an iPhone's home screen. */
function pageWith({ download = true, standalone, share }: { download?: boolean; standalone?: boolean; share?: () => Promise<void> } = {}) {
  const done: string[] = [];
  const link = { href: '', ...(download ? { download: '' } : {}), click: () => done.push(`click ${link.href} ${(link as { download?: string }).download}`) };
  const waits: { callback: () => void; ms: number }[] = [];
  const shared: File[] = [];
  const page = {
    document: { createElement: () => link },
    navigator: {
      standalone,
      ...(share && {
        canShare: ({ files }: ShareData) => files?.length === 1,
        share: ({ files }: ShareData) => {
          shared.push(...files!);
          return share();
        },
      }),
    },
    URL: { createObjectURL: () => 'blob:1', revokeObjectURL: (address: string) => done.push(`revoke ${address}`) },
    setTimeout: (callback: () => void, ms: number) => waits.push({ callback, ms }),
  } as unknown as PicturePage;
  return { page, done, waits, shared };
}

describe('the picture', () => {
  it('is read in the same task as its frame is drawn, which moves nothing by itself', async () => {
    const done: string[] = [];
    const canvas = {
      toBlob: (callback: BlobCallback, type?: string) => {
        done.push(`read ${type}`);
        callback(PNG);
      },
    };
    const taken = takePicture({ canvas, draw: () => done.push('drawn'), lost: () => false });
    expect(done).toEqual(['drawn', 'read image/png']);
    expect(await taken).toBe(PNG);
  });

  it('is none without a graphics context, lost before the frame or while it is drawn', async () => {
    const toBlob = vi.fn();
    let lost = true;
    expect(await takePicture({ canvas: { toBlob }, draw: () => {}, lost: () => lost })).toBeNull();
    lost = false;
    expect(await takePicture({ canvas: { toBlob }, draw: () => (lost = true), lost: () => lost })).toBeNull();
    expect(toBlob).not.toHaveBeenCalled();
  });

  it('fails without a word thrown where the browser makes none', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { page, done } = pageWith();
    const drawing = (toBlob: HTMLCanvasElement['toBlob']) => ({ canvas: { toBlob }, draw: () => {}, lost: () => false });
    expect(await savePicture(drawing((callback) => callback(null)), 'a.png', page)).toBe('failed');
    expect(await savePicture(drawing(() => { throw new Error('no memory'); }), 'a.png', page)).toBe('failed');
    expect(done).toEqual([]);
    expect(await savePicture(drawing((callback) => callback(PNG)), 'a.png', page)).toBe('saved');
    warn.mockRestore();
  });
});

describe('its name', () => {
  const now = new Date(2027, 0, 5, 9, 4, 7);

  it('has the seed, and the date and time where the rider is', () => {
    expect(pictureName(7, 500, now)).toBe('window-seat-seed-7-2027-01-05-090407.png');
  });

  it('has the station whose platform is outside, whichever, in plain ASCII', () => {
    const names = new Map<string, string>();
    for (let seed = 0; seed < 300; seed++) {
      const station = openingStation(seed);
      const name = pictureName(seed, station.stop, now);
      expect(name).toMatch(/^window-seat-[a-z]+-2027-01-05-090407\.png$/);
      names.set(stationName(seed, station.segment).romaji, name.split('-')[2]!);
    }
    // Long vowels keep their letter, and an apostrophe goes.
    const long = [...names].filter(([romaji]) => /[ōū]/i.test(romaji));
    const parted = [...names].filter(([romaji]) => romaji.includes("'"));
    expect(Math.min(long.length, parted.length)).toBeGreaterThan(0);
    const letters: Readonly<Record<string, string>> = { ō: 'o', ū: 'u', "'": '' };
    for (const [romaji, inName] of names) expect(inName).toBe(romaji.toLowerCase().replace(/[ōū']/g, (letter) => letters[letter]!));
  });
});

describe('keeping it', () => {
  it('downloads it under its name, and lets the file go a good while later', async () => {
    const { page, done, waits, shared } = pageWith({ share: () => Promise.resolve() });
    expect(await keepPicture(PNG, 'a.png', page)).toBe('saved');
    expect(done).toEqual(['click blob:1 a.png']);
    expect(waits.map(({ ms }) => ms)).toEqual([60_000]);
    waits[0]!.callback();
    expect(done).toEqual(['click blob:1 a.png', 'revoke blob:1']);
    expect(shared).toEqual([]);
  });

  it('goes to the share sheet from an iPhone’s home screen, and where links have no download', async () => {
    for (const without of [{ standalone: true }, { download: false }]) {
      const { page, done, shared } = pageWith({ ...without, share: () => Promise.resolve() });
      expect(await keepPicture(PNG, 'a.png', page)).toBe('saved');
      expect(shared.map(({ name, type }) => [name, type])).toEqual([['a.png', 'image/png']]);
      expect(done).toEqual([]);
    }
  });

  it('says nothing of a share sheet put away, and fails without one rather than put the file in the ride’s place', async () => {
    const refusing = (name: string) => ({ share: () => Promise.reject(new DOMException('', name)) });
    for (const without of [{ standalone: true }, { download: false }]) {
      const away = pageWith({ ...without, ...refusing('AbortError') });
      expect(await keepPicture(PNG, 'a.png', away.page)).toBe('left');
      const refused = pageWith({ ...without, ...refusing('NotAllowedError') });
      expect(await keepPicture(PNG, 'a.png', refused.page)).toBe('failed');
      const missing = pageWith(without);
      expect(await keepPicture(PNG, 'a.png', missing.page)).toBe('failed');
      // One that takes no files.
      const none = pageWith({ ...without, share: () => Promise.resolve() });
      none.page.navigator.canShare = () => false;
      expect(await keepPicture(PNG, 'a.png', none.page)).toBe('failed');
      expect(none.shared).toEqual([]);
      for (const { done } of [away, refused, missing, none]) expect(done).toEqual([]);
    }
  });
});
