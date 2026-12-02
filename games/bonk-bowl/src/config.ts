import type { GiftRule } from '@platform/game-sdk';
import { DEFAULT_GIFT_RULES } from './gifts.ts';

/**
 * Every number Bonk Bowl's rules use, in one place, so a match can be tuned without touching the
 * rules. Distances are ring units: the full ring has a radius of 1,000; speeds are units per second.
 */

/** Who fights whom: everyone for themselves, or Red against Blue. */
export type Mode = 'solo' | 'teams';

export interface BonkBowlConfig {
  /** How long a round lasts at most. */
  roundMs: number;
  /**
   * The share of the round after which the ring closes: no more drop-ins, and it starts to shrink
   * to `ring.minRadius` by `ring.minBeforeEndMs` before the end. The last one standing wins.
   */
  closeShare: number;
  mode: Mode;
  /** Extra word that joins (JOIN, RED, BLUE and BONK always work). Upper case, letters and digits. */
  joinWord: string | null;
  /** Most bodies in the ring at once (viewers, house fighters and helpers; not the boss). */
  ringCap: number;
  /** Viewers waiting for a spot, at most. Over it, a join is refused until a spot opens. */
  queueCap: number;
  /** House fighters keep at least this many bodies in the ring while it is open (0: off). */
  houseMin: number;
  /** A bonked-out viewer may drop back in, this long after, while the ring is open. */
  rejoin: { enabled: boolean; afterMs: number };
  /** A BONK (or the join word again) makes your fighter dash, at most once per `cooldownMs`. */
  bonk: { cooldownMs: number };
  /** A like heals your fighter by `heal`, at most once per `cooldownMs` per viewer. */
  likes: { enabled: boolean; heal: number; cooldownMs: number };
  /**
   * Gifts by the creator's gift rules (ADR-034): which gift, by its name or the coins one of it is
   * worth (not what was spent), gives which power (`GIFT_ACTIONS`). A gift power works once per
   * `cooldownMs` per viewer; a gift sent sooner, or one no rule covers, is thanked on screen.
   * `enabled: false`: every gift is thanked and changes nothing.
   */
  gifts: {
    enabled: boolean;
    cooldownMs: number;
    rules: readonly GiftRule[];
  };
  /** Every Nth round is a boss round (0: never). */
  bossEvery: number;
  ring: { radius: number; minRadius: number; minBeforeEndMs: number };
  fighter: FighterNumbers;
  powers: PowerNumbers;
  boss: BossNumbers;
}

export interface FighterNumbers {
  /** Body radius and health of a viewer's fighter, a house fighter and a helper. */
  radius: { viewer: number; house: number; helper: number };
  hp: { viewer: number; house: number; helper: number };
  /** Steering towards the target, in units/s². Damping per second (friction). */
  accel: number;
  damping: number;
  /** A dash adds this speed towards the target; fighters dash on their own every `autoDashMs`. */
  dashSpeed: number;
  autoDashMs: { min: number; max: number };
  /** Near the edge a fighter is pulled back in this hard (units/s²): it can still be pushed out. */
  edgePull: number;
  /** Bodies bounce off each other this much (1: as hard as they hit; a little more is livelier). */
  bounce: number;
  /** Impacts faster than this hurt: `damagePerSpeed` health per unit/s over it, at most `maxHit`. */
  hurtAbove: number;
  damagePerSpeed: number;
  maxHit: number;
  /** A fighter is out when its centre is past the edge by this share of its radius. */
  ringOutShare: number;
  /** Who pushed a fighter out gets the bonk if it was this recent. */
  creditMs: number;
  /** How often a fighter looks for the nearest rival again, and how far it looks. */
  retargetMs: number;
  lookRadius: number;
}

export interface PowerNumbers {
  /** Shield (no damage, much harder to push). */
  shieldMs: number;
  shieldMass: number;
  /** Grow: bigger and heavier for a while, and healed a little. */
  growMs: number;
  growScale: number;
  growHeal: number;
  /** Power dash: a big lunge whose hits count double, with a short shield. */
  powerDashSpeed: number;
  powerMs: number;
  powerDamage: number;
  /** Shockwave: pushes everyone near away and hurts them; the sender is shielded. */
  shockwaveRadius: number;
  shockwaveSpeed: number;
  shockwaveDamage: number;
  /** Two helpers: two helpers drop in beside the sender for a while. */
  helpers: number;
  helperMs: number;
  /** Most helpers in the ring at once (a summon past it shields the sender instead). */
  maxHelpers: number;
}

export interface BossNumbers {
  radius: number;
  /** Health at the start, and added for each new viewer who drops in this round (capped). */
  baseHp: number;
  hpPerViewer: number;
  maxHp: number;
  mass: number;
  /** Fighters bounce off the boss this much (softer than off each other). */
  bounce: number;
  /** The boss stays this close to the middle (share of the ring's radius): it never bulldozes. */
  roam: number;
  accel: number;
  damping: number;
  /** A stomp every `stompMs`: a shockwave around the boss. */
  stompMs: number;
  stompRadius: number;
  stompSpeed: number;
  stompDamage: number;
  /** Damage to the boss per unit/s of impact over `hurtAbove`, at most `maxHit` per bump. */
  hurtAbove: number;
  damagePerSpeed: number;
  maxHit: number;
  /** Share of a bump's damage a fighter takes when it bumps the boss. */
  bumpBack: number;
  /** House fighters hit the boss for this share of a viewer's damage. */
  houseShare: number;
  /** A gift's shockwave hurts the boss this much. */
  shockwaveDamage: number;
}

/** The engine steps the physics in fixed steps of this many ms, at most `MAX_STEPS` per tick. */
export const STEP_MS = 50;
export const MAX_STEPS = 12;

export const DEFAULT_CONFIG: BonkBowlConfig = {
  roundMs: 90_000,
  closeShare: 0.6,
  mode: 'solo',
  joinWord: null,
  ringCap: 40,
  queueCap: 300,
  houseMin: 10,
  rejoin: { enabled: true, afterMs: 3_000 },
  bonk: { cooldownMs: 2_500 },
  likes: { enabled: true, heal: 3, cooldownMs: 4_000 },
  gifts: {
    enabled: true,
    cooldownMs: 8_000,
    rules: DEFAULT_GIFT_RULES,
  },
  bossEvery: 5,
  ring: { radius: 1_000, minRadius: 420, minBeforeEndMs: 4_000 },
  fighter: {
    radius: { viewer: 42, house: 36, helper: 28 },
    hp: { viewer: 120, house: 80, helper: 40 },
    accel: 520,
    damping: 1.5,
    dashSpeed: 620,
    autoDashMs: { min: 1_600, max: 2_800 },
    edgePull: 100,
    bounce: 1.1,
    hurtAbove: 140,
    damagePerSpeed: 0.008,
    maxHit: 10,
    ringOutShare: 0.25,
    creditMs: 4_000,
    retargetMs: 500,
    lookRadius: 450,
  },
  powers: {
    shieldMs: 6_000,
    shieldMass: 4,
    growMs: 12_000,
    growScale: 1.45,
    growHeal: 25,
    powerDashSpeed: 1_100,
    powerMs: 1_200,
    powerDamage: 2,
    shockwaveRadius: 420,
    shockwaveSpeed: 1_300,
    shockwaveDamage: 15,
    helpers: 2,
    helperMs: 20_000,
    maxHelpers: 8,
  },
  boss: {
    radius: 120,
    baseHp: 800,
    hpPerViewer: 110,
    maxHp: 6_000,
    mass: 25,
    bounce: 0.4,
    roam: 0.35,
    accel: 260,
    damping: 1.6,
    stompMs: 5_000,
    stompRadius: 320,
    stompSpeed: 900,
    stompDamage: 10,
    hurtAbove: 100,
    damagePerSpeed: 0.012,
    maxHit: 14,
    bumpBack: 0.3,
    houseShare: 0.5,
    shockwaveDamage: 40,
  },
};
