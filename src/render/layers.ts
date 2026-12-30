import type { ChunkDescription } from '../world/generate';
import { bridgeLayer } from './bridgeLayer';
import type { FarChunk, GroundCoverDraw, LayerKind } from './ChunkBuilder';
import { coastLayer, seaLayer } from './coastLayer';
import { farVillageLayer } from './farVillageLayer';
import { fishingLightLayer } from './fishingLights';
import { forestLayer, ridgeCrownLayer } from './forests';
import { headlandLayer } from './headlandLayer';
import { hamletEdgeLayer } from './hamletEdges';
import { villageLayer } from './villages';
import { crossingRoads, crossingSignals } from './crossings';
import { lampLayer } from './lamps';
import { pylonLayer } from './pylonLayer';
import { riverFarLayer, riverLayer } from './riverLayer';
import { STATIONS_LAYER } from './stations';
import { tunnelHillLayer, tunnelNearLayer } from './tunnelLayers';
import { grassLayer } from './vegetation/grass';

/*
 * The feature-layer registry: what each band's slots build beyond Phase 1's own content, and
 * how the middle band's ground draws each cover.
 *
 * How to add a feature layer (e.g. a station's platforms, a village's houses):
 *
 * 1. Write a module under src/render/ exporting a `LayerKind<ChunkDescription>` (near or
 *    middle band) or `LayerKind<FarChunk>` (far band); see render/ChunkBuilder.ts:
 *    - `setup(context)` runs once per world: make the geometries and materials every slot
 *      shares, colours from palette.ts and textures from the bake (never per frame), and return
 *      the factory.
 *    - `factory.create()` makes one slot's `FeatureLayer`: its `object` (added to the slot's
 *      group; positions chunk-local, `x` along the line, `y` up, `z = −lateral`) and fixed-size
 *      pools (InstancedMesh, dynamic attributes) that `build(chunk)` refills in place.
 *    - Read the chunk's `features` (world/line.ts, ChunkFeature), `biomes` samples, land use
 *      (world/landuse.ts) and ground strips' `cover`; ask world/line.ts, world/biomes.ts and
 *      world/landuse.ts for anything beyond the chunk.
 *    - A feature across a chunk edge is in both chunks: draw what lies in [0, length) of each,
 *      and a single-point object (a name board at `stopX`, a crossing's lights at its road
 *      centre) only where `ownsPoint(chunk, x)` (world/line.ts) holds.
 *    - Per frame: `FeatureLayer.update(frame)` runs for every slot holding a chunk (one
 *      crossing's barriers), and `LayerFactory.update(frame)` once per kind (shared uniforms,
 *      a tunnel's darkness). Neither may allocate.
 * 2. Register it: append one line to its band's list below. Nothing else in the slots or the
 *    world changes.
 * 3. If the middle band's own ground should not draw your cover (your layer draws it), change
 *    your cover's line in GROUND_COVER_DRAW to `'none'`. A new cover kind goes in ParcelKind
 *    (world/landuse.ts) or GroundCover (world/generate.ts) and gets its own line here.
 * 4. Footprints: add a `FootprintSource` for your objects to FOOTPRINT_SOURCES in
 *    world/gauge.ts (one line), boxes in the description's frame. If your objects are new data
 *    in ChunkDescription, generate them in world/ (no Three.js), and the footprint-coverage
 *    test will ask for their source.
 * 5. Gauge test: in your world module's test, take chunks around your features over many
 *    seeds (find them with world/line.ts `nextFeature` or `featuresIn`), and check every
 *    footprint of your source with `gaugeIntrusion(box, chunk.start)` is null. The shared
 *    gauge test samples fixed chunks and may meet your features rarely.
 */

/** Near-band layer kinds, in draw order. Append one line per layer kind. */
export const NEAR_LAYERS: readonly LayerKind<ChunkDescription>[] = [
  // yourLayerKind,
  crossingSignals,
  STATIONS_LAYER,
  bridgeLayer,
  tunnelNearLayer,
];

/** Middle-band layer kinds, in draw order. Append one line per layer kind. */
export const MIDDLE_LAYERS: readonly LayerKind<ChunkDescription>[] = [
  // yourLayerKind,
  crossingRoads,
  villageLayer,
  hamletEdgeLayer,
  forestLayer,
  riverLayer,
  coastLayer,
  tunnelHillLayer,
  grassLayer,
  lampLayer,
];

/** Far-band layer kinds, in draw order. Append one line per layer kind. */
export const FAR_LAYERS: readonly LayerKind<FarChunk>[] = [
  // yourLayerKind,
  riverFarLayer,
  seaLayer,
  headlandLayer,
  farVillageLayer,
  pylonLayer,
  ridgeCrownLayer,
  fishingLightLayer,
];

/**
 * How the middle band's own ground draws each cover: as a paddy block (with its levees), as a
 * dry field, as plain grass, or `none` where a layer draws that cover itself. Change only your
 * cover's line.
 */
export const GROUND_COVER_DRAW: GroundCoverDraw = {
  paddy: 'paddy',
  field: 'field',
  // An orchard's trees stand in mown grass (render/forests.ts draws the trees).
  orchard: 'grass',
  grove: 'none',
  // A hamlet's lots are their yards and gardens; what land it has beyond them is rough grass.
  hamlet: 'grass',
  yard: 'yard',
  garden: 'garden',
  forest: 'none',
  verge: 'grass',
  // A farm's land round its swept yard.
  farm: 'grass',
  // A field's grassy bank (render/banks.ts).
  bank: 'bank',
  // Under the coast's sea wall, sand and sea (render/coastLayer.ts), as the verge it meets.
  shore: 'grass',
};
