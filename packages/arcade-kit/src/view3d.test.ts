import { describe, expect, it } from 'vitest';
import { CALM_MOTION, FULL_MOTION } from './motion.ts';
import {
  ATLAS,
  ATLAS_CELLS,
  arenaPlayRect,
  atlasCell,
  budgets3dFor,
  CameraRig,
  distanceToFit,
  PHOTO_BYTES,
  playRect,
  QUALITY,
  QualityGovernor,
  qualityFor,
  rectAt,
  viewOffsetFor,
  worldFrame,
} from './view3d.ts';

const FRAME = { w: 1080, h: 1920 };

describe('the 3D layout (ADR-041)', () => {
  const room = { top: 300, bottom: 1500, left: 40, right: 1040 };

  it('fits a compact arena between the actual clock, feed and command rails', () => {
    for (const surface of ['overlay', 'mobile'] as const) {
      expect(arenaPlayRect(room, surface)).toEqual({ x: 52, y: 384, w: 976, h: 998 });
    }
    expect(arenaPlayRect(room, 'play')).toEqual({ x: 52, y: 312, w: 976, h: 1084 });
  });

  it('keeps the play area inside the room, under the feed band', () => {
    expect(playRect(room, { feedTopPx: 150, margin: 10 })).toEqual({
      x: 50,
      y: 460,
      w: 980,
      h: 1030,
    });
  });

  it('fits a broadcast set to its physical frame while keeping the player controls clear', () => {
    const safe = playRect(room);
    const stage = { width: 1080, height: 1920 };
    expect(worldFrame('overlay', stage, safe)).toEqual({ x: 0, y: 0, w: 1080, h: 1920 });
    expect(worldFrame('mobile', { ...stage, height: 2337 }, safe).h).toBe(2337);
    expect(worldFrame('play', stage, safe)).toBe(safe);
  });

  it('centres the camera aim on the play area', () => {
    const rect = playRect(room);
    const off = viewOffsetFor(FRAME, rect);
    // The rect's middle is at (540, 900): 60 px above the frame's middle.
    expect(off).toEqual({ x: 0, y: 60 });
  });

  it('steps back until a world area fits the play area, either way round', () => {
    const rect = { x: 40, y: 300, w: 1000, h: 1000 };
    const d = distanceToFit({ w: 8, h: 4 }, 40, FRAME, rect, 1);
    const seen = rectAt(d, 40, FRAME, rect);
    expect(seen.w).toBeCloseTo(8, 5);
    expect(seen.h).toBeGreaterThanOrEqual(4);
    const tall = distanceToFit({ w: 2, h: 10 }, 40, FRAME, rect, 1);
    expect(rectAt(tall, 40, FRAME, rect).h).toBeCloseTo(10, 5);
  });
});

describe('the camera rig', () => {
  const settle = (rig: CameraRig, motion = FULL_MOTION, ms = 4_000) => {
    let v = rig.update(16, motion);
    for (let t = 0; t < ms; t += 16) v = rig.update(16, motion);
    return v;
  };

  it('rests on its home pose: distance, pitch and yaw', () => {
    const rig = new CameraRig({ target: { x: 0, y: 1, z: 0 }, yaw: 0, pitch: 30, distance: 10 });
    const v = settle(rig);
    expect(v.target).toEqual({ x: 0, y: 1, z: 0 });
    expect(v.position.x).toBeCloseTo(0, 5);
    expect(v.position.y).toBeCloseTo(1 + 10 * Math.sin(Math.PI / 6), 5);
    expect(v.position.z).toBeCloseTo(10 * Math.cos(Math.PI / 6), 5);
  });

  it('follows a point, punches in, and goes back home', () => {
    const rig = new CameraRig({ target: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0, distance: 10 });
    rig.follow({ x: 5, y: 0, z: 0 });
    expect(settle(rig).target.x).toBeCloseTo(5, 3);
    rig.punch(1.25, 500, FULL_MOTION);
    let v = rig.update(16, FULL_MOTION);
    for (let t = 0; t < 400; t += 16) v = rig.update(16, FULL_MOTION);
    expect(v.position.z).toBeLessThan(9.5);
    rig.follow(null);
    v = settle(rig);
    expect(v.target.x).toBeCloseTo(0, 3);
    expect(v.position.z).toBeCloseTo(10, 3);
  });

  it('never punches, shakes or drifts in calm mode', () => {
    const rig = new CameraRig({ target: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0, distance: 10 });
    rig.orbit(30);
    rig.punch(1.5, 2_000, CALM_MOTION);
    rig.shake(1, CALM_MOTION);
    const v = settle(rig, CALM_MOTION, 2_000);
    expect(v.position.z).toBeCloseTo(10, 3);
    expect(v.position.x).toBeCloseTo(0, 3);
    expect([v.roll, v.shakeX, v.shakeY]).toEqual([0, 0, 0]);
  });

  it('drifts round its target at full motion, and shakes', () => {
    const rig = new CameraRig({ target: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0, distance: 10 });
    rig.orbit(30);
    const v = settle(rig, FULL_MOTION, 2_000);
    expect(Math.abs(v.position.x)).toBeGreaterThan(1);
    expect(Math.hypot(v.position.x, v.position.z)).toBeCloseTo(10, 1);
    rig.shake(1, FULL_MOTION);
    const s = rig.update(16, FULL_MOTION);
    expect(Math.abs(s.shakeX) + Math.abs(s.shakeY)).toBeGreaterThan(0);
  });
});

describe('quality and budgets', () => {
  it('starts phones low (no shadows, no post) and PCs high', () => {
    expect(qualityFor('phone')).toBe('low');
    expect(QUALITY.low).toMatchObject({ shadows: false, post: false });
    expect(qualityFor('desktop')).toBe('high');
    expect(QUALITY.high.shadows).toBe(true);
  });

  it('steps down when frames stay slow at 30 fps, and back up (never above the start)', () => {
    const g = new QualityGovernor('high');
    let now = 0;
    const run = (gov: QualityGovernor, frames: number, workMs: number) => {
      for (let i = 0; i < frames; i++) {
        now += 33;
        gov.sample(workMs, 30, now);
      }
    };
    // About 4 s of 30 ms frames at a 30 fps target: one step down, then another.
    run(g, 120, 30);
    expect(g.current).toBe('medium');
    run(g, 120, 30);
    expect(g.current).toBe('low');
    // 45 s of cheap frames for each step up.
    run(g, 3_000, 2);
    expect(g.current).toBe('high');
    run(g, 4_000, 2);
    expect(g.current).toBe('high');
    const phone = new QualityGovernor('low');
    run(phone, 4_000, 1);
    expect(phone.current).toBe('low');
  });

  it('steps down on a machine that draws only a few frames a second', () => {
    const g = new QualityGovernor('high');
    let now = 0;
    // 4 fps (a CPU renderer at 1080x1920): 12 frames in the 3 s window, every one slow.
    for (let i = 0; i < 16; i++) {
      now += 250;
      g.sample(240, 30, now);
    }
    expect(g.current).toBe('medium');
    for (let i = 0; i < 16; i++) {
      now += 250;
      g.sample(240, 30, now);
    }
    expect(g.current).toBe('low');
  });

  it('keeps 8 MB for photos, and models within 8 MB (4 MB on a phone)', () => {
    expect(PHOTO_BYTES).toBe(8 * 2 ** 20);
    expect(ATLAS.w * ATLAS.h * 4).toBe(PHOTO_BYTES);
    expect(budgets3dFor('desktop').modelBytes).toBe(8 * 2 ** 20);
    expect(budgets3dFor('phone').modelBytes).toBe(4 * 2 ** 20);
    expect(budgets3dFor('phone').textureBytes).toBeGreaterThan(PHOTO_BYTES * 2);
  });

  it('lays faces out in atlas cells that never overlap', () => {
    expect(ATLAS_CELLS).toBe(512);
    const a = atlasCell(0);
    const b = atlasCell(1);
    const last = atlasCell(ATLAS_CELLS - 1);
    expect(b.x - a.x).toBe(ATLAS.cell);
    expect(a.u + a.su).toBeLessThan(b.u);
    expect(last.x + ATLAS.cell - ATLAS.gap).toBe(ATLAS.w);
    expect(last.v).toBeGreaterThanOrEqual(0);
    expect(a.v + a.sv).toBeLessThanOrEqual(1);
  });
});
