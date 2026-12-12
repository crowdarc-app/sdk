import type { GameEffect, TeamId } from '@platform/event-contracts';
import { GIFT_REACTIONS, type GiftLevel, giftLevel } from '../tiers.ts';
import type { TeamLook } from '../tones.ts';
import type { Vec3 } from '../view3d.ts';
import type { Particles3D } from './particles.ts';
import type { Stage3D } from './stage.ts';

export interface GiftReactOptions {
  /** Move the camera (punch in, shake) on medium and big gifts (default true). */
  camera?: boolean;
}

/**
 * Gift reactions in 3D (ADR-041), by tier as in the 2D kit (1, 10, 100+ coins): a burst at the
 * sender's place (`at`, default the camera's aim); medium adds a camera punch and a little shake;
 * big adds confetti, a stronger punch, shake and a flash. The sender's name is the page's DOM
 * moment card, never drawn here. Calm mode removes shake, flash, punches and confetti.
 */
export class Gifts3D {
  private readonly o: {
    stage: Stage3D;
    particles: Particles3D;
    teams: Record<TeamId, TeamLook>;
  };

  constructor(o: { stage: Stage3D; particles: Particles3D; teams: Record<TeamId, TeamLook> }) {
    this.o = o;
  }

  /**
   * React to an effect sent with a gift; returns its level, or null when it was not a gift.
   * `camera: false` keeps the particles, confetti and flash but not the camera's punch and shake
   * (a game whose text sits near the edges of the play area: moving the camera slides it under the
   * page's parts).
   */
  react(
    effect: Pick<GameEffect, 'via' | 'giftTier' | 'payload' | 'teamId'>,
    at?: Vec3,
    o: GiftReactOptions = {},
  ): GiftLevel | null {
    const level = giftLevel(effect);
    if (!level) return null;
    this.at(level, at, effect.teamId ?? null, o);
    return level;
  }

  /** The reaction of a level, for a moment the game makes itself. */
  at(level: GiftLevel, at?: Vec3, team: TeamId | null = null, o: GiftReactOptions = {}): void {
    const { stage, particles } = this.o;
    const r = GIFT_REACTIONS[level];
    const motion = stage.motion;
    const where = at ?? stage.rig.pose.target;
    const tone = team ? this.o.teams[team].colors : null;
    const colors = tone ? [tone.main, tone.glow, 0xffffff] : undefined;
    particles.burst(level === 'small' ? 'sparks' : 'stars', where, {
      count: r.particles,
      ...(colors && { colors }),
      speed: level === 'big' ? 1.4 : 1,
    });
    const camera = o.camera ?? true;
    if (camera && r.zoom > 1) stage.rig.punch(r.zoom, r.holdMs, motion, where);
    if (camera && r.shake > 0) stage.rig.shake(r.shake, motion);
    if (r.flash > 0) stage.flash(r.flash * 0.6);
    if (r.confetti) {
      const above = { x: where.x, y: where.y + 3, z: where.z };
      particles.burst('confetti', above, { count: 80, radius: 2.5 });
    }
  }
}
