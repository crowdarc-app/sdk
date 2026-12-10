import { createRng } from '@platform/game-sdk';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from './config.ts';
import { emptyLog, radiusAt, rivals, shockwave, step, worldOf } from './physics.ts';
import type { Fighter } from './state.ts';

const config = DEFAULT_CONFIG;
const body = (over: Partial<Fighter>): Fighter => ({
  kind: 'viewer',
  actorId: null,
  team: null,
  x: 0,
  y: 0,
  vx: 0,
  vy: 0,
  hp: 120,
  maxHp: 120,
  shieldUntil: 0,
  growUntil: 0,
  powerUntil: 0,
  expiresAt: 0,
  nextDashAt: 1e12,
  target: null,
  retargetAt: 1e12,
  lastBy: null,
  lastAt: 0,
  look: 0,
  ...over,
});

describe('the ring', () => {
  it('is full size until it closes, then shrinks to its smallest before the end', () => {
    const round = { closesAt: 54_000, endsAt: 90_000 };
    expect(radiusAt(config, round, 10_000)).toBe(1_000);
    expect(radiusAt(config, round, 54_000)).toBe(1_000);
    expect(radiusAt(config, round, 70_000)).toBe(710);
    expect(radiusAt(config, round, 86_000)).toBe(420);
    expect(radiusAt(config, round, 89_999)).toBe(420);
    expect(radiusAt(config, { closesAt: null, endsAt: null }, 1e9)).toBe(1_000);
  });
});

describe('bumps', () => {
  it('finds every touching pair through the grid, as looking at all pairs would', () => {
    // A crowded ring: the grid must miss no pair (bodies across cell edges included).
    const rng = createRng(5);
    const fighters: Record<string, Fighter> = {};
    for (let i = 0; i < 60; i++)
      fighters[`f${i}`] = body({
        actorId: `v${i}`,
        x: (rng.next() * 2 - 1) * 400,
        y: (rng.next() * 2 - 1) * 400,
        vx: (rng.next() * 2 - 1) * 900,
        vy: (rng.next() * 2 - 1) * 900,
      });
    const world = worldOf(fighters, null, 1_000, 'brawl', false);
    step(world, config, 1_050, createRng(1), emptyLog());
    // After the step nobody overlaps anybody by more than a sliver.
    const ids = world.ids;
    let deepest = 0;
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) {
        const a = world.bodies[ids[i] as string] as Fighter;
        const b = world.bodies[ids[j] as string] as Fighter;
        deepest = Math.max(deepest, 84 - Math.hypot(a.x - b.x, a.y - b.y));
      }
    expect(deepest).toBeLessThan(40);
    expect(Object.values(world.bodies).some((f) => f.hp < 120)).toBe(true);
  });

  it('bounce two bodies apart and keep their momentum', () => {
    const world = worldOf(
      { a: body({ actorId: 'a', x: -50, vx: 600 }), b: body({ actorId: 'b', x: 50, vx: -600 }) },
      null,
      1_000,
      'brawl',
      false,
    );
    const log = emptyLog();
    step(world, config, 1_050, createRng(1), log);
    expect(log.bumps.map((bump) => [bump.first, bump.second].sort())).toEqual([['a', 'b']]);
    const a = world.bodies.a as Fighter;
    const b = world.bodies.b as Fighter;
    expect(a.vx).toBeLessThan(0);
    expect(b.vx).toBeGreaterThan(0);
    expect(a.vx + b.vx).toBeCloseTo(0, 6);
    expect(b.x - a.x).toBeGreaterThanOrEqual(84 - 1e-9);
  });

  it('decide who fights whom', () => {
    const world = worldOf({}, null, 1_000, 'brawl', false);
    const ana = body({ actorId: 'ana' });
    const helper = body({ kind: 'helper', actorId: 'ana' });
    const house = body({ kind: 'house' });
    expect(rivals(world, ana, helper)).toBe(false);
    expect(rivals(world, ana, house)).toBe(true);
    expect(rivals(world, house, body({ kind: 'house' }))).toBe(true);
    const teams = worldOf({}, null, 1_000, 'brawl', true);
    expect(rivals(teams, body({ team: 'red' }), body({ team: 'red' }))).toBe(false);
    expect(rivals(teams, body({ team: 'red' }), body({ team: 'blue' }))).toBe(true);
    const boss = worldOf({}, null, 1_000, 'boss', false);
    expect(rivals(boss, ana, house)).toBe(false);
  });
});

describe('a shockwave', () => {
  it('pushes rivals away and hurts them, but not the shielded, and not friends', () => {
    const world = worldOf(
      {
        me: body({ actorId: 'ana' }),
        near: body({ actorId: 'bo', x: 100 }),
        far: body({ actorId: 'cy', x: 900 }),
        safe: body({ actorId: 'di', y: 100, shieldUntil: 5_000 }),
        friend: body({ kind: 'helper', actorId: 'ana', y: -100 }),
      },
      null,
      1_000,
      'brawl',
      false,
    );
    const me = world.bodies.me as Fighter;
    const pushed = shockwave(world, config, 1_000, me, {
      radius: 420,
      speed: 1_300,
      damage: 15,
      source: me,
      skip: 'me',
      credit: 'ana',
    });
    expect(pushed).toBe(2);
    expect(world.bodies.near).toMatchObject({ hp: 105, lastBy: 'ana' });
    expect((world.bodies.near as Fighter).vx).toBeGreaterThan(900);
    expect(world.bodies.far).toMatchObject({ hp: 120, vx: 0 });
    expect(world.bodies.safe?.hp).toBe(120);
    expect((world.bodies.safe as Fighter).vy).toBeGreaterThan(0);
    expect(world.bodies.friend).toMatchObject({ hp: 120, vy: 0 });
  });
});
