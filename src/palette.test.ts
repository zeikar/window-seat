import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as config from './config';
import * as materials from './materials';
import * as palette from './palette';
import { ACTIVE_PALETTE, ALBEDO, CARRIAGE, DUSK, GLASS_TINT_OPACITY, GOLDEN_HOUR, NIGHT, type Palette, POSTER, POSTER_FIGURES, RAINY_DAY, RAINY_DUSK, RAINY_GOLDEN, RAINY_NIGHT, SEASON_COLOURS, SUMMER_DAY } from './palette';
import { CLEAR_SKY, HOUR_FIELDS, seasonHours } from './render/hours';
import { stripComments } from './testing/source';

// The palette guard: `src/palette.ts` is the one place colours live.
//
// It scans every `.ts` file under `src/` except `palette.ts` itself and the `*.test.ts` files:
// tests may hold colour literals as fixtures (this file does, to test the patterns). Comments
// are stripped first (string-aware, so `//` inside a string stays code). What counts as a
// colour literal:
// - a 24-bit hex number, `0x` and exactly six hex digits (`0xffc98a`). Hash and PRNG
//   constants are eight digits (`0x9e3779b9`) and salts are shorter, so they pass;
// - a CSS hex colour in a string (`'#fff'`, `"#ffc98a"`, `` `#ffc98aff` ``);
// - a CSS colour function in a string (`'rgb(…)'`, `rgba(`, `hsl(`, `hsla(`);
// - a Three.js colour built from literal channels (`setRGB(0.5, …)`, `setHSL(0.1, …)`,
//   `new Color(1, 0.8, 0.6)`);
// - a named CSS colour (`'orange'`) given to `new Color(…)`, `.set(…)`, `.setStyle(…)`,
//   `.setColorName(…)`, `fillStyle` / `strokeStyle`, a `style` colour property, or a CSS
//   declaration in a string (`'color: orange'`);
// - a GLSL `vec3(…)` / `vec4(…)` whose first three arguments are numeric literals.
// CSS system colours (`Canvas`, `CanvasText`) are allowed: they follow the browser, not a
// chosen colour. A line that holds a literal that is not a colour (a direction vector, a
// point) is let through by ending it with the marker `// palette-guard: not a colour`.

const SRC = dirname(fileURLToPath(import.meta.url));

/** Ends a line whose literal is not a colour, so the guard lets it through. */
const ALLOW_MARKER = '// palette-guard: not a colour';

const NUMBER = String.raw`[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?`;

const COLOR_PATTERNS: readonly RegExp[] = [
  /\b0x[0-9a-f]{6}\b/i,
  /['"`]#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b/i,
  /['"`][^'"`\n]*\b(?:rgba?|hsla?)\s*\(/i,
  /\.set(?:RGB|HSL)\s*\(\s*-?[\d.]/,
  /\bnew\s+Color\s*\(\s*[-+]?\.?\d/,
  new RegExp(String.raw`\bvec[34]\s*\(\s*${NUMBER}\s*,\s*${NUMBER}\s*,\s*${NUMBER}\s*[,)]`),
];

/** The CSS named colours (CSS Color 4), lower case. */
const CSS_NAMED_COLOURS = new Set(
  (
    'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue ' +
    'blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk ' +
    'crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki ' +
    'darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen ' +
    'darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue ' +
    'dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite ' +
    'gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki ' +
    'lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan ' +
    'lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen ' +
    'lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen ' +
    'magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen ' +
    'mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream ' +
    'mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid ' +
    'palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum ' +
    'powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown ' +
    'seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen ' +
    'steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen'
  ).split(' '),
);

/** Places a named colour is given as a string; group 1 is the name. */
const NAMED_COLOUR_PATTERNS: readonly RegExp[] = [
  // new Color('orange'), color.set('orange'), color.setStyle('orange'), ctx.fillStyle = 'orange',
  // el.style.color = 'orange'.
  /(?:\bnew\s+Color\s*\(|\.set(?:Style|ColorName)?\s*\(|\b(?:fill|stroke)Style\s*=|\.style\.\w+\s*=)\s*['"`]\s*([a-z]+)\s*['"`]/gi,
  // 'color: orange', `background: orange`, "border: 1px solid orange" in a CSS string.
  /\b(?:color|background(?:-color)?|border(?:-\w+)?|outline(?:-color)?|fill|stroke)\s*:\s*[^;'"`\n]*?\b([a-z]+)\s*(?:;|['"`]|$)/gim,
];

function hasNamedColour(code: string): boolean {
  return NAMED_COLOUR_PATTERNS.some((re) =>
    [...code.matchAll(re)].some((m) => CSS_NAMED_COLOURS.has((m[1] ?? '').toLowerCase())),
  );
}

/** The colour literals in a source text, as `line: text` entries. */
export function colorLiterals(source: string): string[] {
  // Comments may name colours; only code is guarded. Lines are kept, so numbers still match.
  const code = stripComments(source).split('\n');
  return source.split('\n').flatMap((line, i) => {
    if (line.includes(ALLOW_MARKER)) return [];
    const text = code[i] ?? '';
    return COLOR_PATTERNS.some((re) => re.test(text)) || hasNamedColour(text) ? [`${i + 1}: ${line.trim()}`] : [];
  });
}

function guardedFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return guardedFiles(path);
    if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) return [];
    return path === join(SRC, 'palette.ts') ? [] : [path];
  });
}

describe('palette guard', () => {
  it('recognises colour literals and lets hash constants through', () => {
    const colours = [
      'const a = 0xffc98a;',
      'const b = 0XABCDEF;',
      "el.style.color = '#fff';",
      'const c = "#ffc98a";',
      'const d = `#ffc98a80`;',
      "ctx.fillStyle = 'rgb(255, 200, 100)';",
      "ctx.fillStyle = 'rgba(0,0,0,0.5)';",
      "ctx.fillStyle = 'hsl(30 80% 60%)';",
      'color.setRGB(0.5, 0.4, 0.3);',
      'color.setHSL(.1, 1, 0.5);',
      'const c = new Color(1, 0.8, 0.6);',
      'const c = new Color(.5, .5, .5);',
      "const c = new Color('orange');",
      'material.color.set("tomato");',
      "color.setStyle('Orange');",
      'color.setColorName(`rebeccapurple`);',
      "ctx.fillStyle = 'red';",
      "ctx.strokeStyle = 'navy';",
      "el.style.color = 'white';",
      "el.style.background = 'black';",
      "el.style.cssText = 'position: fixed; color: orange';",
      "const css = `border: 1px solid gold;`;",
      'const s = `gl_FragColor = vec4(1.0, 0.8, 0.6, 1.0);`;',
      'const s = `vec3 warm = vec3(1.0, .8, 6e-1);`;',
      'const s = `vec3 c = vec3( 1 , 0.5 , 0 );`;',
      "const url = 'https://x.test/a'; const c = 0xffc98a;",
    ];
    for (const line of colours) expect(colorLiterals(line), line).toHaveLength(1);

    const allowed = [
      'h = Math.imul(h, 0x85ebca6b);',
      'state = (state + 0x6d2b79f5) >>> 0;',
      'const SALT = 0x1001;',
      'const mask = 0xff;',
      "'background: Canvas', 'color: CanvasText'",
      "const id = '#app';",
      'target.setRGB(base.r * k, base.g * k, base.b * k);',
      '// a comment may say 0xffc98a or rgb(1, 2, 3)',
      'const bright = rgbOf(hex);',
      'function rgb(hex: number): Rgb {',
      'const c = new Color(options.color ?? NEUTRAL_ALBEDO);',
      'const c = new Color();',
      "params.set('seed', '12');",
      "el.style.color = 'CanvasText';",
      "el.style.cssText = 'color: Canvas; background: Canvas';",
      'const s = `vec3 n = vec3(0.0, position.y, 0.0);`;',
      'const s = `vec3 grey = mix(a, b, vec3(0.5));`;',
      'const s = `vec4 p = vec4(world, 1.0);`;',
      '/* new Color(1, 0.8, 0.6) and vec3(1.0, 0.8, 0.6) */',
      "const s = 'not // a comment'; // but this is: new Color('orange')",
    ];
    for (const line of allowed) expect(colorLiterals(line), line).toEqual([]);
    // Comments spanning lines are stripped too, and line numbers stay right.
    expect(colorLiterals('/*\n * 0xffc98a\n */\nconst a = 0xffc98a;')).toEqual(['4: const a = 0xffc98a;']);
  });

  it('lets a marked line through, and only that line', () => {
    const marked = [
      `vec3 up = vec3(0.0, 1.0, 0.0); // palette-guard: not a colour`,
      `const s = \`vec4 centre = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0); // palette-guard: not a colour\`;`,
      'const axis = new Color(1, 0, 0); // palette-guard: not a colour',
    ];
    for (const line of marked) {
      expect(colorLiterals(line), line).toEqual([]);
      // Without the marker, the same line is a colour literal.
      expect(colorLiterals(line.replace(/ *\/\/ palette-guard: not a colour/, '')), line).toHaveLength(1);
    }
    // The marker covers its own line only.
    const two = 'const a = vec3(0.0, 1.0, 0.0); // palette-guard: not a colour\nconst b = new Color(1, 0.8, 0.6);';
    expect(colorLiterals(two)).toEqual(['2: const b = new Color(1, 0.8, 0.6);']);
    // A near miss of the marker does not count.
    expect(colorLiterals('const axis = new Color(1, 0, 0); // not a colour')).toHaveLength(1);
  });

  it('finds no colour literal in src/ outside palette.ts', () => {
    const files = guardedFiles(SRC);
    expect(files.length).toBeGreaterThan(3);
    const problems = files.flatMap((file) =>
      colorLiterals(readFileSync(file, 'utf8')).map((hit) => `${relative(SRC, file)}:${hit}`),
    );
    expect(problems).toEqual([]);
  });

  it('finds the colours in palette.ts itself', () => {
    expect(colorLiterals(readFileSync(join(SRC, 'palette.ts'), 'utf8')).length).toBeGreaterThan(10);
  });
});

// The hour guard (#135): an hour of the day is one entry of the palette, and nothing else knows the
// time, so that a second hour needs nothing but a second entry. What is not in an entry is a
// thing's own: the colour of its paint, whatever light falls on it, or a lamp of its own.
// (render/hours.test.ts holds the materials to it: an hour put in force on a ride under way draws as one it
// set out with.)

/** The palette's tables of things' own colours. A new one belongs here only if no hour would paint it otherwise. */
const OWN_COLOURS = [
  'NEUTRAL_ALBEDO', 'ALBEDO', 'WATERSIDE', 'CARRIAGE', 'GLASS_TINT_OPACITY', 'TUNNEL', 'GLASS_REFLECTION_MAX_OPACITY', 'GLASS_REFLECTION_NIGHT_OPACITY', 'GLASS_REFLECTION_LAMPLIT', 'GLASS_REFLECTION_LAMPLIT_SHINES', 'GLASS_REFLECTION_SHINING', 'LAMP_LIGHTS', 'POSTER', 'POSTER_FIGURES', 'UI_COLORS', 'STATION', 'DRAWN',
  'WEAR', 'STATION_BOARD', 'STATION_SWATCHES', 'STATION_BRICK', 'POLE_FITTINGS', 'CROSSING', 'LAND', 'VILLAGE', 'FOREST', 'OTHER_TRAIN', 'BIRD_COLOURS', 'BLOSSOM',
  'VERGE', 'RAIN_BLOOMS', 'YARD_CROP', 'FENCE', 'FIREWORK_LIGHTS', 'SNOW', 'SNOW_HOLLOW', 'SNOW_BY_NIGHT',
];
/** What the seasons have otherwise, by season. */
const SEASONS = ['SEASON_COLOURS', 'POSTER_SEASONS'];
const HOURS = { GOLDEN_HOUR, SUMMER_DAY, DUSK, NIGHT, RAINY_DAY, RAINY_GOLDEN, RAINY_DUSK, RAINY_NIGHT, ACTIVE_PALETTE };

/** Words of a light, or of what it does. */
const LIGHT_WORDS = /sun|sky|haze|shad(?:e|ow)|light|lit(?![a-z])|glow|ambient|mirror|reflect|fog|gilt|lamp|bright|cloud|dusk|noon|evening/i;
/** Those in the tables that are no light of the hour: lamps, what they light (the sash bar's edge to the ceiling's), and a button's highlight. */
const LAMPS = [
  'CARRIAGE.sashLit',
  'TUNNEL.lamp', 'TUNNEL.lampGlow', 'UI_COLORS.highlightOpacity', 'STATION.lampHousing', 'STATION.lampTube',
  'CROSSING.lampLit', 'CROSSING.lampUnlit', 'CROSSING.lampLight', 'CROSSING.lampShade', 'VILLAGE.windowLit',
  'OTHER_TRAIN.headlamp', 'OTHER_TRAIN.tailLamp', 'STATION_SWATCHES.tailLamp',
];

describe('the hour guard', () => {
  it('has every colour in an hour’s entry, in a table of things’ own colours or in a season’s', () => {
    const colours = Object.entries(palette).filter(([, value]) => typeof value !== 'function').map(([name]) => name);
    expect(colours.sort()).toEqual([...OWN_COLOURS, ...SEASONS, ...Object.keys(HOURS)].sort());
  });

  it('has no light among those tables but the lamps’ own', () => {
    const tables = palette as unknown as Record<string, unknown>;
    const lights = OWN_COLOURS.flatMap((table) => {
      const value = tables[table];
      return typeof value === 'object' && value ? Object.keys(value).filter((key) => LIGHT_WORDS.test(key)).map((key) => `${table}.${key}`) : [];
    });
    expect(lights.sort()).toEqual([...LAMPS].sort());
  });

  it('has no strength, tint or depth of a light among the tunables and the materials’ numbers', () => {
    const light = /SUN|SKY|SHADOW|LIGHT|GLOW|HAZE|FOG|AMBIENT|LAMP/;
    const amount = /COLOU?R|TINT|LIFT|STRENGTH|LEVEL|DENSITY|INTENSITY|GLOW$/;
    const found = [...Object.keys(config), ...Object.keys(materials)].filter((name) => light.test(name) && amount.test(name));
    // Two heights in the sky, and three lamps' strengths: a signal's, a vending machine's and those behind a window.
    expect(found.sort()).toEqual(['AERIAL_SKY_LIFT', 'CROSSING_LAMP_LIT_INTENSITY', 'RIDGE_SKY_LIFT', 'VENDING_GLOW', 'WINDOW_GLOW']);
    const inside = Object.entries(materials).flatMap(([table, value]) =>
      typeof value === 'object' && value ? Object.keys(value).filter((key) => /^(?:sun|sky|glow|haze|shadow|ambient)$/i.test(key)).map((key) => `${table}.${key}`) : [],
    );
    // How far a surface's own occlusion takes from the sun.
    expect(inside).toEqual(['ORM_VARIATION.sun']);
  });

  it('is told the hour in one place: only the page’s start names an entry', () => {
    const names = new RegExp(`\\b(?:${Object.keys(HOURS).join('|')})\\b`);
    const knowing = guardedFiles(SRC).filter((file) => names.test(stripComments(readFileSync(file, 'utf8')))).map((file) => relative(SRC, file));
    expect(knowing).toEqual(['main.ts']);
  });

  it('is told the season’s colours in two places: with the hours, and with the look’s own of the season', () => {
    const knowing = guardedFiles(SRC).filter((file) => /\bSEASON_COLOURS\b/.test(stripComments(readFileSync(file, 'utf8')))).map((file) => relative(SRC, file));
    expect(knowing.sort()).toEqual(['render/hours.ts', 'render/seasonLook.ts']);
  });
});

describe('the seasons’ tables', () => {
  const colour = (v: unknown): boolean => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffffff;
  const all = (v: unknown): unknown[] => (typeof v === 'object' && v ? Object.values(v).flatMap(all) : [v]);

  it('leave summer all that stands for it already', () => {
    expect(SEASON_COLOURS.summer).toEqual({});
  });

  it('have only what there is of an hour, each of its own kind, nothing that the day’s way or the weather rests on, and valid colours of the land', () => {
    for (const [season, { hours = {}, ...land }] of Object.entries(SEASON_COLOURS)) {
      for (const [hour, skies] of Object.entries(hours)) {
        for (const [sky, over] of Object.entries(skies)) {
          for (const [field, value] of Object.entries(over as object)) {
            const where = `${season}.${hour}.${sky}.${field}`;
            const was: unknown = SUMMER_DAY[field as keyof typeof SUMMER_DAY];
            expect(typeof value, where).toBe(typeof was);
            if (HOUR_FIELDS[field as keyof typeof HOUR_FIELDS] === 'colour') for (const c of [value].flat()) expect(colour(c), where).toBe(true);
            expect(Array.isArray(value) && value.length, where).toBe(Array.isArray(was) && was.length);
            expect(['sunElevationDeg', 'sunAzimuthDeg', 'moon', 'cloudCover'], where).not.toContain(field);
            if (sky === 'rainy') expect(CLEAR_SKY, where).not.toContain(field);
          }
        }
      }
      for (const c of all(land)) expect(colour(c), `${season} ${c}`).toBe(true);
    }
  });

  it('let autumn’s sun through the leaves and off the sea into the carriage, by day and at the golden hour alone (#366)', () => {
    const { day, golden, dusk, night } = seasonHours({
      day: { clear: SUMMER_DAY, rainy: RAINY_DAY }, golden: { clear: GOLDEN_HOUR, rainy: RAINY_GOLDEN },
      dusk: { clear: DUSK, rainy: RAINY_DUSK }, night: { clear: NIGHT, rainy: RAINY_NIGHT },
    }, 'autumn');
    for (const sunny of [day.clear, golden.clear]) expect(sunny.cloudShadow).toBeGreaterThan(0.3);
    for (const sunless of [dusk.clear, night.clear, day.rainy, golden.rainy]) expect(sunless.cloudShadow).toBe(0);
  });

  it('have autumn’s rice gold, its sheaves and stubble lighter than the earth under them, and its grass drier than summer’s, in every hour and weather (#366)', () => {
    const rgb = (c: number): [number, number, number] => [(c >> 16) & 255, (c >> 8) & 255, c & 255];
    /** In degrees: red 0, yellow 60, green 120. */
    const hue = (c: number): number => {
      const [r, g, b] = rgb(c);
      const [hi, span] = [Math.max(r, g, b), Math.max(r, g, b) - Math.min(r, g, b)];
      return hi === r ? (60 * (g - b)) / span : hi === g ? 120 + (60 * (b - r)) / span : 240 + (60 * (r - g)) / span;
    };
    const light = (c: number): number => { const [r, g, b] = rgb(c); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const summer = { day: [SUMMER_DAY, RAINY_DAY], golden: [GOLDEN_HOUR, RAINY_GOLDEN], dusk: [DUSK, RAINY_DUSK], night: [NIGHT, RAINY_NIGHT] } as const;
    for (const hour of ['day', 'golden', 'dusk', 'night'] as const) for (const [i, sky] of (['clear', 'rainy'] as const).entries()) {
      const own: Palette = Object.assign({}, summer[hour][i], SEASON_COLOURS.autumn.hours![hour]![sky]);
      const where = `${hour} ${sky}`;
      for (const c of [...own.rice, own.riceBlade[1], own.riceBlade[2]]) {
        expect(hue(c), where).toBeGreaterThan(36);
        expect(hue(c), where).toBeLessThan(54);
      }
      expect(light(own.stubble), where).toBeGreaterThan(1.5 * light(own.fieldSoil));
      for (const k of [0, 1, 2] as const) expect(hue(own.grassBlade[k]), where).toBeLessThan(hue(summer[hour][i]!.grassBlade[k]));
      // What grows by the line has the broadleaves' greens: in the rain too they are straw and not young leaves.
      for (const k of [2, 3] as const) expect(hue(own.treeBroad[k]!), where).toBeLessThan(sky === 'rainy' && hour !== 'night' ? 54 : hue(summer[hour][i]!.treeBroad[k]!));
    }
  });
});

describe('palette', () => {
  const isRgb = (v: unknown): boolean => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffffff;

  it('ships golden hour as the active palette', () => {
    expect(ACTIVE_PALETTE).toBe(GOLDEN_HOUR);
  });

  it('holds only numbers, so two entries can be blended field by field', () => {
    for (const [key, value] of Object.entries(GOLDEN_HOUR)) {
      if (key === 'ramp') continue;
      for (const v of Array.isArray(value) ? value : [value]) expect(typeof v, key).toBe('number');
    }
    for (const stop of GOLDEN_HOUR.ramp) {
      expect(typeof stop.from).toBe('number');
      expect(typeof stop.level).toBe('number');
    }
  });

  it('has a three-band ramp in increasing order, from full shadow to full light', () => {
    const ramp = GOLDEN_HOUR.ramp;
    expect(ramp).toHaveLength(3);
    expect(ramp[0].from).toBe(0);
    expect(ramp[0].level).toBe(0);
    expect(ramp[2].level).toBe(1);
    expect(ramp[0].from).toBeLessThan(ramp[1].from);
    expect(ramp[1].from).toBeLessThan(ramp[2].from);
    expect(ramp[0].level).toBeLessThan(ramp[1].level);
    expect(ramp[1].level).toBeLessThan(ramp[2].level);
  });

  it('keeps the sun low, as at golden hour', () => {
    expect(GOLDEN_HOUR.sunElevationDeg).toBeGreaterThan(0);
    expect(GOLDEN_HOUR.sunElevationDeg).toBeLessThan(20);
  });

  it('has all of summer’s clouds in each of its hours, and nothing of a season’s (#363)', () => {
    for (const hour of [SUMMER_DAY, GOLDEN_HOUR, DUSK, NIGHT, RAINY_DAY, RAINY_GOLDEN, RAINY_DUSK, RAINY_NIGHT]) {
      expect(CLEAR_SKY.map((key) => hour[key])).toEqual([1, 1, 0, 0, 0, 0]);
    }
  });

  it('closes the sky over each hour with the sun where it stood, and nothing left that comes from it', () => {
    for (const [clear, rainy] of [[SUMMER_DAY, RAINY_DAY], [GOLDEN_HOUR, RAINY_GOLDEN], [DUSK, RAINY_DUSK], [NIGHT, RAINY_NIGHT]] as const) {
      expect([clear.cloudCover, rainy.cloudCover]).toEqual([0, 1]);
      // The weather turns no shadow: the light only goes out.
      for (const key of ['sunAzimuthDeg', 'sunElevationDeg', 'moon', 'ramp'] as const) expect(rainy[key], key).toEqual(clear[key]);
      for (const key of ['discOut', 'skyGlow', 'stars', 'shaftStrength', 'cabinSunLevel', 'specularIntensity', 'rimIntensity'] as const) expect(rainy[key], key).toBe(0);
      // The air is nearer, and the lamps no fewer.
      expect(rainy.fogDensity).toBeGreaterThan(clear.fogDensity);
      expect(rainy.lampsOn).toBeGreaterThanOrEqual(clear.lampsOn);
    }
  });

  it('gives the carriage interior valid colours', () => {
    for (const [name, c] of Object.entries(CARRIAGE)) expect(isRgb(c), name).toBe(true);
    expect(GLASS_TINT_OPACITY).toBeGreaterThan(0);
    expect(GLASS_TINT_OPACITY).toBeLessThan(0.15);
  });

  it('lights the interior with a bright light and a darker, blue-shifted shadow', () => {
    const INTERIOR_LIGHT = { lit: GOLDEN_HOUR.cabinLit, shadowTint: GOLDEN_HOUR.cabinShade, ambient: GOLDEN_HOUR.cabinAmbient };
    for (const [name, c] of Object.entries(INTERIOR_LIGHT)) expect(isRgb(c), name).toBe(true);
    const rgb = (c: number) => [(c >> 16) & 255, (c >> 8) & 255, c & 255] as const;
    const luma = (c: number) => rgb(c)[0] * 0.3 + rgb(c)[1] * 0.59 + rgb(c)[2] * 0.11;
    expect(luma(INTERIOR_LIGHT.shadowTint)).toBeLessThan(luma(INTERIOR_LIGHT.lit) * 0.7);
    const [r, , b] = rgb(INTERIOR_LIGHT.shadowTint);
    expect(b).toBeGreaterThan(r + 40);
    expect(luma(INTERIOR_LIGHT.lit)).toBeGreaterThan(240);
  });

  it('gives each advertisement a few printing inks of its own', () => {
    for (const [sheet, inks] of Object.entries(POSTER)) {
      for (const [name, c] of Object.entries(inks)) expect(isRgb(c), `${sheet}.${name}`).toBe(true);
      expect(Object.keys(inks).length, sheet).toBeGreaterThanOrEqual(5);
    }
  });

  it('gives each figure on them tables of valid inks', () => {
    const { pen, ...figures } = POSTER_FIGURES;
    for (const table of [pen, ...Object.values(figures).flatMap((figure) => Object.values(figure))]) {
      for (const [name, c] of Object.entries(table)) expect(isRgb(c), `${name} ${c}`).toBe(true);
    }
  });

  it('gives every albedo list valid colours, dark to light', () => {
    const { fieldTint, grassBlade, rice, riceBlade, track } = GOLDEN_HOUR;
    for (const [name, colours] of Object.entries({ ...ALBEDO, fieldTint, grassBlade, rice, riceBlade, track })) {
      expect(colours.length, name).toBeGreaterThanOrEqual(3);
      for (const c of colours) expect(isRgb(c), `${name} ${c}`).toBe(true);
      const luma = colours.map((c) => ((c >> 16) & 255) * 0.3 + ((c >> 8) & 255) * 0.59 + (c & 255) * 0.11);
      expect([...luma].sort((a, b) => a - b), name).toEqual(luma);
    }
  });

  it('keeps the light in a plantation’s depth under that on the leaves at its edge, at every hour and in rain, and brighter low down than up under the boughs (#352)', () => {
    const luma = (c: number): number => ((c >> 16) & 255) * 0.3 + ((c >> 8) & 255) * 0.59 + (c & 255) * 0.11;
    for (const hour of [GOLDEN_HOUR, SUMMER_DAY, DUSK, NIGHT, RAINY_DAY, RAINY_GOLDEN, RAINY_DUSK, RAINY_NIGHT]) {
      const [low, high] = hour.woodLight;
      expect(luma(low)).toBeLessThan(luma(hour.treeBroad[3]!));
      expect(luma(high)).toBeLessThan(luma(low));
    }
  });
});
