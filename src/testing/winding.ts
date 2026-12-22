import { type BufferGeometry, Vector3 } from 'three';

/** How many of a geometry's triangles are wound to face away from their vertices' normals, so would be culled. */
export function inwardTriangles(g: BufferGeometry): number {
  const [pos, nor, index] = [g.getAttribute('position'), g.getAttribute('normal'), g.index!];
  const v = [new Vector3(), new Vector3(), new Vector3()] as const;
  const [n, sum, edge] = [new Vector3(), new Vector3(), new Vector3()];
  let bad = 0;
  for (let i = 0; i < index.count; i += 3) {
    sum.set(0, 0, 0);
    for (let k = 0; k < 3; k++) {
      v[k]!.fromBufferAttribute(pos, index.getX(i + k));
      sum.add(n.fromBufferAttribute(nor, index.getX(i + k)));
    }
    n.subVectors(v[1], v[0]).cross(edge.subVectors(v[2], v[0]));
    if (n.dot(sum) < 0) bad++;
  }
  return bad;
}
