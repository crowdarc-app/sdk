import {
  type GameEffect,
  GameEffectSchema,
  GiftGuideRowSchema,
  MAX_GIFT_RULES,
  type SessionStatus,
  SessionStatusSchema,
} from '@platform/event-contracts';
import { z } from 'zod';

/**
 * A recorded match a catalog page plays back with no live match ("Try it"): the public state,
 * the session status and the effects, on a timeline. Recorded from a simulated match by the game's
 * own tooling (games/starter/sim/record-replay.ts); drawn by the same scene as a live match.
 */

export const REPLAY_SCHEMA_VERSION = 1;
/** Ten minutes at most. */
export const MAX_REPLAY_MS = 600_000;

const FrameSchema = z.strictObject({
  /** Milliseconds from the start of the replay. */
  t: z.number().int().min(0).max(MAX_REPLAY_MS),
  status: SessionStatusSchema.optional(),
  /** The whole public state, when it changed. */
  state: z.record(z.string(), z.unknown()).optional(),
  effects: z.array(GameEffectSchema).max(200).optional(),
});
export type ReplayFrame = z.infer<typeof FrameSchema>;

export const ReplaySchema = z
  .strictObject({
    schemaVersion: z.literal(REPLAY_SCHEMA_VERSION),
    gameId: z.string().min(1).max(64),
    gameVersion: z.string().min(1).max(32),
    /** How it was made: always simulated viewers, never a real audience. */
    recorded: z.strictObject({
      seed: z.number().int().min(0),
      viewers: z.number().int().min(1).max(5_000),
      eventsPerSecond: z.number().min(0).max(500),
      /** Resolved guide at recording time. An empty guide deliberately hides the defaults. */
      giftGuide: z.array(GiftGuideRowSchema).max(MAX_GIFT_RULES).optional(),
      settings: z.record(z.string(), z.unknown()),
    }),
    durationMs: z.number().int().min(1_000).max(MAX_REPLAY_MS),
    /** The engine clock when the replay starts: state times (`round.endsAt`) are on it. */
    engineStart: z.number().min(0),
    frames: z.array(FrameSchema).min(1).max(5_000),
  })
  .superRefine((r, ctx) => {
    const first = r.frames[0];
    if (!first?.state || !first.status || first.t !== 0)
      ctx.addIssue({
        code: 'custom',
        path: ['frames', 0],
        message: 'the first frame is at 0 and has the state and the status',
      });
    for (let i = 1; i < r.frames.length; i++) {
      if ((r.frames[i]?.t ?? 0) < (r.frames[i - 1]?.t ?? 0)) {
        ctx.addIssue({ code: 'custom', path: ['frames', i, 't'], message: 'frames go forward' });
        break;
      }
    }
    if ((r.frames.at(-1)?.t ?? 0) > r.durationMs)
      ctx.addIssue({ code: 'custom', path: ['durationMs'], message: 'a frame is after the end' });
  });
export type Replay = z.infer<typeof ReplaySchema>;

/**
 * Plays a replay forward: `advance(t)` moves to `t` (ms from the start) and returns the effects
 * passed on the way. Going back (or looping) starts again from the first frame.
 */
export class ReplayCursor {
  private next = 0;
  private at = -1;
  state: Readonly<Record<string, unknown>> = {};
  status: SessionStatus = 'lobby';
  /** Bumped whenever the state changes, like a live state version. */
  version = 0;

  readonly replay: Replay;

  constructor(replay: Replay) {
    this.replay = replay;
    this.reset();
  }

  reset(): void {
    this.next = 0;
    this.at = -1;
    this.version = 0;
    this.advance(0);
  }

  /** The engine clock at `t`. */
  engineAt(t: number): number {
    return this.replay.engineStart + t;
  }

  advance(t: number): GameEffect[] {
    if (t < this.at) this.reset();
    const effects: GameEffect[] = [];
    const frames = this.replay.frames;
    while (this.next < frames.length && (frames[this.next]?.t ?? Infinity) <= t) {
      const f = frames[this.next] as ReplayFrame;
      if (f.state) {
        this.state = f.state;
        this.version += 1;
      }
      if (f.status) this.status = f.status;
      if (f.effects && this.at >= 0) effects.push(...f.effects);
      this.next += 1;
    }
    this.at = t;
    return effects;
  }
}
