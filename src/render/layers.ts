import type { ChunkDescription } from '../world/generate';
import type { FarChunk, LayerKind } from './ChunkBuilder';

/*
 * The feature layers each band's slots build (render/ChunkBuilder.ts, LayerKind), in draw
 * order after the band's own content. To add content to a band, write a module that exports a
 * LayerKind and add one line to its band's list here; the slots and the world need no edit.
 *
 * Near and middle layers build from the chunk description (its `features`, `biomes` and
 * ground strips' `cover`); far layers from a FarChunk, which can ask world/biomes.ts and
 * world/line.ts about its stretch of line.
 */

export const NEAR_LAYERS: readonly LayerKind<ChunkDescription>[] = [];

export const MIDDLE_LAYERS: readonly LayerKind<ChunkDescription>[] = [];

export const FAR_LAYERS: readonly LayerKind<FarChunk>[] = [];
