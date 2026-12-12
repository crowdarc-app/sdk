import {
  CanvasTexture,
  LinearFilter,
  type Object3D,
  type PerspectiveCamera,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { CANVAS_2D } from '../web/faces.ts';
export function racerLabel() {
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = 80;
  const c = canvas.getContext('2d', CANVAS_2D);
  if (!c) throw new Error('Pilot labels require Canvas 2D');
  const texture = new CanvasTexture(canvas);
  texture.minFilter = LinearFilter;
  texture.colorSpace = SRGBColorSpace;
  const mat = new SpriteMaterial({
    map: texture,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    transparent: true,
  });
  const sprite = new Sprite(mat);
  sprite.renderOrder = 8;
  sprite.scale.set(2.95, 0.69, 1);
  sprite.position.set(1.24, 0.7, 0);
  let prev = '';
  return {
    sprite,
    draw(label: string, color: string, leading: boolean) {
      if (prev === label + color + leading) return;
      prev = label + color + leading;
      c.clearRect(0, 0, 384, 80);
      c.fillStyle = leading ? '#ffc465' : '#0c1025ed';
      c.beginPath();
      c.roundRect(1, 4, 382, 70, 22);
      c.fill();
      c.fillStyle = color;
      c.fillRect(13, 19, 7, 40);
      c.fillStyle = leading ? '#24170a' : '#fff8e6';
      c.font = 'bold 44px system-ui';
      c.textAlign = 'center';
      c.fillText(label, 203, 54, 335);
      texture.needsUpdate = true;
    },
    destroy() {
      texture.dispose();
      mat.dispose();
    },
  };
}

/** Lift overlapping billboard pairs in projection, keeping the photo and name together through a turn. */
export function separateRacerLabels(
  camera: PerspectiveCamera,
  slots: readonly { root: Object3D; sign: { sprite: Sprite }; face: Sprite }[],
) {
  const point = new Vector3(),
    size = new Vector3();
  const labels = slots
    .filter((s) => s.root.visible)
    .map(({ sign: { sprite }, face }) => {
      sprite.getWorldPosition(point).applyMatrix4(camera.matrixWorldInverse);
      const depth = Math.max(0.01, -point.z);
      point.applyMatrix4(camera.projectionMatrix);
      sprite.getWorldScale(size);
      const kx = camera.projectionMatrix.elements[0] / depth,
        ky = camera.projectionMatrix.elements[5] / depth;
      const w = size.x * kx,
        h = size.y * ky;
      face.getWorldScale(size);
      const fh = size.y * ky;
      return {
        sprite,
        face,
        x: point.x - Math.max(w * sprite.center.x, size.x * kx * face.center.x),
        right: point.x + w * (1 - sprite.center.x),
        base: point.y,
        y: point.y,
        h,
        fh,
        radius: Math.max(h, fh) * 0.55,
      };
    })
    .sort((a, b) => a.base - b.base);
  for (const [i, label] of labels.entries()) {
    for (let j = 0; j < i; j++) {
      const other = labels[j];
      if (other && other.x < label.right && label.x < other.right)
        label.y = Math.max(label.y, other.y + other.radius + label.radius);
    }
    label.sprite.center.y = 0.5 - (label.y - label.base) / label.h;
    label.face.center.y = 0.5 - (label.y - label.base) / label.fh;
  }
}
