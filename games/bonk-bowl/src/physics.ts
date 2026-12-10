import type { Rng } from '@platform/game-sdk';
import type { BonkBowlConfig } from './config.ts';
import type { Boss, Fighter, RoundKind } from './state.ts';

/**
 * Bonk Bowl's physics: round bodies in a round ring, stepped in fixed steps. Simple and cheap on
 * purpose (production is CPU only): plain circles, one bounce per touching pair found through a
 * uniform grid (so a pair is only looked at when the two are near), a fighter looks for a new
 * rival twice a second, and the ring holds a bounded number of bodies (`ringCap`).
 *
 * Deterministic: the same world, config, time and dice give the same result, in any runtime. The
 * world is a working copy made at the start of a tick (`worldOf`); nothing here touches the state.
 */

export interface World {
  /** Fighter ids, in the order they entered (the order every loop walks them). */
  ids: string[];
  bodies: Record<string, Fighter>;
  boss: Boss | null;
  radius: number;
  kind: RoundKind;
  teams: boolean;
}

/** A fighter that left the ring in a step: pushed out (`ring`) or out of health (`hp`). */
export interface Out {
  id: string;
  fighter: Fighter;
  how: 'ring' | 'hp';
  /** Who gets the bonk: the actor id of whoever pushed or hurt it last, recently enough. */
  by: string | null;
}

export interface StepLog {
  outs: Out[];
  /** Hard bumps between rivals (where the stream can show a "BONK!"). */
  bumps: { first: string; second: string; x: number; y: number; speed: number }[];
  stomps: { x: number; y: number }[];
}

export const emptyLog = (): StepLog => ({ outs: [], bumps: [], stomps: [] });

/** A working copy of the fighters and the boss, safe to change during one tick. */
export function worldOf(
  fighters: Readonly<Record<string, Fighter>>,
  boss: Boss | null,
  radius: number,
  kind: RoundKind,
  teams: boolean,
): World {
  const bodies: Record<string, Fighter> = {};
  for (const [id, f] of Object.entries(fighters)) bodies[id] = { ...f };
  return {
    ids: Object.keys(bodies),
    bodies,
    boss: boss ? { ...boss } : null,
    radius,
    kind,
    teams,
  };
}

/** The ring's radius at engine time `t`: full until it closes, then shrinking to its smallest. */
export function radiusAt(
  config: BonkBowlConfig,
  round: { closesAt: number | null; endsAt: number | null },
  t: number,
): number {
  const { radius, minRadius, minBeforeEndMs } = config.ring;
  if (round.closesAt === null || round.endsAt === null || t <= round.closesAt) return radius;
  const span = Math.max(1, round.endsAt - minBeforeEndMs - round.closesAt);
  const k = Math.min(1, (t - round.closesAt) / span);
  return radius - (radius - minRadius) * k;
}

export function sizeOf(config: BonkBowlConfig, f: Fighter, t: number): number {
  const base = config.fighter.radius[f.kind];
  return f.growUntil > t ? base * config.powers.growScale : base;
}

function massOf(config: BonkBowlConfig, f: Fighter, t: number): number {
  const r = sizeOf(config, f, t) / config.fighter.radius.viewer;
  return r * r * (f.shieldUntil > t ? config.powers.shieldMass : 1);
}

/** Who a fighter's bonks count for: its viewer, the viewer who summoned it, or nobody. */
export const creditOf = (f: Fighter): string | null => f.actorId;

/**
 * Whether two fighters fight each other. In a boss round nobody but the boss; in team mode the
 * other side; otherwise everyone, except a viewer and their own helpers.
 */
export function rivals(world: World, a: Fighter, b: Fighter): boolean {
  if (world.kind === 'boss') return false;
  if (world.teams) return a.team !== b.team;
  return !(a.actorId !== null && a.actorId === b.actorId);
}

// ---- the grid --------------------------------------------------------------------------------

const CELL = 150;
const key = (cx: number, cy: number) => (cx + 64) * 128 + (cy + 64);

function gridOf(world: World): Map<number, string[]> {
  const grid = new Map<number, string[]>();
  for (const id of world.ids) {
    const f = world.bodies[id] as Fighter;
    const k = key(Math.floor(f.x / CELL), Math.floor(f.y / CELL));
    const cell = grid.get(k);
    if (cell) cell.push(id);
    else grid.set(k, [id]);
  }
  return grid;
}

/** The nearest rival within `lookRadius` (through the grid), else the nearest anywhere. */
function nearestRival(
  world: World,
  config: BonkBowlConfig,
  id: string,
  grid: Map<number, string[]>,
) {
  const f = world.bodies[id] as Fighter;
  const reach = Math.ceil(config.fighter.lookRadius / CELL);
  const cx = Math.floor(f.x / CELL);
  const cy = Math.floor(f.y / CELL);
  let best: string | null = null;
  let bestD = config.fighter.lookRadius * config.fighter.lookRadius;
  for (let dx = -reach; dx <= reach; dx++)
    for (let dy = -reach; dy <= reach; dy++) {
      for (const other of grid.get(key(cx + dx, cy + dy)) ?? []) {
        if (other === id) continue;
        const g = world.bodies[other] as Fighter;
        if (!rivals(world, f, g)) continue;
        const d = (g.x - f.x) ** 2 + (g.y - f.y) ** 2;
        if (d < bestD || (d === bestD && best !== null && other < best)) {
          best = other;
          bestD = d;
        }
      }
    }
  if (best !== null) return best;
  // Nobody near: the nearest rival anywhere (a sparse ring still fights).
  bestD = Number.POSITIVE_INFINITY;
  for (const other of world.ids) {
    if (other === id) continue;
    const g = world.bodies[other] as Fighter;
    if (!rivals(world, f, g)) continue;
    const d = (g.x - f.x) ** 2 + (g.y - f.y) ** 2;
    if (d < bestD) {
      best = other;
      bestD = d;
    }
  }
  return best;
}

const unit = (x: number, y: number): [number, number] => {
  const d = Math.hypot(x, y);
  return d > 1e-9 ? [x / d, y / d] : [0, 0];
};

/** Where a fighter is heading: its target, the boss in a boss round, else the middle. */
function aimOf(world: World, f: Fighter): [number, number] {
  if (world.boss) return unit(world.boss.x - f.x, world.boss.y - f.y);
  const target = f.target ? world.bodies[f.target] : undefined;
  return target ? unit(target.x - f.x, target.y - f.y) : unit(-f.x, -f.y);
}

/** A dash towards where the fighter is heading (a BONK, an automatic dash, a power dash). */
export function dash(world: World, f: Fighter, speed: number): void {
  let [ux, uy] = aimOf(world, f);
  if (ux === 0 && uy === 0) [ux, uy] = unit(-f.x, -f.y);
  f.vx += ux * speed;
  f.vy += uy * speed;
}

/**
 * Push every fighter within `radius` of a point away from it, hurting rivals of `source` (when
 * given) by `damage`; `credit` gets the bonk if one goes out. Shielded fighters are not hurt.
 */
export function shockwave(
  world: World,
  config: BonkBowlConfig,
  t: number,
  at: { x: number; y: number },
  o: {
    radius: number;
    speed: number;
    damage: number;
    source: Fighter | null;
    skip: string | null;
    credit: string | null;
  },
): number {
  let pushed = 0;
  for (const id of world.ids) {
    if (id === o.skip) continue;
    const f = world.bodies[id] as Fighter;
    const d = Math.hypot(f.x - at.x, f.y - at.y);
    if (d > o.radius) continue;
    if (o.source && !rivals(world, o.source, f)) continue;
    const [ux, uy] = d > 1e-9 ? [(f.x - at.x) / d, (f.y - at.y) / d] : unit(f.x, f.y);
    const k = (1 - d / o.radius) * 0.6 + 0.4;
    const m = massOf(config, f, t);
    f.vx += (ux * o.speed * k) / Math.sqrt(m);
    f.vy += (uy * o.speed * k) / Math.sqrt(m);
    if (f.shieldUntil <= t) f.hp -= o.damage;
    f.lastBy = o.credit;
    f.lastAt = t;
    pushed += 1;
  }
  return pushed;
}

// ---- one step ----------------------------------------------------------------------------------

/** Advance the world by one fixed step ending at engine time `t`. */
export function step(
  world: World,
  config: BonkBowlConfig,
  t: number,
  rng: Rng,
  log: StepLog,
): void {
  const dt = 0.05;
  const F = config.fighter;
  const drag = Math.max(0, 1 - F.damping * dt);
  const R = world.radius;
  let grid = gridOf(world);

  // Steering, dashes, the edge, friction, moving.
  for (const id of world.ids) {
    const f = world.bodies[id] as Fighter;
    if (!world.boss && t >= f.retargetAt) {
      f.target = nearestRival(world, config, id, grid);
      f.retargetAt = t + F.retargetMs + rng.int(0, F.retargetMs);
    }
    const [ax, ay] = aimOf(world, f);
    f.vx += ax * F.accel * dt;
    f.vy += ay * F.accel * dt;
    if (t >= f.nextDashAt) {
      dash(world, f, F.dashSpeed);
      f.nextDashAt = t + rng.int(F.autoDashMs.min, F.autoDashMs.max);
    }
    const r = sizeOf(config, f, t);
    const d = Math.hypot(f.x, f.y);
    const edge = R - r - 80;
    if (d > edge && d > 1e-9) {
      const k = Math.min(1, (d - edge) / 80);
      f.vx -= (f.x / d) * F.edgePull * k * dt;
      f.vy -= (f.y / d) * F.edgePull * k * dt;
    }
    f.vx *= drag;
    f.vy *= drag;
    f.x += f.vx * dt;
    f.y += f.vy * dt;
  }

  const boss = world.boss;
  if (boss) stepBoss(world, config, boss, t, rng, log, dt);

  // Bumps between fighters, through the grid: each pair once (same cell, or a "later" cell).
  grid = gridOf(world);
  for (const [k, cell] of grid) {
    const cx = Math.floor(k / 128) - 64;
    const cy = (k % 128) - 64;
    for (let i = 0; i < cell.length; i++) {
      const a = cell[i] as string;
      for (let j = i + 1; j < cell.length; j++)
        collide(world, config, t, a, cell[j] as string, log);
      for (const [dx, dy] of NEIGHBOURS)
        for (const b of grid.get(key(cx + dx, cy + dy)) ?? []) collide(world, config, t, a, b, log);
    }
  }
  if (boss) for (const id of world.ids) bumpBoss(world, config, boss, t, id);

  // Who is out: past the edge, or out of health.
  const kept: string[] = [];
  for (const id of world.ids) {
    const f = world.bodies[id] as Fighter;
    const r = sizeOf(config, f, t);
    const past = Math.hypot(f.x, f.y) > R + r * F.ringOutShare;
    if (past || f.hp <= 0) {
      const by = f.lastBy !== null && t - f.lastAt <= F.creditMs ? f.lastBy : null;
      log.outs.push({ id, fighter: f, how: past ? 'ring' : 'hp', by });
      delete world.bodies[id];
    } else kept.push(id);
  }
  world.ids = kept;
}

/** Half of the eight neighbouring cells: with the cell itself, every pair is looked at once. */
const NEIGHBOURS: readonly [number, number][] = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
];

function collide(
  world: World,
  config: BonkBowlConfig,
  t: number,
  ia: string,
  ib: string,
  log: StepLog,
) {
  const a = world.bodies[ia] as Fighter;
  const b = world.bodies[ib] as Fighter;
  const ra = sizeOf(config, a, t);
  const rb = sizeOf(config, b, t);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d2 = dx * dx + dy * dy;
  const reach = ra + rb;
  if (d2 >= reach * reach) return;
  const d = Math.sqrt(d2);
  const [nx, ny] = d > 1e-9 ? [dx / d, dy / d] : [1, 0];
  const ma = massOf(config, a, t);
  const mb = massOf(config, b, t);
  // Apart, by mass.
  const overlap = reach - d;
  a.x -= nx * overlap * (mb / (ma + mb));
  a.y -= ny * overlap * (mb / (ma + mb));
  b.x += nx * overlap * (ma / (ma + mb));
  b.y += ny * overlap * (ma / (ma + mb));
  // Bounce.
  const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
  if (vn >= 0) return;
  const j = (-(1 + config.fighter.bounce) * vn) / (1 / ma + 1 / mb);
  a.vx -= (j / ma) * nx;
  a.vy -= (j / ma) * ny;
  b.vx += (j / mb) * nx;
  b.vy += (j / mb) * ny;
  const impact = -vn;
  const F = config.fighter;
  if (impact <= F.hurtAbove || !rivals(world, a, b)) return;
  const base = Math.min(F.maxHit, (impact - F.hurtAbove) * F.damagePerSpeed);
  const hurt = (victim: Fighter, hitter: Fighter, share: number) => {
    victim.lastBy = creditOf(hitter);
    victim.lastAt = t;
    if (victim.shieldUntil > t) return;
    const power = hitter.powerUntil > t ? config.powers.powerDamage : 1;
    victim.hp -= base * 2 * share * power;
  };
  hurt(a, b, mb / (ma + mb));
  hurt(b, a, ma / (ma + mb));
  if (impact > 500)
    log.bumps.push({
      first: ia,
      second: ib,
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      speed: impact,
    });
}

function stepBoss(
  world: World,
  config: BonkBowlConfig,
  boss: Boss,
  t: number,
  rng: Rng,
  log: StepLog,
  dt: number,
) {
  const B = config.boss;
  if (t >= boss.retargetAt) {
    // The nearest viewer's fighter (else anyone).
    let best: string | null = null;
    let bestD = Number.POSITIVE_INFINITY;
    for (const id of world.ids) {
      const f = world.bodies[id] as Fighter;
      const d = (f.x - boss.x) ** 2 + (f.y - boss.y) ** 2 - (f.kind === 'viewer' ? 1e9 : 0);
      if (d < bestD) {
        best = id;
        bestD = d;
      }
    }
    boss.target = best;
    boss.retargetAt = t + 800 + rng.int(0, 400);
  }
  const target = boss.target ? world.bodies[boss.target] : undefined;
  const [ax, ay] = target ? unit(target.x - boss.x, target.y - boss.y) : unit(-boss.x, -boss.y);
  const drag = Math.max(0, 1 - B.damping * dt);
  boss.vx = (boss.vx + ax * B.accel * dt) * drag;
  boss.vy = (boss.vy + ay * B.accel * dt) * drag;
  boss.x += boss.vx * dt;
  boss.y += boss.vy * dt;
  // The boss stays in the middle of the ring.
  const d = Math.hypot(boss.x, boss.y);
  const max = Math.max(0, Math.min(world.radius - B.radius, world.radius * B.roam));
  if (d > max && d > 1e-9) {
    boss.x = (boss.x / d) * max;
    boss.y = (boss.y / d) * max;
    const vn = (boss.vx * boss.x + boss.vy * boss.y) / Math.max(1e-9, max);
    if (vn > 0) {
      boss.vx -= (2 * vn * boss.x) / Math.max(1e-9, max);
      boss.vy -= (2 * vn * boss.y) / Math.max(1e-9, max);
    }
  }
  if (t >= boss.nextStompAt) {
    boss.nextStompAt = t + B.stompMs;
    shockwave(world, config, t, boss, {
      radius: B.stompRadius,
      speed: B.stompSpeed,
      damage: B.stompDamage,
      source: null,
      skip: null,
      credit: null,
    });
    log.stomps.push({ x: boss.x, y: boss.y });
  }
}

function bumpBoss(world: World, config: BonkBowlConfig, boss: Boss, t: number, id: string) {
  const f = world.bodies[id] as Fighter;
  const B = config.boss;
  const rf = sizeOf(config, f, t);
  const dx = f.x - boss.x;
  const dy = f.y - boss.y;
  const reach = rf + B.radius;
  const d2 = dx * dx + dy * dy;
  if (d2 >= reach * reach) return;
  const d = Math.sqrt(d2);
  const [nx, ny] = d > 1e-9 ? [dx / d, dy / d] : [1, 0];
  const mf = massOf(config, f, t);
  const mb = B.mass;
  const overlap = reach - d;
  f.x += nx * overlap * (mb / (mf + mb));
  f.y += ny * overlap * (mb / (mf + mb));
  boss.x -= nx * overlap * (mf / (mf + mb));
  boss.y -= ny * overlap * (mf / (mf + mb));
  const vn = (f.vx - boss.vx) * nx + (f.vy - boss.vy) * ny;
  if (vn >= 0) return;
  const j = (-(1 + B.bounce) * vn) / (1 / mf + 1 / mb);
  f.vx += (j / mf) * nx;
  f.vy += (j / mf) * ny;
  boss.vx -= (j / mb) * nx;
  boss.vy -= (j / mb) * ny;
  const impact = -vn;
  if (impact > B.hurtAbove) {
    const power = f.powerUntil > t ? config.powers.powerDamage : 1;
    const share = f.kind === 'house' ? B.houseShare : 1;
    boss.hp -= Math.min(
      B.maxHit * power,
      (impact - B.hurtAbove) * B.damagePerSpeed * power * share,
    );
    if (f.actorId !== null) boss.lastBy = f.actorId;
  }
  const F = config.fighter;
  if (impact > F.hurtAbove && f.shieldUntil <= t) {
    f.hp -= Math.min(F.maxHit, (impact - F.hurtAbove) * F.damagePerSpeed) * 2 * B.bumpBack;
  }
}
