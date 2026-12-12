import type { ActorProfile } from '@platform/event-contracts';
import { CanvasTexture, LinearFilter, Sprite, SpriteMaterial, SRGBColorSpace } from 'three';
import { type Rect, viewOffsetFor } from '../view3d.ts';
import { CANVAS_2D } from '../web/faces.ts';
import type { Arcade3DKit } from './module.ts';

const giftMarks: Record<string, string> = {
  Rose: '🌹',
  'Finger Heart': '🫰',
  Galaxy: '🌌',
  Confetti: '🎉',
  Interstellar: '☄️',
};
export const raceGiftIcon = (name: string) => giftMarks[name] ?? '🎁';

/** A camera-pinned race call with the same moderated photo as the racer's badge. */
export function racerCard(kit: Arcade3DKit) {
  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 94;
  const c = canvas.getContext('2d', CANVAS_2D);
  if (!c) throw new Error('Race calls require Canvas 2D');
  const texture = new CanvasTexture(canvas);
  texture.minFilter = LinearFilter;
  texture.colorSpace = SRGBColorSpace;
  const card = new Sprite(
    new SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  const face = kit.photos.badge(null);
  face.material.depthTest = false;
  face.material.depthWrite = false;
  face.material.transparent = true;
  card.renderOrder = 112;
  face.renderOrder = 113;
  kit.stage.scene.add(kit.stage.camera);
  kit.stage.camera.add(card, face);
  let last = '';
  let lastActor: ActorProfile | undefined;
  return {
    draw(
      room: Rect,
      actor: ActorProfile | undefined,
      title: string,
      detail: string,
      accent: string,
      gift?: string,
    ) {
      card.visible = face.visible = !!title;
      if (!title) return;
      if (actor !== lastActor) {
        kit.photos.setBadge(face, actor ?? null);
        lastActor = actor;
      }
      const stamp = JSON.stringify([title, detail, accent, gift]);
      if (stamp !== last) {
        last = stamp;
        c.clearRect(0, 0, 720, 94);
        c.fillStyle = '#101925';
        c.beginPath();
        c.roundRect(0, 0, 720, 94, 18);
        c.fill();
        c.fillStyle = accent;
        c.fillRect(94, 15, 4, 63);
        c.font = '750 27px system-ui';
        c.fillText(title, 116, 37, gift ? 485 : 581);
        c.fillStyle = '#fff8e9';
        c.font = '800 35px system-ui';
        c.fillText(detail, 116, 77, gift ? 485 : 581);
        if (gift) {
          c.font = '50px system-ui';
          c.fillText(raceGiftIcon(gift), 641, 65, 63);
        }
        texture.needsUpdate = true;
      }
      const { stage } = kit;
      const k = (2 * Math.tan((stage.camera.fov * Math.PI) / 360)) / stage.height;
      const off = viewOffsetFor({ w: stage.width, h: stage.height }, kit.play());
      const scale = Math.min(room.w / 720, 1);
      const x = (room.x + room.w / 2 + off.x - stage.width / 2) * k;
      const y = (stage.height / 2 - room.y - 47 * scale - off.y) * k;
      card.position.set(x, y, -1);
      card.scale.set(720 * scale * k, 94 * scale * k, 1);
      face.position.set(x - 314 * scale * k, y, -1);
      face.scale.setScalar(76 * scale * k);
    },
    destroy() {
      kit.photos.releaseBadge(face);
      card.removeFromParent();
      card.material.dispose();
      texture.dispose();
    },
  };
}
