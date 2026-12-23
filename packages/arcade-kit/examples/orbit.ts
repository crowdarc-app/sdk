import { renderPreference } from '@platform/arcade-kit';
import { Arcade3DUnavailable, Stage3D } from '@platform/arcade-kit/three';
import { Color, IcosahedronGeometry, Mesh, MeshStandardMaterial, TorusGeometry } from 'three';

function required<T extends 'main' | 'output'>(tag: T) {
  const element = document.querySelector(tag);
  if (!element) throw new Error('Missing ' + tag);
  return element;
}
const host = required('main');
const output = required('output');
const zones = { top: 280, bottom: 280, x: 50 };
const scale = () => host.clientWidth / 1080;
function start() {
  const stage = new Stage3D({
    host,
    height: 1920,
    scale: scale(),
    zones,
    calm: false,
    renderProfile: renderPreference(new URLSearchParams(location.search).get('profile')),
    software: { scale: 0.6 },
  });
  stage.scene.background = new Color(0x101834);
  stage.rig.home({ target: { x: 0, y: 0, z: 0 }, yaw: 16, pitch: 48, distance: 18 }, true);
  stage.lights({ sky: 0xc2eaff, ground: 0x7355dc });
  // #region orbit-focus
  if (new URLSearchParams(location.search).has('focus')) {
    stage.look({ focus: { distance: 18, band: 0.6, blur: 5 } });
  }
  // #endregion orbit-focus
  const gem = new IcosahedronGeometry(0.23);
  const runners = Array.from({ length: 12 }, (_, index) => {
    const radius = 1.3 + (index % 3) * 0.76;
    const material = new MeshStandardMaterial({
      color: [0x51ffde, 0xff658a, 0xffca51][index % 3] ?? 0xffffff,
      metalness: 0.25,
      roughness: 0.3,
      flatShading: true,
    });
    const runner = new Mesh(gem, material);
    if (index < 3) {
      const rail = new Mesh(new TorusGeometry(radius, 0.038, 8, 96), material);
      rail.rotation.x = Math.PI / 2;
      stage.scene.add(rail);
    }
    stage.scene.add(runner);
    return { runner, radius };
  });
  let elapsed = 0;
  stage.onFrame((dtMs) => {
    // #region orbit-motion
    elapsed += dtMs / 1000;
    for (const [i, { runner, radius }] of runners.entries()) {
      const theta = (i * Math.PI) / 6 + elapsed * (1 + i / 36);
      runner.position.set(
        Math.cos(theta) * radius,
        0.31 + 0.12 * Math.sin(4 * theta),
        Math.sin(theta) * radius,
      );
      runner.rotation.set(theta, theta * 2, 0);
    }
    // #endregion orbit-motion
    const stats = stage.stats();
    if (stats.frames % 10 === 0) {
      output.value = `${stats.renderProfile} · ${Math.round(stats.fps)} FPS · ${stats.triangles} triangles`;
      output.title = `Target ${stats.target} fps · Ceiling ${stats.maxFps} fps`;
      output.dataset.frames = String(stats.frames);
    }
  });
  const resize = () => stage.resize(1920, scale(), zones);
  window.addEventListener('resize', resize);
  window.addEventListener(
    'pagehide',
    () => {
      window.removeEventListener('resize', resize);
      stage.destroy();
    },
    { once: true },
  );
}
window.addEventListener('pageshow', (event) => {
  if (event.persisted) start();
});
try {
  start();
} catch (error) {
  if (!(error instanceof Arcade3DUnavailable)) throw error;
  output.value = 'WebGL 2 is unavailable on this device.';
}
