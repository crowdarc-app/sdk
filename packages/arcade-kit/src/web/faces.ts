import { PhotoRetry } from '../avatar.ts';
import { hash32 } from '../tones.ts';

/**
 * Faces on 2D canvases, for any renderer (the PixiJS kit and the three.js kit, ADR-041): the
 * generated avatar, a photo cropped to a circle, and loading a photo from our avatar proxy. DOM
 * only (canvas, fetch), no renderer.
 */

/**
 * The options for every small 2D canvas of a LIVE overlay (faces, names, cards): drawn on the CPU.
 * A GPU-backed canvas on a CPU renderer (SwiftShader: the cloud render worker, OBS without a GPU)
 * compiles Skia's pipelines on its first draw, a frozen overlay for seconds when the first helper
 * arrives; and a canvas that becomes a WebGL texture uploads from memory without a readback.
 */
export const CANVAS_2D: CanvasRenderingContext2DSettings = { willReadFrequently: true };

/** A 2D canvas of this size, and its context. */
export function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const el = document.createElement('canvas');
  el.width = Math.max(1, Math.round(w));
  el.height = Math.max(1, Math.round(h));
  const ctx = el.getContext('2d', CANVAS_2D);
  if (!ctx) throw new Error('no 2D canvas');
  return [el, ctx];
}

/** Avatars are drawn this big (a crowd shows them smaller, a winner card a little bigger). */
export const AVATAR_PX = 96;

/**
 * A generated avatar: a round buddy with a face, its colours and features from the seed, so every
 * viewer is recognisable without any personal image. Shapes only, no letters.
 */
export function drawFace(ctx: CanvasRenderingContext2D, seed: string, size: number): void {
  let s = hash32(seed) || 1;
  const next = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 0xffffffff;
  };
  const hue = Math.floor(next() * 360);
  const r = size / 2;
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.beginPath();
  ctx.arc(r, r, r, 0, Math.PI * 2);
  ctx.clip();
  const bg = ctx.createRadialGradient(r * 0.75, r * 0.6, r * 0.1, r, r, r);
  bg.addColorStop(0, `hsl(${hue} 85% 74%)`);
  bg.addColorStop(1, `hsl(${(hue + 18) % 360} 70% 50%)`);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  // A tuft or two of hair on some.
  const hair = next();
  if (hair < 0.55) {
    ctx.fillStyle = `hsl(${(hue + 200) % 360} 45% ${hair < 0.25 ? 22 : 35}%)`;
    ctx.beginPath();
    ctx.ellipse(r, size * 0.08, r * 0.95, r * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  const k = size / 96;
  const eyeY = size * (0.44 + next() * 0.06);
  const gap = size * (0.16 + next() * 0.06);
  const eyeR = (8 + next() * 5) * k;
  const look = (next() - 0.5) * 4 * k;
  for (const dx of [-gap, gap]) {
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.ellipse(r + dx, eyeY, eyeR, eyeR * 1.12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1d2433';
    ctx.beginPath();
    ctx.arc(r + dx + look, eyeY + 1.5 * k, eyeR * 0.52, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(r + dx + look + eyeR * 0.2, eyeY - eyeR * 0.15, eyeR * 0.17, 0, Math.PI * 2);
    ctx.fill();
  }

  if (next() < 0.6) {
    ctx.fillStyle = 'rgba(255, 120, 140, 0.45)';
    for (const dx of [-gap * 1.35, gap * 1.35]) {
      ctx.beginPath();
      ctx.ellipse(r + dx, eyeY + eyeR * 1.7, 7 * k, 4.5 * k, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const mouthY = eyeY + eyeR + 14 * k;
  ctx.strokeStyle = '#1d2433';
  ctx.fillStyle = '#1d2433';
  ctx.lineWidth = 4 * k;
  ctx.lineCap = 'round';
  const mouth = Math.floor(next() * 4);
  ctx.beginPath();
  if (mouth === 0) {
    ctx.arc(r, mouthY - 6 * k, 11 * k, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
  } else if (mouth === 1) {
    ctx.moveTo(r - 12 * k, mouthY - 3 * k);
    ctx.quadraticCurveTo(r, mouthY + 14 * k, r + 12 * k, mouthY - 3 * k);
    ctx.closePath();
    ctx.fill();
  } else if (mouth === 2) {
    ctx.ellipse(r, mouthY, 5.5 * k, 6.5 * k, 0, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.moveTo(r - 11 * k, mouthY - 2 * k);
    ctx.quadraticCurveTo(r - 5.5 * k, mouthY + 6 * k, r, mouthY - 1 * k);
    ctx.quadraticCurveTo(r + 5.5 * k, mouthY + 6 * k, r + 11 * k, mouthY - 2 * k);
    ctx.stroke();
  }
  ctx.restore();
}

/** A photo, cropped to a circle (cover-fit), on a canvas. */
export function drawPhoto(
  img: CanvasImageSource & { width: number; height: number },
  size: number,
) {
  const [el, ctx] = canvas(size, size);
  const w = img.width || size;
  const h = img.height || size;
  const scale = Math.max(size / w, size / h);
  ctx.save();
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = '#dcdee3';
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(img, (size - w * scale) / 2, (size - h * scale) / 2, w * scale, h * scale);
  ctx.restore();
  return el;
}

export type Picture = CanvasImageSource & { width: number; height: number; close?: () => void };

/**
 * Load a profile picture from our avatar proxy (same origin, so the page's `img-src 'self'`
 * holds): no cookies, no referrer, decoded off the main thread where the browser can. A busy or
 * rate-limited proxy (429, 503) is a `PhotoRetry`; anything else that fails leaves the generated
 * avatar. The picture is drawn onto a canvas of our own before it becomes a texture.
 */
export async function loadImage(url: string, signal: AbortSignal): Promise<Picture> {
  const res = await fetch(url, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    signal,
  });
  if (res.status === 429 || res.status === 503) {
    const after = Number(res.headers.get('retry-after'));
    throw new PhotoRetry((Number.isFinite(after) && after > 0 ? after : 5) * 1000);
  }
  const type = res.headers.get('content-type') ?? '';
  if (!res.ok || !/^image\/(png|jpeg|webp)$/.test(type)) throw new Error('not an avatar');
  const blob = await res.blob();
  const picture = await decode(blob, signal);
  if (picture.width < 8 || picture.height < 8 || picture.width > 4096 || picture.height > 4096) {
    picture.close?.();
    throw new Error('not an avatar');
  }
  return picture;
}

function decode(blob: Blob, signal: AbortSignal): Promise<Picture> {
  if (typeof createImageBitmap === 'function') return createImageBitmap(blob);
  return new Promise((resolve, reject) => {
    const src = URL.createObjectURL(blob);
    const img = new Image();
    img.decoding = 'async';
    const done = () => URL.revokeObjectURL(src);
    const stop = () => {
      done();
      img.src = '';
      reject(new Error('aborted'));
    };
    signal.addEventListener('abort', stop, { once: true });
    img.onload = () => {
      signal.removeEventListener('abort', stop);
      done();
      resolve(Object.assign(img, { width: img.naturalWidth, height: img.naturalHeight }));
    };
    img.onerror = () => {
      signal.removeEventListener('abort', stop);
      done();
      reject(new Error('image failed'));
    };
    img.src = src;
  });
}
