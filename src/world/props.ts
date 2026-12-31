import {
  FARM_SHED,
  MARKER_STONE,
  TREE_SHAPES,
  VERGE_INSET_M,
  VERGE_MARKER_SHARE,
  VERGE_SHED_END_M,
  VERGE_SHED_SHARE,
  VERGE_SHED_TREE_SHARE,
  VERGE_TREE,
} from '../config';
import { hash01 } from '../sim/random';
import type { Tree } from './forests';
import type { FootprintSource } from './gauge';
import { FRONT_ROTATION } from './hamlets';
import type { LandBox, LandParcel, VergePlot } from './landuse';

/*
 * Props by rule (PLAN §9, "The place"): the farm sheds, marker stones and roadside trees of the
 * land's verge plots (world/landuse.ts). Pure, no Three.js. A plot is the grassy end of a field
 * at its block's corner, beside a road, and holds one thing its place asks for:
 *
 * - a farm shed (VERGE_SHED_SHARE), its door to the road, near the end of the plot where a farm
 *   track meets that road, or else the end nearer the line, sometimes with a tree at the other;
 * - a marker stone in the corner where a farm track meets its road;
 * - or a tree by the road.
 *
 * Marker stones also stand at a hamlet's street corners, on the lots there (world/villages.ts).
 * All are this project's own plain shapes (render/props.ts), with no writing. Every one stays
 * inside its plot or its lot, so none is on a field, a road, a track or a ditch.
 */

export const PROP_KINDS = ['shed', 'marker'] as const;
/** A farm shed, or a marker stone at a junction. */
export type PropKind = (typeof PROP_KINDS)[number];

export interface Prop {
  kind: PropKind;
  /** Position of its middle: along the line, and its lateral distance from the track (m). */
  x: number;
  lateral: number;
  /** As House.rotation (world/villages.ts): at 0 its front faces the line. A quarter turn, with no jitter. */
  rotation: number;
}

const SALT_USE = 0xf001;
const SALT_MARKER = 0xf101;
const SALT_TREE = 0xf201;

/** Half a prop's extent along its front and back from it, its shed's eaves included (m). */
function halfSize(kind: PropKind): readonly [number, number] {
  if (kind === 'marker') return [MARKER_STONE.width / 2, MARKER_STONE.depth / 2];
  return [FARM_SHED.width / 2 + FARM_SHED.overhang, FARM_SHED.depth / 2 + FARM_SHED.overhang];
}

/** Half the extent of the box round a prop as it is turned, along the line and across it (m). */
export function propExtent(kind: PropKind, rotation: number): { halfX: number; halfLateral: number } {
  const [u, v] = halfSize(kind);
  return Math.abs(Math.sin(rotation)) > 0.5 ? { halfX: v, halfLateral: u } : { halfX: u, halfLateral: v };
}

/** The box round a prop, in its own frame of reference. */
export function propBox(p: Prop): LandBox {
  const { halfX, halfLateral } = propExtent(p.kind, p.rotation);
  return { x0: p.x - halfX, x1: p.x + halfX, lateral0: p.lateral - halfLateral, lateral1: p.lateral + halfLateral };
}

/** What stands on a verge plot, in its parcel's frame. */
export function plotContent(seed: number, p: LandParcel, plot: VergePlot): { props: Prop[]; trees: Tree[] } {
  const props: Prop[] = [];
  const trees: Tree[] = [];
  const r = (salt: number): number => hash01(seed, p.id, salt);
  // Its road runs along its +x side, and its things stand by it and face it.
  const rotation = FRONT_ROTATION['+x'];
  const near = plot.junction !== '+lateral';
  /** A prop beside the road, `end` m from the plot's end at the junction (or its near end). */
  const put = (kind: PropKind, end: number): void => {
    const { halfX, halfLateral } = propExtent(kind, rotation);
    props.push({ kind, x: p.x1 - VERGE_INSET_M - halfX, lateral: near ? p.lateral0 + end + halfLateral : p.lateral1 - end - halfLateral, rotation });
  };
  /** A tree in the middle of the plot's width, near its far end or (`by`) near its junction's. */
  const tree = (by: boolean): void => {
    const height = VERGE_TREE.minHeight + r(SALT_TREE) * (VERGE_TREE.maxHeight - VERGE_TREE.minHeight);
    const crown = Math.min(height * TREE_SHAPES.broadleaf.crown, (p.x1 - p.x0) / 2);
    const lateral = near === by ? p.lateral0 + VERGE_INSET_M + crown : p.lateral1 - VERGE_INSET_M - crown;
    trees.push({ kind: 'broadleaf', lone: true, x: (p.x0 + p.x1) / 2, lateral, height, crown, rotation: r(SALT_TREE + 1) * Math.PI * 2 });
  };
  if (r(SALT_USE) < VERGE_SHED_SHARE) {
    put('shed', VERGE_SHED_END_M);
    if (r(SALT_USE + 1) < VERGE_SHED_TREE_SHARE) tree(false);
  } else if (plot.junction && r(SALT_MARKER) < VERGE_MARKER_SHARE) {
    put('marker', VERGE_INSET_M);
  } else {
    tree(true);
  }
  return { props, trees };
}

/** The props' footprints: the box round each, as it is turned. */
export const propFootprints: FootprintSource = (chunk, out) => {
  for (const p of chunk.middle.props) {
    out.push({ source: 'middle.props', kind: `prop-${p.kind}`, ...propBox(p), bottom: 0, top: p.kind === 'shed' ? FARM_SHED.height : MARKER_STONE.height });
  }
};
