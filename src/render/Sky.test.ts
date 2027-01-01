import { BackSide, Group, InstancedBufferGeometry, PerspectiveCamera, Vector3, type InstancedBufferAttribute, type Mesh, type Object3D, type ShaderMaterial, type WebGLRenderer } from 'three';
import { describe, expect, it } from 'vitest';
import { CAMERA_FAR_M, CLOUD_DISTANCE_M, CLOUD_HAZE, CLOUD_SUN_CLEARANCE_DEG, CLOUD_SUN_HAZE, RIDGE_LAYERS, SKY_RADIUS_M, STREAK_COMES_OVER, STREAK_FAN, STREAK_LANES, STREAK_SUN_FADE_DEG, SUN_DISC_RADIUS_DEG } from '../config';
import { GOLDEN_HOUR } from '../palette';
import { getBakedTextures } from './bake';
import { CloudField, SKY_LANES } from './cloudField';
import { CLOUD_COLUMNS, CLOUD_TEXELS_PER_DEG, CLOUD_TILES, STREAK_STRETCH } from './cloudPaint';
import { Sky } from './Sky';
import { applyPalette, createLook } from './toon';

const DEG = Math.PI / 180;

describe('Sky', () => {
  const look = createLook(GOLDEN_HOUR);
  const textures = getBakedTextures();

  it('is a dome inside the far plane, drawn after the opaque scene and behind everything', () => {
    const sky = new Sky(look, textures);
    // With margin: the dome's facets stay inside, wherever the camera points.
    expect(SKY_RADIUS_M * 1.2).toBeLessThan(CAMERA_FAR_M);
    const material = sky.dome.material as ShaderMaterial;
    expect(material.side).toBe(BackSide);
    expect(material.depthWrite).toBe(false);
    // After the opaque scene, so the depth test rejects it under the interior; its depth is
    // pinned to the far plane, so it never covers anything drawn before it.
    expect(sky.dome.renderOrder).toBeGreaterThan(0);
    expect(material.vertexShader).toMatch(/gl_Position\.z = gl_Position\.w \* 0\.999999;/);
    // Its dither is computed, not fetched: the dome samples one texture, the sky view.
    expect(material.uniforms).not.toHaveProperty('uDither');
    expect([...material.fragmentShader.matchAll(/\b(?:texture\w*|texelFetch)\((\w+)/g)].map((m) => m[1])).toEqual(['uSkyViewLut']);
  });

  it('dithers its own output only when drawn straight to the canvas (the HDR path dithers in the final pass)', () => {
    const sky = new Sky(look, textures);
    const material = sky.dome.material as ShaderMaterial;
    expect(sky.outputDither).toBe(true);
    expect(material.fragmentShader).toMatch(/#ifdef OUTPUT_DITHER[\s\S]*gl_FragCoord[\s\S]*#endif/);
    const version = material.version;
    sky.setOutputDither(false);
    expect(sky.outputDither).toBe(false);
    expect(material.defines).not.toHaveProperty('OUTPUT_DITHER');
    expect(material.version).toBeGreaterThan(version);
    // Setting it again changes nothing (no recompile).
    const settled = material.version;
    sky.setOutputDither(false);
    expect(material.version).toBe(settled);
    sky.setOutputDither(true);
    expect(sky.outputDither).toBe(true);
  });

  it('is one triangle over the whole view, and its clouds’ strips snug, only when drawn straight to the canvas (#327)', () => {
    const sky = new Sky(look, textures);
    const { geometry } = sky.dome;
    const position = geometry.getAttribute('position');
    const drawn = (): number[][] => Array.from({ length: geometry.drawRange.count }, (_, k) => geometry.index!.getX(geometry.drawRange.start + k)).map((v) => [position.getX(v), position.getY(v), position.getZ(v)]);
    const [a, b, c] = drawn() as [number[], number[], number[]];
    expect(geometry.drawRange.count).toBe(3);
    // Every corner of the canvas lies in it, on the inner side of each edge.
    const side = (p: number[], q: number[], x: number, y: number): number => (q[0]! - p[0]!) * (y - p[1]!) - (q[1]! - p[1]!) * (x - p[0]!);
    for (const x of [-1, 1]) for (const y of [-1, 1]) {
      const sides = [side(a, b, x, y), side(b, c, x, y), side(c, a, x, y)].map(Math.sign);
      expect(new Set(sides.filter((s) => s !== 0)).size, `${x} ${y}`).toBe(1);
    }
    const trim = sky.clouds.material.uniforms.uTrim!;
    const snug = trim.value as Float32Array;
    sky.setOutputDither(false);
    // The sphere alone: the triangle's corners are none of its.
    const corners = drawn();
    expect(corners.length).toBe(geometry.index!.count - 3);
    for (const p of corners) expect(Math.hypot(...p)).toBeCloseTo(SKY_RADIUS_M, 0);
    expect(trim.value).not.toBe(snug);
    sky.setOutputDither(true);
    expect(geometry.drawRange.count).toBe(3);
    expect(trim.value).toBe(snug);
  });

  it('draws the clouds in view at once, from one atlas, behind all else that is transparent', () => {
    const sky = new Sky(look, textures);
    const { clouds } = sky;
    const m = clouds.material;
    expect(clouds.geometry).toBeInstanceOf(InstancedBufferGeometry);
    const camera = new PerspectiveCamera(50, 16 / 9);
    sky.update(0, camera, 0);
    const all = new CloudField(1).count;
    expect(clouds.geometry.instanceCount).toBeGreaterThan(0);
    expect(clouds.geometry.instanceCount).toBeLessThan(all / 2);
    // Looking at the floor, none.
    camera.rotation.x = -Math.PI / 3;
    camera.updateMatrixWorld();
    sky.update(0, camera, 0);
    expect(clouds.geometry.instanceCount).toBe(0);
    expect(clouds.frustumCulled).toBe(false);
    expect(clouds.renderOrder).toBeLessThan(0);
    expect(m.transparent).toBe(true);
    expect(m.depthWrite).toBe(false);
    // The look's and the atmosphere's uniforms, shared: a new hour reaches them.
    for (const name of ['uSunDir', 'uCloudSun', 'uCloudShade', 'uCloudDeep', 'uCloudEdge', 'uCloudLit', 'uCloudTop', 'uCloudHaze', 'uSkyViewLut', 'uOvercast'])
      expect(m.uniforms[name], name).toBe(look.uniforms[name]);
    expect(m.vertexShader).toMatch(/gl_Position\.z = gl_Position\.w \* 0\.9{5,};/);
    // Each pixel reads one texture, once.
    expect([...m.fragmentShader.matchAll(/\b(?:texture\w*|texelFetch|skyView)\((\w+)/g)].map((x) => x[1])).toEqual(['uClouds']);
  });

  it('mixes the two painted lights before it cuts the mix into light and shade, so half way is one cloud', () => {
    const shader = new Sky(look, textures).clouds.material.fragmentShader;
    const mixed = shader.indexOf('mix(t.g, t.r, uCloudSun)');
    expect(mixed).toBeGreaterThan(0);
    expect(shader.indexOf('uCloudEdge, eased(', mixed)).toBeGreaterThan(mixed);
    // The lights are read nowhere else.
    expect(shader.match(/\bt\.[rg]\b/g)).toHaveLength(2);
  });

  it('captures the clouds all round, and puts those in view back', () => {
    const sky = new Sky(look, textures);
    sky.update(0, new PerspectiveCamera(), 0);
    const round = sky.object.children.find((o) => o.name === 'clouds-round') as Mesh<InstancedBufferGeometry>;
    expect(round.geometry.instanceCount).toBe(new CloudField(1).common);
    expect(round.material).toBe(sky.clouds.material);
    const drawn: boolean[][] = [];
    const renderer = { render: () => drawn.push([sky.clouds.visible, round.visible]) } as unknown as WebGLRenderer;
    sky.capture(renderer, new PerspectiveCamera());
    expect(drawn).toEqual([[false, true]]);
    expect([sky.clouds.visible, round.visible]).toEqual([true, false]);
    // Its buffers are its own, so they can go without those of the clouds in view.
    const freed: unknown[] = [];
    for (const { geometry } of [sky.clouds, round]) geometry.addEventListener('dispose', () => freed.push(geometry));
    sky.freeCapture();
    expect(freed).toEqual([round.geometry]);
    for (const name of Object.keys(round.geometry.attributes)) expect(round.geometry.getAttribute(name), name).not.toBe(sky.clouds.geometry.getAttribute(name));
    expect(round.geometry.index === null || round.geometry.index !== sky.clouds.geometry.index).toBe(true);
  });

  it('has of heaps and high streaks what the hour has: none of a season’s streaks in summer, and what comes is sent to the GPU as it comes (#363)', () => {
    const own = createLook(GOLDEN_HOUR);
    const sky = new Sky(own, textures);
    const camera = new PerspectiveCamera(50, 16 / 9);
    const round = sky.object.children.find((o) => o.name === 'clouds-round') as Mesh<InstancedBufferGeometry>;
    const { common, count } = new CloudField(1);
    const sent = (): number => (round.geometry.getAttribute('aPlace') as InstancedBufferAttribute).version;
    const kinds = (): Set<string> => new Set(sky.billboards().map((c) => c.kind));
    const all = { ...GOLDEN_HOUR, cloudHeaps: 0, cloudStreaks: 0.5, cloudLift: 2, cloudSoft: 0.4, cloudSlant: 0.1 };
    sky.update(0, camera, 0);
    expect(round.geometry.instanceCount).toBe(common);
    expect(kinds()).toEqual(new Set(['tower', 'bank', 'wisp', 'streak']));
    let last = sent();
    // A season's light is made as it is put in force, before any frame of it: from its own clouds.
    applyPalette(own, all);
    sky.capture({ render: () => undefined } as unknown as WebGLRenderer, camera);
    expect(round.geometry.instanceCount).toBe(count);
    expect(sent()).toBeGreaterThan(last);
    applyPalette(own, GOLDEN_HOUR);
    sky.update(0, camera, 0);
    last = sent();
    for (const [hour, instances, here] of [[all, count, ['streak', 'wisp']], [GOLDEN_HOUR, common, ['bank', 'streak', 'tower', 'wisp']]] as const) {
      applyPalette(own, hour);
      expect([own.uniforms.uCloudHeaps.value, own.uniforms.uCloudWisps.value, ...own.uniforms.uCloudStreaks.value]).toEqual([hour.cloudHeaps, hour.cloudWisps, hour.cloudStreaks, hour.cloudLift, hour.cloudSoft, hour.cloudSlant]);
      sky.update(0, camera, 0);
      expect(round.geometry.instanceCount).toBe(instances);
      expect([...kinds()].sort()).toEqual(here);
      expect(sent()).toBeGreaterThan(last);
      last = sent();
      // Nothing of it is written again while it stays.
      sky.update(0, camera, 0);
      expect(sent()).toBe(last);
    }
  });

  it('has the clouds all round, for the light and the glass, go by the season in the shader as the field has those in view (#363)', () => {
    const { vertexShader } = new Sky(look, textures).clouds.material;
    // The pool holds a heap and a streak whether or not the season has any: neither is drawn of what it has none.
    expect(vertexShader).toMatch(/if \(\(soft < 0\.5 && uCloudHeaps <= 0\.0\) \|\| \(streaks && uCloudStreaks\.x <= aLook\.x\)\) \{\s*gl_Position = vec4\(2\.0\);\s*return;/);
    expect(vertexShader).toContain(`bool streaks = aPlace.w > ${SKY_LANES.length - STREAK_LANES.length - 0.5};`);
    // All that is thin lies higher, a streak rises (cloudField.ts, slantOf), and one comes as the water has it (thinThere).
    expect(vertexShader).toContain('if (soft > 0.5 && !rain) up += uCloudStreaks.y;');
    expect(vertexShader).toContain(`up += uCloudStreaks.w * (1.0 + ${STREAK_FAN} * sin(7.0 * aPlace.x)) * (at.x - 0.5) * size.x;`);
    expect(vertexShader).toContain(`smoothstep(aLook.x, aLook.x + ${STREAK_COMES_OVER}, uCloudStreaks.x)`);
    // The largest have so few corners that one of them might pass the sun or the moon by: where it is nearest there is nothing of it left.
    const widest = Math.max(...STREAK_LANES.map((lane) => lane.scale[1])) * STREAK_STRETCH * Math.max(...CLOUD_TILES.filter((t) => t.kind === 'streak').map((t) => t.width / CLOUD_TEXELS_PER_DEG));
    const tallest = (widest / STREAK_STRETCH) * (8 / 21);
    expect(Math.hypot(widest / CLOUD_COLUMNS / 2, tallest / 3 / 2)).toBeLessThan(STREAK_SUN_FADE_DEG[1]);
    expect(vertexShader).toMatch(/uCloudStreaks\.x\) \* \(1\.0 - smoothstep\([\d.]+, [\d.]+, toSun\) \* uDiscOut\);/);

    // And low over the hills the air takes less of a streak than of the rest.
    const { fragmentShader } = new Sky(look, textures).clouds.material;
    expect(fragmentShader).toContain(`max((streaks ? ${CLOUD_HAZE.streaks} : ${CLOUD_HAZE.most}) *`);
  });

  it('is captured under the scene’s lights, for the scene’s own programs, and draws no shadow map', () => {
    const lights = new Group();
    const sky = new Sky(look, textures, { lights });
    const scene = new Group().add(sky.object, lights);
    const drawn: { children: Object3D[]; shadows: boolean }[] = [];
    const shadowMap = { autoUpdate: true };
    const renderer = { shadowMap, render: (root: Object3D) => drawn.push({ children: [...root.children], shadows: shadowMap.autoUpdate }) } as unknown as WebGLRenderer;
    sky.capture(renderer, new PerspectiveCamera());
    expect(drawn).toEqual([{ children: [sky.object, lights], shadows: false }]);
    expect(shadowMap.autoUpdate).toBe(true);
    expect([sky.object.parent, lights.parent]).toEqual([scene, scene]);
  });

  it('sinks towers and banks clear of the sun, as the field reckons it, and cuts no hole: only what is thin fades', () => {
    const { vertexShader } = new Sky(look, textures).clouds.material;
    expect(vertexShader).toMatch(/if \(soft < 0\.5\) \{/);
    expect(vertexShader).toContain(`bottom + size.y + ${CLOUD_SUN_CLEARANCE_DEG} - sun`);
    // As far as it has sunk, it pales into the bright air there.
    expect(vertexShader).toContain(`haze = max(haze, ${CLOUD_SUN_HAZE} * near)`);
    const fade = vertexShader.match(/1\.0 - soft \* smoothstep\(([\d.]+), ([\d.]+), toSun\)/);
    expect(fade, 'the fade of what is thin').toBeTruthy();
    // Gone before the disc, and over a wide ring.
    expect(Math.acos(Number(fade![2])) / DEG).toBeGreaterThan(SUN_DISC_RADIUS_DEG);
    expect(Math.acos(Number(fade![1])) / DEG).toBeGreaterThan(3 * SUN_DISC_RADIUS_DEG);
  });

  it('stands its clouds beyond the farthest ridge and inside the dome', () => {
    expect(CLOUD_DISTANCE_M).toBeGreaterThan(Math.max(...RIDGE_LAYERS.map((l) => l.depth)) + 500);
    expect(CLOUD_DISTANCE_M).toBeLessThan(SKY_RADIUS_M);
  });

  it('follows the camera to its world position when it rides inside a moving rig', () => {
    const sky = new Sky(look, textures);
    const rig = new Group();
    rig.position.set(0, 2.3, 0);
    rig.rotation.x = 0.01;
    const camera = new PerspectiveCamera();
    camera.position.set(0, 1.3, 0);
    rig.add(camera);
    sky.update(1 / 60, camera, 0);
    rig.updateMatrixWorld(true);
    const world = camera.getWorldPosition(new Vector3());
    expect(sky.object.position.distanceTo(world)).toBeLessThan(1e-12);
    expect(sky.object.position.y).toBeGreaterThan(3.5);
  });

  it('slides the clouds past with the distance ridden and, standing, with the wind', () => {
    const sky = new Sky(look, textures, { seed: 7 });
    const camera = new PerspectiveCamera();
    camera.position.set(12, 3, -40);
    sky.update(0, camera, 500);
    const tower = (): number => {
      const c = sky.billboards().filter((b) => b.kind === 'tower').sort((a, b) => a.centre.z - b.centre.z)[0]!.centre.sub(camera.position);
      return Math.atan2(c.x, -c.z) / DEG;
    };
    const start = tower();
    sky.update(0, camera, 500);
    expect(tower()).toBe(start);
    sky.update(0, camera, 1500);
    const ridden = tower();
    expect(ridden).toBeGreaterThan(start + 1);
    expect(ridden).toBeLessThan(start + 5);
    sky.update(60, camera, 1500);
    expect(tower()).toBeGreaterThan(ridden);
    expect(sky.object.position.toArray()).toEqual([12, 3, -40]);
  });
});
