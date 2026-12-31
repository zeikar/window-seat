import { Group, type Camera, type Object3D, type WebGLRenderer } from 'three';

/** Holds what {@link drawAlone} draws while it does. Its children don't know of it: their own parents, and so their places, stay. */
const root = new Group();
root.name = 'drawn-alone';

/**
 * Draw `object` alone into the render target in force, under the scene's `lights` (Sun.object) all the same.
 * three keys every program by the lights it is drawn under, whether it reads them or not: without them, all that
 * the scene draws too would be compiled a second time for it. The shadow maps are left as they are. Allocates nothing.
 */
export function drawAlone(renderer: Pick<WebGLRenderer, 'render' | 'shadowMap'>, object: Object3D, camera: Camera, lights: Object3D | null): void {
  if (!lights) {
    renderer.render(object, camera);
    return;
  }
  const { shadowMap } = renderer;
  const { autoUpdate } = shadowMap;
  root.children.push(object, lights);
  shadowMap.autoUpdate = false;
  renderer.render(root, camera);
  shadowMap.autoUpdate = autoUpdate;
  root.children.length = 0;
}
