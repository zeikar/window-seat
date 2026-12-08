import { Scene, PerspectiveCamera, WebGLRenderer } from 'three';
import { installDebugHandle } from './debug';

// Minimal bootstrap: a full-viewport canvas with a WebGL2 renderer.
// The engine (frame loop, dt, fps cap) replaces this in a later issue.

const container = document.getElementById('app');
if (!container) throw new Error('#app container missing');

const renderer = new WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
container.appendChild(renderer.domElement);

const scene = new Scene();
const camera = new PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 5000);
renderer.render(scene, camera);

// `import.meta.env.MODE` is replaced at build time, so this whole branch (and the
// debug module) is dropped from the production bundle.
if (import.meta.env.MODE === 'e2e') {
  installDebugHandle(renderer.getContext() instanceof WebGL2RenderingContext);
}
