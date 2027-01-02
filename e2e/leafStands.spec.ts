import { expect, test } from '@playwright/test';
import { SEASON_LEAVES } from '../src/config';
import { LEAF_GLSL, leafStand } from '../src/render/vegetation/leafStands';

// The stands a season's leaves turn in (#361) are worked out twice: in the shaders, for a hill's slope and its far crowns, and on the
// CPU, for the trees that stand on a tunnel's. Here the two are asked for the same places, on the GPU there is.

const [WIDE, HIGH] = [256, 128];
/** A hundred metres up, and twice round a far chunk's strip, on the nearer hill and on the farther. */
const place = (i: number, j: number): [number, number, number] => [12.7 * i + 0.3, 0.83 * j + 0.13, j % 2 ? 2000 : 0];

test('a stand has the same leaves in the shaders as on the CPU', async ({ page }) => {
  const shares = [...SEASON_LEAVES.autumn.hills.slice(0, 3), 0.1] as unknown as [number, number, number, number];
  const drawn = await page.evaluate(
    ({ glsl, shares, WIDE, HIGH }) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: WIDE, height: HIGH });
      const gl = canvas.getContext('webgl2')!;
      const program = gl.createProgram()!;
      const add = (type: number, text: string): void => {
        const shader = gl.createShader(type)!;
        gl.shaderSource(shader, `#version 300 es\nprecision highp float;\nprecision highp int;\n${text}`);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'no shader');
        gl.attachShader(program, shader);
      };
      add(gl.VERTEX_SHADER, 'void main() { gl_Position = vec4(vec2(gl_VertexID % 2, gl_VertexID / 2) * 4.0 - 1.0, 0.0, 1.0); }');
      add(gl.FRAGMENT_SHADER, `uniform vec3 uSunColor; uniform vec3 uAmbient; uniform vec3 uShadowTint; uniform float uOvercast; out vec4 to;\n${glsl}\nvoid main() { vec2 at = floor(gl_FragCoord.xy); to = vec4(float(leafStand(vec3(12.7 * at.x + 0.3, 0.83 * at.y + 0.13, mod(at.y, 2.0) > 0.5 ? 2000.0 : 0.0))) / 255.0); }`);
      gl.linkProgram(program);
      gl.useProgram(program);
      gl.uniform4fv(gl.getUniformLocation(program, 'uLeafStands'), shares);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const data = new Uint8Array(WIDE * HIGH * 4);
      gl.readPixels(0, 0, WIDE, HIGH, gl.RGBA, gl.UNSIGNED_BYTE, data);
      return Array.from({ length: WIDE * HIGH }, (_, i) => data[4 * i]!);
    },
    { glsl: LEAF_GLSL, shares, WIDE, HIGH },
  );
  expect([...new Set(drawn)].sort()).toEqual([1, 2, 3, 4, 5]);
  // But where a stand ends at the very place: a sine's last digits are the GPU's own.
  const others = drawn.filter((leaf, i) => leaf !== leafStand(...place(i % WIDE, Math.floor(i / WIDE)), shares)).length;
  expect(others / drawn.length).toBeLessThan(0.0005);
});
