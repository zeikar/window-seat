import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  ExtrudeGeometry,
  FrontSide,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  ShaderMaterial,
  Shape,
  Sphere,
  Vector3,
} from 'three';
import {
  CHUNK_LENGTH,
  CUTTING,
  FIELD_TILE_M,
  GRASS_CREEP_M,
  GROUND_TILE_M,
  HILL_WOODS,
  LEAF_STANDS,
  MIDDLE_BAND_MIN,
  PORTAL_FACE_LATERAL,
  PORTAL_FACE_RISE,
  PORTAL_FACE_TOP,
  RIDGE_WOODS,
  TRACK_BED_HEIGHT,
  TUNNEL_HILL_CREST,
  TUNNEL_HILL_FLANK_RUN,
  TUNNEL_HILL_FLANK_START_M,
  TUNNEL_HILL_OUTER,
  TUNNEL_HILL_SINK_M,
  TUNNEL_HILL_VARIATION,
  TUNNEL_JOINT_M,
  TUNNEL_LAMP_GLOW_M,
  TUNNEL_LAMP_SIZE,
  TUNNEL_LAMP_SPACING_M,
  TUNNEL_PORTAL_DEPTH_M,
  TUNNEL_WALL_LATERAL,
} from '../config';
import { TUNNEL } from '../palette';
import type { ChunkDescription } from '../world/generate';
import {
  portalFaceTop,
  TUNNEL_ARCH_CENTRE,
  TUNNEL_HILL_INNER,
  TUNNEL_HILL_REACH,
  tunnelSection,
  type TunnelPortal,
} from '../world/tunnel';
import { emptyCaster, type FeatureLayer, type LayerContext, type LayerFactory, type LayerKind } from './ChunkBuilder';
import { AERIAL_GLSL } from './atmosphere/aerial';
import { CuttingBanks } from './cuttingMesh';
import { createGlowMaterial } from './lampGlow';
import { receiveShadows, SHADOW_FRAGMENT_GLSL, SHADOW_VERTEX_GLSL } from './light/shadows';
import { INK_LEVELS } from './post/edges';
import { WET_GLSL } from './rain/wet';
import { SNOW_GLSL } from './snow';
import { CELL_HASH_GLSL, CREEP_GLSL } from './relief';
import { createOutline, createOutlineMaterial, LOOK_UNIFORMS_GLSL, RAMP_GLSL, TREE_GREENS } from './surface';
import { skyColorUniforms, TREETOPS_DEFINES, TREETOPS_GLSL, treetopUniforms } from './worldMaterials';

/*
 * Tunnels in the near and middle bands (world/tunnel.ts has the data):
 *
 * - near: the lining beside the window (side wall and arch, unlit: a dark wall with its joints),
 *   the lamps on it and the banded pools of light they cast, and the portal faces;
 * - middle: the wooded hill over each tunnel, shaped on the GPU from its few numbers, held back beside
 *   the portal by a wing wall of the portal's stone, which one program draws on both. It draws the
 *   banks of the cuttings in the woods too (render/cuttingMesh.ts), in a mesh of their own.
 *
 * Every mesh is an InstancedMesh over geometry the kind shares, so a slot holds no geometry of
 * its own and a tunnel coming into view uploads nothing new. Nothing here runs per frame.
 */

/** Most tunnel parts, lamps, portals and hills one chunk can hold. */
export const MAX_TUNNEL_WALLS = 2;
export const MAX_TUNNEL_LAMPS = Math.ceil(CHUNK_LENGTH / TUNNEL_LAMP_SPACING_M) + 1;
export const MAX_TUNNEL_PORTALS = 4;
export const MAX_TUNNEL_HILLS = 3;

/** A GLSL float literal. */
function f(n: number): string {
  return Number.isInteger(n) ? `${n}.0` : `${n}`;
}

const scratch = new Matrix4();

/** Show the first `count` instances of a mesh, hiding it when there are none. */
function showInstances(mesh: InstancedMesh, count: number, bounds = true): void {
  mesh.count = count;
  mesh.visible = count > 0;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  if (count > 0 && bounds) mesh.computeBoundingSphere();
}

// The lining: unlit, a dark wall with a deeper foot and arch, and the joints between its rings.

const WALL_VERTEX = /* glsl */ `
varying float vX;
varying float vY;

void main() {
  vec4 local = instanceMatrix * vec4(position, 1.0);
  vX = local.x;
  vY = local.y;
  gl_Position = projectionMatrix * modelViewMatrix * local;
}
`;

const WALL_FRAGMENT = /* glsl */ `
uniform vec3 uWall;
uniform vec3 uWallLow;
uniform vec3 uArch;
uniform vec3 uJoint;
varying float vX;
varying float vY;

void main() {
  vec3 c = mix(uWallLow, uWall, smoothstep(${f(TRACK_BED_HEIGHT + 0.5)}, ${f(TRACK_BED_HEIGHT + 0.9)}, vY));
  c = mix(c, uArch, smoothstep(${f(TUNNEL_ARCH_CENTRE - 0.2)}, ${f(TUNNEL_ARCH_CENTRE + 0.8)}, vY));
  // Faint streaks down the concrete, a few per metre, so the wall's movement reads between lamps.
  // (The lining fills the window, so their lightness is a square's fraction and not a sine's.)
  float cell = floor(vX * 1.7);
  float streak = fract(cell * (cell * 0.1373 + 0.7549));
  c *= 0.92 + 0.12 * streak;
  // The joints between the lining's rings (chunk-local x: they run on across chunk edges).
  float d = abs(fract(vX / ${f(TUNNEL_JOINT_M)} + 0.5) - 0.5) * ${f(TUNNEL_JOINT_M)};
  float w = fwidth(vX);
  c = mix(c, uJoint, 1.0 - smoothstep(0.04, 0.04 + 1.5 * w, d));
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// A lamp's fitting: unlit, a bright core that dims a little towards the edge of its cover, in a dim housing.

const LAMP_VERTEX = /* glsl */ `
varying vec2 vUv;
varying float vFront;

void main() {
  vUv = uv;
  vFront = normal.z;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`;

const LAMP_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
varying vec2 vUv;
varying float vFront;

void main() {
  // How far in from the edge of the cover, its front, which alone glows (m).
  vec2 d = (0.5 - abs(vUv - 0.5)) * vec2(${f(TUNNEL_LAMP_SIZE[0])}, ${f(TUNNEL_LAMP_SIZE[1])});
  float inset = vFront > 0.5 ? min(d.x, d.y) : 0.0;
  float level = mix(0.3, 0.8, smoothstep(0.004, 0.018, inset)) + 0.2 * smoothstep(0.018, 0.07, inset);
  gl_FragColor = vec4(uColor * level, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// A lamp's pool of light: brightest at the lamp and fading evenly to nothing at the disc's edge, on rough
// concrete, whose grain also keeps so soft a slope from showing the display's steps as rings.

/** The lining's inner face: the cross-section (tunnelSection) swept along x from 0 to 1, scaled per part. */
function wallGeometry(): BufferGeometry {
  const section = tunnelSection();
  const positions: number[] = [];
  for (const x of [0, 1]) for (const [lateral, height] of section) positions.push(x, height, -lateral);
  const n = section.length;
  const index: number[] = [];
  // Wound to face the track (+z), where the window looks from.
  for (let i = 0; i + 1 < n; i++) index.push(i, n + i + 1, i + 1, i, n + i, n + i + 1);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

/**
 * A portal face across the cutting, in the plane x = 0 (lateral along -z): from the arch's
 * opening out to PORTAL_FACE_LATERAL, below the ground up to its top (portalFaceTop).
 */
function portalGeometry(side: TunnelPortal['side']): BufferGeometry {
  const r = TUNNEL_WALL_LATERAL;
  const c = TUNNEL_ARCH_CENTRE;
  const shape = new Shape();
  shape.moveTo(0, portalFaceTop(0));
  shape.lineTo(0, c + r);
  shape.absarc(0, c, r, Math.PI / 2, 0, true);
  shape.lineTo(r, -TUNNEL_HILL_SINK_M);
  shape.lineTo(PORTAL_FACE_LATERAL, -TUNNEL_HILL_SINK_M);
  shape.lineTo(PORTAL_FACE_LATERAL, portalFaceTop(PORTAL_FACE_LATERAL));
  shape.lineTo(TUNNEL_HILL_INNER, portalFaceTop(TUNNEL_HILL_INNER));
  shape.lineTo(0, portalFaceTop(0));
  // A slab TUNNEL_PORTAL_DEPTH_M thick, so its edges take an outline, standing out of the tunnel
  // from the portal: before an entrance, after an exit (the lining starts at the portal).
  const g = new ExtrudeGeometry(shape, { depth: TUNNEL_PORTAL_DEPTH_M, bevelEnabled: false, curveSegments: 12 });
  if (side === 'entrance') g.translate(0, 0, -TUNNEL_PORTAL_DEPTH_M);
  // Shape x (lateral) → −z, shape y → height, the slab's depth → along the line.
  g.rotateY(Math.PI / 2);
  // As the hill's shader reads it, which draws it (HILL_VERTEX): its normal, and that it is no part of a hill.
  const normal = g.getAttribute('normal');
  const along = new Float32Array(normal.count * 2);
  for (let v = 0; v < normal.count; v++) along.set([normal.getX(v) + (normal.getZ(v) < 0 ? 4 : 0), normal.getY(v)], v * 2);
  g.setAttribute('aAlong', new BufferAttribute(along, 2));
  g.setAttribute('aLateral', new BufferAttribute(new Float32Array(normal.count).fill(-1), 1));
  g.computeBoundingSphere();
  return g;
}

interface NearKit {
  readonly wallGeometry: BufferGeometry;
  readonly lampGeometry: BufferGeometry;
  readonly glowGeometry: BufferGeometry;
  readonly entranceGeometry: BufferGeometry;
  readonly exitGeometry: BufferGeometry;
  readonly wallMaterial: ShaderMaterial;
  readonly lampMaterial: ShaderMaterial;
  readonly glowMaterial: ShaderMaterial;
  readonly portalMaterial: ShaderMaterial;
  readonly portalDepthMaterial: ShaderMaterial;
  readonly portalOutlineMaterial: ShaderMaterial;
}

function nearKit(context: LayerContext): NearKit {
  const [along, up, out] = TUNNEL_LAMP_SIZE;
  const [glowAlong, glowUp] = TUNNEL_LAMP_GLOW_M;
  return {
    wallGeometry: wallGeometry(),
    lampGeometry: new BoxGeometry(along, up, out),
    // A disc and not a quad, whose corners would be shaded for nothing.
    glowGeometry: new CircleGeometry(1, 12).scale(glowAlong, glowUp, 1),
    entranceGeometry: portalGeometry('entrance'),
    exitGeometry: portalGeometry('exit'),
    wallMaterial: new ShaderMaterial({
      name: 'tunnel-wall',
      uniforms: {
        uWall: { value: new Color(TUNNEL.wall) },
        uWallLow: { value: new Color(TUNNEL.wallLow) },
        uArch: { value: new Color(TUNNEL.arch) },
        uJoint: { value: new Color(TUNNEL.joint) },
      },
      vertexShader: WALL_VERTEX,
      fragmentShader: WALL_FRAGMENT,
    }),
    lampMaterial: new ShaderMaterial({
      name: 'tunnel-lamp',
      uniforms: { uColor: { value: new Color(TUNNEL.lamp) } },
      vertexShader: LAMP_VERTEX,
      fragmentShader: LAMP_FRAGMENT,
    }),
    glowMaterial: createGlowMaterial(context.look, TUNNEL.lampGlow, { blending: AdditiveBlending }),
    portalMaterial: hillMaterial(context),
    portalDepthMaterial: hillDepthMaterial('tunnel-portal-depth'),
    portalOutlineMaterial: createOutlineMaterial(context.look, TUNNEL.portal, { large: true }),
  };
}

/** A portal's face, in the hill's programs, scene and shadow: they are made for instances with a colour, unread here. */
function portalMesh(kit: NearKit, geometry: BufferGeometry, count: number): InstancedMesh {
  const mesh = new InstancedMesh(geometry, kit.portalMaterial, count);
  mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(count * 3), 3);
  mesh.customDepthMaterial = kit.portalDepthMaterial;
  return mesh;
}

/** World.updates a kind's primer lasts: the first frame is drawn between the first and the second. */
const PRIME_UPDATES = 3;

/**
 * Keeps one slot's meshes drawn (with no instances, never culled) for the kind's first frames,
 * so their geometries are uploaded at the start and not when the ride first reaches a tunnel:
 * the renderer's resources stay level wherever the ride goes. Then (after PRIME_UPDATES World
 * updates) they are drawn only while they hold instances, culled as before.
 */
class Primer {
  private readonly meshes: InstancedMesh[] = [];
  private readonly culled: boolean[] = [];
  private claimed = false;
  private updates = 0;

  /** The first slot's meshes are primed (returns whether they were); later slots' are not. */
  claim(meshes: readonly InstancedMesh[]): boolean {
    if (this.claimed) return false;
    this.claimed = true;
    for (const mesh of meshes) {
      this.meshes.push(mesh);
      this.culled.push(mesh.frustumCulled);
      mesh.frustumCulled = false;
    }
    this.hold();
    return true;
  }

  /** While priming, keep the primed meshes drawn whatever they hold (after each build). */
  hold(): void {
    for (const mesh of this.meshes) mesh.visible = true;
  }

  /** Once per World.update (the kind's LayerFactory.update): ends the priming in time. */
  update(): void {
    if (this.meshes.length === 0 || ++this.updates < PRIME_UPDATES) return;
    this.meshes.forEach((mesh, i) => {
      mesh.frustumCulled = this.culled[i] ?? true;
      mesh.visible = mesh.count > 0;
    });
    this.meshes.length = 0;
  }
}

/** An instanced mesh's outline (sharing its instances), named after it. */
function outlined(mesh: InstancedMesh, material: ShaderMaterial): InstancedMesh {
  const outline = createOutline(mesh, material) as InstancedMesh;
  outline.name = `${mesh.name}-outline`;
  return outline;
}

/** One near slot's tunnels: the lining, the lamps with their pools of light, and the portal faces. */
class TunnelNearLayer implements FeatureLayer<ChunkDescription> {
  readonly object = new Group();
  readonly walls: InstancedMesh;
  readonly lamps: InstancedMesh;
  readonly glows: InstancedMesh;
  /** The portal faces, entrances then exits, each with its outline. */
  readonly portals: readonly [InstancedMesh, InstancedMesh];
  readonly portalOutlines: readonly [InstancedMesh, InstancedMesh];
  private readonly primer: Primer | null;

  constructor(kit: NearKit, primer: Primer) {
    this.object.name = 'tunnel-near';
    this.walls = new InstancedMesh(kit.wallGeometry, kit.wallMaterial, MAX_TUNNEL_WALLS);
    this.walls.name = 'tunnel-walls';
    this.lamps = new InstancedMesh(kit.lampGeometry, kit.lampMaterial, MAX_TUNNEL_LAMPS);
    this.lamps.name = 'tunnel-lamps';
    this.glows = new InstancedMesh(kit.glowGeometry, kit.glowMaterial, MAX_TUNNEL_LAMPS);
    this.glows.name = 'tunnel-lamp-glows';
    const portal = (geometry: BufferGeometry, side: TunnelPortal['side']): InstancedMesh => {
      const mesh = portalMesh(kit, geometry, MAX_TUNNEL_PORTALS);
      mesh.name = `tunnel-portals-${side}`;
      return mesh;
    };
    this.portals = [portal(kit.entranceGeometry, 'entrance'), portal(kit.exitGeometry, 'exit')];
    this.portalOutlines = [outlined(this.portals[0], kit.portalOutlineMaterial), outlined(this.portals[1], kit.portalOutlineMaterial)];
    this.object.add(this.walls, ...this.portals, ...this.portalOutlines, this.lamps, this.glows);
    const meshes = [this.walls, this.lamps, this.glows, ...this.portals, ...this.portalOutlines];
    for (const mesh of meshes) showInstances(mesh, 0);
    this.primer = primer.claim(meshes) ? primer : null;
  }

  build(chunk: ChunkDescription): void {
    const near = chunk.near;
    let n = 0;
    for (const w of near.tunnelWalls) {
      if (n >= MAX_TUNNEL_WALLS) break;
      if (w.x1 <= w.x0) continue;
      scratch.makeScale(w.x1 - w.x0, 1, 1).setPosition(w.x0, 0, 0);
      this.walls.setMatrixAt(n++, scratch);
    }
    showInstances(this.walls, n);

    n = 0;
    for (const lamp of near.tunnelLamps) {
      if (n >= MAX_TUNNEL_LAMPS) break;
      scratch.makeTranslation(lamp.x, lamp.height, -lamp.lateral);
      this.lamps.setMatrixAt(n, scratch);
      // The pool of light lies on the wall's face, just in front of it.
      scratch.makeTranslation(lamp.x, lamp.height, -(TUNNEL_WALL_LATERAL - 0.01));
      this.glows.setMatrixAt(n++, scratch);
    }
    showInstances(this.lamps, n);
    showInstances(this.glows, n);

    let entrances = 0;
    let exits = 0;
    for (const portal of near.tunnelPortals) {
      scratch.makeTranslation(portal.x, 0, 0);
      if (portal.side === 'entrance' && entrances < MAX_TUNNEL_PORTALS) this.portals[0].setMatrixAt(entrances++, scratch);
      if (portal.side === 'exit' && exits < MAX_TUNNEL_PORTALS) this.portals[1].setMatrixAt(exits++, scratch);
    }
    showInstances(this.portals[0], entrances);
    showInstances(this.portalOutlines[0], entrances);
    showInstances(this.portals[1], exits);
    showInstances(this.portalOutlines[1], exits);
    this.primer?.hold();
  }

  dispose(): void {
    // The geometries and materials belong to the kind; the instance buffers are the slot's.
    this.walls.dispose();
    this.lamps.dispose();
    this.glows.dispose();
    for (const mesh of [...this.portals, ...this.portalOutlines]) mesh.dispose();
  }
}

/** Near band: every tunnel's lining, lamps and portal faces. */
export const tunnelNearLayer: LayerKind<ChunkDescription> = {
  name: 'tunnel-near',
  setup(context: LayerContext): LayerFactory<ChunkDescription> {
    const kit = nearKit(context);
    const primer = new Primer();
    return {
      create: () => new TunnelNearLayer(kit, primer),
      casters: [emptyCaster(portalMesh(kit, kit.entranceGeometry, 1))],
      update: () => primer.update(),
      dispose() {
        for (const value of Object.values(kit)) (value as { dispose(): void }).dispose();
      },
    };
  },
};

// The hill: one instance per tunnel, its shape computed in the vertex shader from the tunnel's
// start (the instance's translation) and its length, crest and phase (the instance colour),
// clipped to the chunk. HILL_GLSL mirrors world/tunnel.ts, tunnelHillHeight.

const HILL_GLSL = /* glsl */ `
float smooth01(float t) {
  t = clamp(t, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

float faceTop(float l) {
  return ${f(PORTAL_FACE_TOP)} + max(0.0, min(l, ${f(PORTAL_FACE_LATERAL)}) - ${f(TUNNEL_HILL_INNER)}) * ${f(PORTAL_FACE_RISE)};
}

float hillReach(float l) {
  return l > ${f(PORTAL_FACE_LATERAL)} ? ${f(TUNNEL_HILL_FLANK_START_M)} + (l - ${f(PORTAL_FACE_LATERAL)}) * ${f(TUNNEL_HILL_FLANK_RUN)} : 0.0;
}

float hillHeight(float len, float peak, float phase, float u, float l) {
  if (l < ${f(TUNNEL_HILL_INNER + 0.005)}) return -${f(TUNNEL_HILL_SINK_M)};
  float over = max(max(-u, u - len), 0.0);
  float reach = hillReach(l);
  float e = over <= 0.0 ? 1.0 : (reach <= 0.0 ? 0.0 : 1.0 - over / reach);
  float envelope = smooth01(e);
  float crest = peak * (1.0 + ${f(TUNNEL_HILL_VARIATION)} * sin(u * 0.013 + phase) * cos(u * 0.031 + 1.7 * phase));
  float edge = faceTop(${f(PORTAL_FACE_LATERAL)});
  float p;
  if (l <= ${f(PORTAL_FACE_LATERAL)}) {
    p = faceTop(l);
  } else if (l <= ${f(TUNNEL_HILL_CREST)}) {
    p = edge + (crest - edge) * smooth01((l - ${f(PORTAL_FACE_LATERAL)}) / ${f(TUNNEL_HILL_CREST - PORTAL_FACE_LATERAL)});
  } else {
    float fall = smooth01((l - ${f(TUNNEL_HILL_CREST)}) / ${f(TUNNEL_HILL_OUTER - TUNNEL_HILL_CREST)});
    p = (crest + ${f(TUNNEL_HILL_SINK_M)}) * (1.0 - fall) - ${f(TUNNEL_HILL_SINK_M)};
  }
  return envelope * (p + ${f(TUNNEL_HILL_SINK_M)}) - ${f(TUNNEL_HILL_SINK_M)};
}
`;

// The stone facing's courses and blocks (m), and the coping along its top.
const STONE = { courseM: 0.62, blockM: 1.15, copingM: 0.42 } as const;

/** Rows of the hill's grid at a face's edge (m): the facing's top on the face's plane, the same just behind it, and there again the slope it holds back. */
const WALL_ROW = PORTAL_FACE_LATERAL + 0.01;
const SLOPE_ROW = PORTAL_FACE_LATERAL + 0.02;

const HILL_VERTEX = /* glsl */ `
attribute vec2 aAlong;
attribute float aLateral;
varying vec3 vNormalW;
varying vec3 vViewPos;
varying vec3 vOnHill;
#ifdef WOODED_HILL
uniform vec3 uSunDir;
flat varying vec3 vKey;
// Where it is stone (1), its place on the face (along it, up it), and how far in from its edge (m).
varying float vStone;
varying vec3 vFace;
// How far in from the nearer end of its cutting (m); far in, on a hill.
varying float vIn;
${SHADOW_VERTEX_GLSL}
#endif
${HILL_GLSL}

void main() {
  #ifdef WOODED_HILL
    // The sun's side as the trees' cards take it (render/vegetation/treeCards.ts).
    vKey = normalize(vec3(uSunDir.x, uSunDir.y + 0.3, max(uSunDir.z, 0.18)));
    vKey.x *= modelMatrix[0].x;
    vIn = 1000.0;
    if (aLateral < -1.5) {
      // A cutting's bank (render/cuttingMesh.ts), written out: its normal, how far under its coping where it is stone, else its shade.
      vec4 seen = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      vViewPos = seen.xyz;
      gl_Position = projectionMatrix * seen;
      vNormalW = mat3(modelMatrix) * vec3(aAlong, sqrt(max(1.0 - dot(aAlong, aAlong), 0.0)));
      vStone = aLateral < -9.0 ? 2.0 : 0.0;
      vIn = normal.x;
      sunShadowVertex((modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz, vNormalW, -seen.z);
      vOnHill = vec3(position.xy, -position.z);
      vFace = vec3(position.xy, vStone > 0.5 ? -10.0 - aLateral : aLateral + 2.0);
      return;
    }
  #endif
  if (aLateral < 0.0) {
    // A portal's face (portalGeometry).
    vec4 at = instanceMatrix * vec4(position, 1.0);
    #ifndef WOODED_HILL
      // In a shadow map a cutting's bank goes into the ground before its ragged end: it would shade the grass between its tongues.
      if (aLateral < -1.5) at.y -= 1.0 - smoothstep(${f(CUTTING.end.raggedM)}, ${f(CUTTING.end.raggedM + 3)}, normal.x);
    #endif
    vec4 seen = modelViewMatrix * at;
    vViewPos = seen.xyz;
    gl_Position = projectionMatrix * seen;
    #ifdef WOODED_HILL
      // It is of the same stone. Its normal is in aAlong.
      vec3 n = vec3(aAlong.x > 2.0 ? aAlong.x - 4.0 : aAlong.x, aAlong.y, 0.0);
      n.z = sqrt(max(1.0 - dot(n, n), 0.0)) * (aAlong.x > 2.0 ? -1.0 : 1.0);
      vNormalW = mat3(modelMatrix) * n;
      vOnHill = vec3(position.xy, -position.z);
      vStone = 1.0;
      vFace = vec3(abs(n.x) > 0.5 ? -position.z : position.x, position.y, faceTop(-position.z) - position.y);
    #endif
    return;
  }
  float start = instanceMatrix[3][0];
  float len = instanceColor.x;
  float peak = instanceColor.y;
  float phase = instanceColor.z;
  // A flank column lies its share of the flank's reach at its lateral beyond the portal, so the
  // flank's end follows a column. Clipped to the chunk: columns beyond its ends fold onto them.
  // The flank's columns on the face's edge row stand at the portal, each at the height of its
  // column just beyond: the hill's side, cut sheer beside the portal face (no wedge over it), and faced
  // in stone up to the row behind it.
  bool cut = aAlong.y != 0.0 && abs(aLateral - ${f(PORTAL_FACE_LATERAL)}) < 0.005;
  float l = cut ? ${f(WALL_ROW)} : aLateral;
  float reach = hillReach(l);
  float x = clamp(start + aAlong.x * len + aAlong.y * reach, 0.0, ${f(CHUNK_LENGTH)});
  float u = x - start;
  float h = hillHeight(len, peak, phase, u, l);
  // The slope along the line, taken on the vertex's own side of a portal (the hill drops there).
  float s = (u < 0.0 || (u > 0.5 * len && u <= len)) ? -1.0 : 1.0;
  float d = 0.5;
  float hx = (hillHeight(len, peak, phase, u + s * d, l) - h) / (s * d);
  // Across the line, taken outside the portal face's edge beyond a portal (the flank starts there).
  float lIn = (u < 0.0 || u > len) && l > ${f(PORTAL_FACE_LATERAL)} ? max(l - d, ${f(PORTAL_FACE_LATERAL + 0.001)}) : l - d;
  float hl = (hillHeight(len, peak, phase, u, l + d) - hillHeight(len, peak, phase, u, lIn)) / (l + d - lIn);
  vNormalW = normalize(mat3(modelMatrix) * vec3(-hx, 1.0, hl));
  float px = cut ? clamp(start + aAlong.x * len, 0.0, ${f(CHUNK_LENGTH)}) : x;
  vec4 mv = modelViewMatrix * vec4(px, h, -aLateral, 1.0);
  vViewPos = mv.xyz;
  vOnHill = vec3(px - start, h, l);
  #ifdef WOODED_HILL
    vStone = aLateral > ${f(PORTAL_FACE_LATERAL - 0.005)} && aLateral < ${f(WALL_ROW + 0.005)} && (aAlong.y != 0.0 || aAlong.x == 0.0 || aAlong.x == 1.0) ? 1.0 : 0.0;
    vFace = vec3(px - start, h, cut ? abs(aAlong.y) * reach : 0.0);
    if (vStone > 0.5) vNormalW = mat3(modelMatrix) * vec3(0.0, 0.0, 1.0); // palette-guard: not a colour
  #endif
  gl_Position = projectionMatrix * mv;
}
`;

const HILL_FRAGMENT = /* glsl */ `
${LOOK_UNIFORMS_GLSL}
uniform vec3 uBaseColor;
uniform vec3 uStone;
uniform float uStoneInk;
uniform vec3 uGrassTint;
uniform vec3 uStubble;
uniform vec3 uGrassMid;
uniform vec3 uFieldTint[3];
uniform vec3 uVergeTint[2];
uniform sampler2D uMap;
varying vec3 vNormalW;
varying vec3 vViewPos;
varying float vStone;
varying vec3 vFace;
varying float vIn;
// Its place on the hill: along it from the entrance, up from the field, out from the track (m).
varying vec3 vOnHill;
flat varying vec3 vKey;
${RAMP_GLSL}
${AERIAL_GLSL}
${WET_GLSL}
${SNOW_GLSL}
${CELL_HASH_GLSL}
${CREEP_GLSL}
${TREETOPS_GLSL}
${SHADOW_FRAGMENT_GLSL}

// The facing (#194): courses of dressed stone, each block a tone of its own, under a coping, streaked by
// the rain that runs down it, with moss down from its top and up from its foot.
vec3 stoneFace(vec3 at, out float moss) {
  float px = max(fwidth(at.x), fwidth(at.y));
  float rough = texture2D(uMap, at.xy * vec2(0.31, 0.23)).g;
  float runs = texture2D(uMap, vec2(at.x * 0.27, at.y * 0.022)).g;
  float broad = texture2D(uMap, at.xy * vec2(0.057, 0.071) + 0.37).g;
  bool coping = at.z < ${f(STONE.copingM)};
  float up = at.y / ${f(STONE.courseM)};
  float course = coping ? 97.0 : floor(up);
  float block = at.x / ${f(STONE.blockM)} * (coping ? 0.7 : 1.0) + 0.5 * mod(course, 2.0) + 0.21 * mod(course, 3.0);
  float own = fract(sin(floor(block) * 12.9898 + course * 78.233) * 43758.5453);
  vec2 toJoint = vec2((0.5 - abs(fract(block) - 0.5)) * ${f(STONE.blockM)}, coping ? min(at.z, ${f(STONE.copingM)} - at.z) : (0.5 - abs(fract(up) - 0.5)) * ${f(STONE.courseM)});
  float joint = 1.0 - smoothstep(0.012, 0.05 + px, min(toJoint.x, toJoint.y) + 0.05 * (rough - 0.5));
  vec3 stone = uStone * (coping ? 1.12 : 0.8 + 0.34 * own) * (0.72 + 0.6 * rough);
  stone *= 1.0 - 0.45 * smoothstep(0.35, 0.75, runs) * smoothstep(0.1, 1.4, at.z);
  stone = mix(stone, stone * 0.45, joint * (1.0 - smoothstep(0.12, 0.4, px)));
  moss = smoothstep(0.5, 0.72, 0.75 * broad + 0.35 * rough + 0.32 * exp(-1.3 * at.z) + 0.42 * exp(-1.6 * max(at.y, 0.0)) + 0.12 * joint);
  return stone;
}

// A cutting's old wall (render/cuttingMesh.ts): field stones of all sizes laid as they came, each its own tone and lit
// along its top, dark between, wet in runs from above, and grown over from its top, its foot and its joints.
// at: along the line, up from the ground, and below its top (m). All of it comes round in a chunk's length.
vec3 rubbleFace(vec3 at, out float moss) {
  float grain = texture2D(uMap, at.xy * vec2(0.46, 0.37)).g;
  float broad = texture2D(uMap, at.xy * vec2(0.08, 0.11) + 0.37).g;
  vec2 p = at.xy * vec2(0.92, 1.36) + 0.55 * vec2(broad, grain);
  // The four cells about it: a stone strays from its cell's middle by little enough that no other comes near.
  vec2 cell = floor(p - 0.5);
  float first = 9.0;
  float next = 9.0;
  float own = 0.5;
  float up = 0.0;
  for (int k = 0; k < 4; k++) {
    vec2 c = cell + vec2(float(k & 1), float(k >> 1));
    vec2 at0 = vec2(mod(c.x, ${f(0.92 * CHUNK_LENGTH)}), c.y);
    vec2 h = cellHash(at0);
    vec2 to = p - c - 0.5 - 0.54 * (h - 0.5);
    float d = length(to) - 0.16 * h.x;
    if (d < first) {
      next = first;
      first = d;
      own = fract(h.x * 7.0 + h.y * 3.0);
      up = to.y;
    } else next = min(next, d);
  }
  float px = max(fwidth(at.x), fwidth(at.y));
  float joint = 1.0 - smoothstep(0.05, 0.13 + 1.5 * px, next - first);
  vec3 stone = uStone * (0.4 + 0.24 * own + 0.34 * (grain - 0.4) + 0.2 * smoothstep(0.0, 0.42, up) - 0.13 * smoothstep(0.0, 0.42, -up));
  stone *= mix(vec3(0.86, 0.96, 1.0), vec3(1.08, 1.0, 0.88), fract(own * 5.3)); // palette-guard: not a colour
  float runs = texture2D(uMap, vec2(at.x * 0.37, at.y * 0.03)).g;
  stone *= 1.0 - 0.5 * smoothstep(0.35, 0.7, runs) * smoothstep(0.0, 0.8, at.z);
  stone *= 1.0 - 0.62 * joint;
  moss = smoothstep(0.42, 0.62, 0.62 * broad + 0.3 * grain + 0.62 * exp(-1.7 * at.z) + 0.4 * exp(-1.9 * max(at.y, 0.0)) + 0.16 * joint + 0.16 * smoothstep(0.1, 0.45, up));
  // However thick it grows, the round of a stone here and there comes through.
  moss *= 1.0 - 0.6 * smoothstep(0.16, 0.42, next - first) * smoothstep(0.3, 0.55, own);
  return stone;
}

// The grass painted from above, from the line and from along it, by how the ground turns: on no slope is it drawn out.
// A side is sampled only where it has a share.
vec3 grassAt(vec3 at, vec3 n) {
  vec3 turned = max(abs(n) - 0.3, 0.0);
  turned /= turned.x + turned.y + turned.z;
  vec3 grass = vec3(0.0); // palette-guard: not a colour
  if (turned.y > 0.0) grass += texture2D(uMap, at.xz).rgb * turned.y;
  if (turned.x > 0.0) grass += texture2D(uMap, at.zy).rgb * turned.x;
  if (turned.z > 0.0) grass += texture2D(uMap, at.xy).rgb * turned.z;
  return grass;
}

void main() {
  vec3 n = normalize(vNormalW);
  // At its ends a cutting's bank runs out into the verge (render/worldMaterials.ts): patch by patch it is the same grass, and
  // it stops in tongues ragged with the grain, for under the trees and in their shade the ground beside it is another.
  float grown = 0.0;
  float sunLit = 1.0;
  // The slope as from above, its sheer foot as from the line.
  vec2 lies = n.y < 0.3 ? vOnHill.xy : vOnHill.xz;
  float tuft = vIn < 900.0 ? 1.5 * texture2D(uMap, lies * 0.11).g - 0.75 : 0.0;
  vec3 verge = vec3(0.0); // palette-guard: not a colour
  if (vIn < ${f(CUTTING.end.raggedM + CUTTING.end.greenM)}) {
    vec3 turf = texture2D(uMap, lies * ${f(1 / GROUND_TILE_M)}).rgb * uGrassTint;
    float in0 = vIn - ${f(CUTTING.end.raggedM)} * (0.1 + 0.85 * creep(vOnHill.x + vOnHill.z)) + 4.0 * (turf.g - uGrassMid.g);
    if (in0 < 0.0) discard;
    grown = 1.0 - smoothstep(0.0, ${f(CUTTING.end.greenM)}, in0 - 1.5 - 6.0 * tuft);
    // It lies in the light the level grass does, and in the shadows that fall on that.
    sunLit = mix(1.0, sunShadow(), 1.0 - smoothstep(${f(CUTTING.end.raggedM)}, ${f(CUTTING.end.raggedM + CUTTING.end.greenM)}, vIn));
    n = normalize(mix(n, vec3(0.0, 1.0, 0.0), grown)); // palette-guard: not a colour
    verge = mix(uGrassMid, turf, 0.75) * mix(0.72, 1.04, smoothstep(-0.14, 0.14, tuft)) * mix(uFieldTint[0], uFieldTint[2], 0.45) * mix(uVergeTint[0], uVergeTint[1], 0.5);
  }
  float level = rampLevel(clamp(dot(n, uSunDir), 0.0, 1.0)) * sunLit;
  vec3 light = mix(uShadowTint, uSunColor, level) + uAmbient;
  vec3 lift = (1.0 - level) * uShadowLift * uShadowTint;
  vec3 color = vec3(0.0); // palette-guard: not a colour
  float woods = 0.0;
  float ink = 0.0;
  if (vStone > 0.5) {
    float moss;
    vec3 base = vStone > 1.5 ? rubbleFace(vFace, moss) : stoneFace(vFace, moss);
    // In winter it is thin and brown (render/snow.ts).
    if (uSnow > 0.0) moss *= 0.35;
    if (moss > 0.0) base = mix(base, 0.8 * uBaseColor * uGrassTint * texture2D(uMap, vFace.xy * 0.21).rgb, 0.85 * moss);
    color = mix(base, verge, grown) * light + lift;
    ink = uStoneInk * (1.0 - grown);
  } else if (vFace.z < 0.0) {
    // A cutting's bank: bare wet earth where it is steep, between the moss and the grass.
    float bare = 0.0;
    if (n.y < 0.8) {
      float grain = texture2D(uMap, vOnHill.xy * 0.41).g;
      bare = smoothstep(0.42, 0.62, texture2D(uMap, vOnHill.xy * vec2(0.13, 0.05)).g + 0.35 * grain) * (1.0 - smoothstep(0.35, 0.8, n.y));
      color = uStone * vec3(0.4, 0.31, 0.22) * (0.7 + 0.6 * grain) * light + lift; // palette-guard: not a colour
    }
    // Its grass is laid along the slope, which only ever rises away from the line: one look at it does for every side.
    if (bare < 1.0) color = mix(uBaseColor * uGrassTint * texture2D(uMap, vec2(vOnHill.x, vOnHill.y + vOnHill.z) * ${f(1 / FIELD_TILE_M)}).rgb * (1.0 + vFace.z) * light + lift, color, bare);
    // Between its ferns moss in cushions, and hollows gone dark.
    color *= mix(vec3(0.5, 0.62, 0.72), vec3(1.25, 1.12, 0.8), smoothstep(-0.14, 0.14, tuft)); // palette-guard: not a colour
    // Farther in, under the trees, the floor beside it is no verge.
    color = mix(color, verge * light + lift, grown * (1.0 - smoothstep(${f(MIDDLE_BAND_MIN)}, ${f(MIDDLE_BAND_MIN + GRASS_CREEP_M.forest)}, vOnHill.z)));
  } else {
    // Its woods, seen between and over its cards (world/hillWoods.ts): rows of treetops by height, as the window sees them.
    // In the shade of the trees before them; they thin to grass at the field and at the edge of the cutting.
    float wander = 1.1 * sin(0.21 * vOnHill.x) + 0.7 * sin(0.47 * vOnHill.x + 0.13 * vOnHill.z);
    float wood = smoothstep(${f(HILL_WOODS.edgeM[0])}, ${f(HILL_WOODS.edgeM[1])}, vOnHill.y + 0.5 * wander) * smoothstep(${f(PORTAL_FACE_LATERAL)}, ${f(PORTAL_FACE_LATERAL + 5)}, vOnHill.z + wander);
    woods = wood;
    if (wood < 1.0) color = uBaseColor * uGrassTint * grassAt(vOnHill * ${f(1 / FIELD_TILE_M)}, n) * light + lift;
    if (wood > 0.0) {
      vec2 rows = vec2(vOnHill.x * ${f(1 / (1.4 * HILL_WOODS.topsM))}, (90.0 - vOnHill.y + wander) * ${f(1 / (HILL_WOODS.topsM * RIDGE_WOODS.down))});
      float lod = max(log2(max(0.7 * fwidth(vOnHill.x), fwidth(vOnHill.y)) * ${f(1 / HILL_WOODS.topsM)} * treetopTexels()), 0.0);
      vec3 tops = treetopSlope(rows, 512.0, lod, vKey, 0.45 * level - 0.6, 0.3, vec3(${f(LEAF_STANDS.near)} * vOnHill.xy, 0.0), vec2(${f(1.4 * HILL_WOODS.topsM * LEAF_STANDS.near)}, ${f(HILL_WOODS.topsM * LEAF_STANDS.near)}));
      // A bare wood shades its floor but a little.
      tops *= uSnow > 0.0 ? ${f(0.85 + 0.15 * HILL_WOODS.shade)} : ${f(HILL_WOODS.shade)};
      color = wood < 1.0 ? mix(color, tops, wood) : tops;
    }
  }
  // Under the snow of winter (render/snow.ts), where the rain would reach: on the banks and the grass, as far as they are not too steep, and blue where it
  // runs out. Its woods have their own (TREETOPS_GLSL), and dressed stone stands upright.
  if (uSnow > 0.0 && vStone < 0.5) {
    float steep = n.y + 1.1 * tuft;
    // Where its woods thin out it lies as it does on the grass: what is seen of them is a shade on it.
    float bared = vFace.z < 0.0 ? 0.0 : smoothstep(0.5, 1.0, woods);
    float lies = smoothstep(0.34, 0.42, steep) * (1.0 - bared);
    float hollow = 1.0 - smoothstep(0.46, 0.56, steep);
    // What grass it leaves bare is dead.
    const vec3 luma = vec3(0.2126, 0.7152, 0.0722); // palette-guard: not a colour
    color = mix(color, 0.8 * dot(color, luma) / dot(uStubble, luma) * uStubble, 0.9 * (1.0 - bared));
    color = mix(color, snowIn(level, hollow, vec3(1.0)), lies); // palette-guard: not a colour
  }
  // A cutting's stones and moss are wet by the rain (render/rain/wet.ts); where it is the verge's grass, as that is.
  if (uWet > 0.0) {
    float stony = step(1.5, vStone);
    color = soaked(color, uWet * (1.0 - 0.5 * grown) * step(0.5, stony + step(vFace.z, -0.001)), mix(mix(0.3, 1.0, stony), WET_GRASS, grown));
  }
  // The depth edges' mask, as a surface's (render/surface.ts).
  gl_FragColor = vec4(applyAtmosphereView(color, vViewPos), 1.0 - ink * (1.0 + gl_FragCoord.w));
  #ifdef TONE_MAPPING
    gl_FragColor.a = 1.0;
  #endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** The hill in a shadow map: only its depth counts (the map compares depths). */
const HILL_DEPTH_FRAGMENT = /* glsl */ `
void main() {
  gl_FragColor = vec4(1.0);
}
`;

/**
 * Lateral rows of the hill's grid (m): the lining's back (twice, for its sheer inner side), the
 * portal face's edge (thrice, for the flank's stone facing beside the face and the slope behind it), out to the foot.
 */
const HILL_ROWS = [
  TUNNEL_HILL_INNER,
  TUNNEL_HILL_INNER + 0.01,
  6,
  9,
  12,
  PORTAL_FACE_LATERAL,
  WALL_ROW,
  SLOPE_ROW,
  16,
  19,
  23,
  28,
  34,
  41,
  49,
  58,
  68,
  80,
  94,
  110,
  125,
  TUNNEL_HILL_OUTER,
];
/** Shares of the flank's reach at the columns beyond each portal, outermost first. */
const FLANK_COLUMNS = [1, 0.9, 0.78, 0.66, 0.54, 0.43, 0.33, 0.24, 0.16, 0.09, 0.04];
/** Columns over the tunnel itself. */
const HILL_INNER_COLUMNS = 32;

/**
 * The hill's grid: each column is `(a, s)`, at `a · length + s · reach` along the line from the
 * tunnel's entrance, `reach` being the flank's reach at the vertex's lateral (none up to the
 * portal face's edge): the flank before the entrance (s < 0), the tunnel itself (s = 0), and the
 * flank after the exit (s > 0). Each row is a lateral. Heights come from the shader.
 */
function hillGeometry(): BufferGeometry {
  const columns: [number, number][] = [];
  for (const s of FLANK_COLUMNS) columns.push([0, -s]);
  for (let i = 0; i <= HILL_INNER_COLUMNS; i++) columns.push([i / HILL_INNER_COLUMNS, 0]);
  for (const s of [...FLANK_COLUMNS].reverse()) columns.push([1, s]);
  const rows = HILL_ROWS.length;
  const along = new Float32Array(columns.length * rows * 2);
  const lateral = new Float32Array(columns.length * rows);
  columns.forEach(([a, b], c) => {
    HILL_ROWS.forEach((l, r) => {
      const v = c * rows + r;
      along[v * 2] = a;
      along[v * 2 + 1] = b;
      lateral[v] = l;
    });
  });
  const index: number[] = [];
  for (let c = 0; c + 1 < columns.length; c++) {
    for (let r = 0; r + 1 < rows; r++) {
      const p = c * rows + r;
      const q = (c + 1) * rows + r;
      // Facing up and towards the track: `q` is on along the line, `r + 1` farther out.
      index.push(p, q + 1, p + 1, p, q, q + 1);
    }
  }
  const g = new BufferGeometry();
  // Positions come from the shader; three only needs the attribute for the vertex count.
  const none = new BufferAttribute(new Float32Array(columns.length * rows * 3), 3);
  g.setAttribute('position', none);
  // Unread, but a program is made for geometry with normals or without: the portals', which has them, is this one.
  g.setAttribute('normal', none);
  g.setAttribute('aAlong', new BufferAttribute(along, 2));
  g.setAttribute('aLateral', new BufferAttribute(lateral, 1));
  g.setIndex(index);
  return g;
}

/** After what stands on the land, before the land (GROUND_RENDER_ORDER). */
const HILL_RENDER_ORDER = 0.2;

/** Room for `count` hills. */
function hillMesh(geometry: BufferGeometry, material: ShaderMaterial, depthMaterial: ShaderMaterial, count: number): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, count);
  // Shaped in the vertex shader, so the sun's shadow pass draws it with the same shader.
  mesh.customDepthMaterial = depthMaterial;
  mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(count * 3), 3);
  return mesh;
}

/** One middle slot's tunnel hills, and the banks of its cuttings, which are drawn as they are (render/cuttingMesh.ts). */
class TunnelHillLayer implements FeatureLayer<ChunkDescription> {
  readonly object = new Group();
  readonly hills: InstancedMesh;
  readonly banks: CuttingBanks;
  private readonly primer: Primer | null;

  constructor(geometry: BufferGeometry, material: ShaderMaterial, depthMaterial: ShaderMaterial, primer: Primer) {
    this.hills = hillMesh(geometry, material, depthMaterial, MAX_TUNNEL_HILLS);
    this.hills.name = 'tunnel-hills';
    // After its woods, which hide most of it, as the land is.
    this.hills.renderOrder = HILL_RENDER_ORDER;
    // Shaped in the shader, so the geometry's bounds say nothing: build gives it its own.
    this.hills.boundingSphere = new Sphere();
    showInstances(this.hills, 0, false);
    this.banks = new CuttingBanks(material, depthMaterial);
    this.banks.mesh.renderOrder = HILL_RENDER_ORDER;
    this.object.name = 'hills';
    this.object.add(this.hills, this.banks.mesh, this.banks.keeper);
    this.primer = primer.claim([this.hills]) ? primer : null;
  }

  build(chunk: ChunkDescription): void {
    const colors = this.hills.instanceColor as InstancedBufferAttribute;
    let n = 0;
    let from = Infinity;
    let to = -Infinity;
    for (const hill of chunk.middle.tunnelHills) {
      if (n >= MAX_TUNNEL_HILLS) break;
      scratch.makeTranslation(hill.x0, 0, 0);
      this.hills.setMatrixAt(n, scratch);
      colors.setXYZ(n++, hill.x1 - hill.x0, hill.peak, hill.phase);
      from = Math.min(from, Math.max(hill.x0 - TUNNEL_HILL_REACH, 0));
      to = Math.max(to, Math.min(hill.x1 + TUNNEL_HILL_REACH, chunk.length));
    }
    if (n > 0) this.hills.boundingSphere!.set(new Vector3((from + to) / 2, 0, -TUNNEL_HILL_OUTER / 2), Math.hypot((to - from) / 2, TUNNEL_HILL_OUTER / 2, 60));
    showInstances(this.hills, n, false);
    this.primer?.hold();
    this.banks.build(chunk);
  }

  dispose(): void {
    this.hills.dispose();
    this.banks.dispose();
  }
}

/** The hill's ground, and the stone that faces it beside a portal and the portal itself: one program. */
function hillMaterial(context: LayerContext): ShaderMaterial {
  // The ends of a cutting's bank lie in the sun's shadows, as the grass they run out into does.
  return receiveShadows(context.look, new ShaderMaterial({
    name: 'tunnel-hill',
    uniforms: {
      ...skyColorUniforms(context.look),
      uBaseColor: { value: new Color(TUNNEL.hill) },
      uStone: { value: new Color(TUNNEL.portal) },
      uStoneInk: { value: INK_LEVELS.solid },
      uMap: { value: context.textures.grass },
      // The broadleaved trees' greens of the hour, the same colours as the cards'.
      ...treetopUniforms(context.look, { value: context.look.uniforms.uTreeGreens.value.slice(0, TREE_GREENS) }),
    },
    defines: { ...TREETOPS_DEFINES, WOODED_HILL: '' },
    vertexShader: HILL_VERTEX,
    fragmentShader: HILL_FRAGMENT,
    // An open shell, with no far side under it: the slopes the sun lights cast its shadow.
    shadowSide: FrontSide,
  }));
}

/** The same in the sun's shadow maps (#55): its own vertex shader, depth only. */
function hillDepthMaterial(name: string): ShaderMaterial {
  return new ShaderMaterial({ name, vertexShader: HILL_VERTEX, fragmentShader: HILL_DEPTH_FRAGMENT });
}

/** Middle band: the wooded hill over every tunnel, out to its flanks. */
export const tunnelHillLayer: LayerKind<ChunkDescription> = {
  name: 'tunnel-hills',
  setup(context: LayerContext): LayerFactory<ChunkDescription> {
    const geometry = hillGeometry();
    const material = hillMaterial(context);
    const depthMaterial = hillDepthMaterial('tunnel-hill-depth');
    const primer = new Primer();
    const caster = emptyCaster(hillMesh(geometry, material, depthMaterial, 1));
    return {
      create: () => new TunnelHillLayer(geometry, material, depthMaterial, primer),
      casters: [caster],
      update: () => primer.update(),
      dispose() {
        geometry.dispose();
        material.dispose();
        depthMaterial.dispose();
      },
    };
  },
};
