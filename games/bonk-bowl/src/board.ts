import type {
  ActorProfile,
  GameEffect,
  LeaderboardEntry,
  LeaderboardScope,
} from '@platform/event-contracts';
import { EFFECTS } from './game.ts';

/**
 * Bonk Bowl's boards (the platform's leaderboard messages): **bonks this round** (fighters a
 * viewer pushed or knocked out; the stream shows its top three, with names and avatars), and
 * **crowns today** (rounds won, kept across matches of the day). Ranked by what happened in the
 * fight, never by what was spent: a gift's power only counts through what it does in the ring.
 *
 * Platform code around the game (the host keeps it, from the effects), not game state.
 */
interface Line {
  actor: ActorProfile;
  score: number;
  /** When this viewer first scored on this board: the tie-break (earlier first). */
  since: number;
}

export interface PersistedBonkBoard {
  dayKey: string;
  entries: { actor: ActorProfile; score: number; since: number }[];
}

/** Most viewers one board keeps (the lowest are dropped first). */
const MAX_LINES = 2_000;

class Board {
  private readonly lines = new Map<string, Line>();

  add(actor: ActorProfile, points: number, now: number) {
    const line = this.lines.get(actor.actorId);
    if (line) {
      line.score += points;
      line.actor = actor;
    } else this.lines.set(actor.actorId, { actor, score: points, since: now });
    if (this.lines.size > MAX_LINES) {
      const last = this.sorted().at(-1);
      if (last) this.lines.delete(last.actor.actorId);
    }
  }

  sorted(): Line[] {
    return [...this.lines.values()].sort(
      (a, b) =>
        b.score - a.score ||
        a.since - b.since ||
        (a.actor.actorId < b.actor.actorId ? -1 : a.actor.actorId > b.actor.actorId ? 1 : 0),
    );
  }

  entries(n: number): LeaderboardEntry[] {
    return this.sorted()
      .slice(0, n)
      .map((l, i) => entry(l, i));
  }

  entryOf(actorId: string): LeaderboardEntry | null {
    const sorted = this.sorted();
    const i = sorted.findIndex((l) => l.actor.actorId === actorId);
    const line = sorted[i];
    return line ? entry(line, i) : null;
  }

  clear() {
    this.lines.clear();
  }

  dump() {
    return this.sorted().map((l) => ({ actor: l.actor, score: l.score, since: l.since }));
  }

  load(entries: PersistedBonkBoard['entries']) {
    this.clear();
    for (const e of entries.slice(0, MAX_LINES))
      if (e.score > 0) this.lines.set(e.actor.actorId, { ...e });
  }
}

/** The platform's entry: what is ranked goes in `damage` (and `hits`), as on every board. */
const entry = (l: Line, i: number): LeaderboardEntry => ({
  rank: i + 1,
  actor: l.actor,
  damage: l.score,
  hits: l.score,
  giftDamage: 0,
  captures: 0,
});

export class BonkBoard {
  private readonly round = new Board();
  private readonly daily = new Board();
  private readonly format: Intl.DateTimeFormat;
  private day: string | null = null;

  constructor(options: { timeZone?: string } = {}) {
    this.format = new Intl.DateTimeFormat('en-CA', {
      timeZone: options.timeZone ?? 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  }

  dayKey(now: number): string {
    return this.format.format(now);
  }

  private roll(now: number) {
    const key = this.dayKey(now);
    if (this.day !== null && key !== this.day) this.daily.clear();
    this.day = key;
  }

  /** The effects of one message; true when what the boards show may have changed. */
  record(
    effects: readonly GameEffect[],
    now: number,
    profileOf: (actorId: string) => ActorProfile | undefined,
  ): boolean {
    this.roll(now);
    let changed = false;
    for (const e of effects) {
      if (e.type === EFFECTS.bonked || e.type === EFFECTS.houseOut) {
        const by = e.payload?.by;
        const victim = e.actorId ?? null;
        if (typeof by !== 'string' || by === victim) continue;
        const actor = profileOf(by);
        if (!actor) continue;
        this.round.add(actor, 1, now);
        changed = true;
      } else if (e.type === EFFECTS.roundWon && e.actorId) {
        const actor = e.actor ?? profileOf(e.actorId);
        if (!actor) continue;
        this.daily.add(actor, 1, now);
        changed = true;
      }
    }
    return changed;
  }

  resetRound(): void {
    this.round.clear();
  }

  top(scope: LeaderboardScope, n: number): LeaderboardEntry[] {
    return (scope === 'round' ? this.round : this.daily).entries(n);
  }

  entryOf(scope: LeaderboardScope, actorId: string): LeaderboardEntry | null {
    return (scope === 'round' ? this.round : this.daily).entryOf(actorId);
  }

  snapshot(now: number): PersistedBonkBoard {
    this.roll(now);
    return { dayKey: this.day ?? this.dayKey(now), entries: this.daily.dump() };
  }

  /** Reload a saved daily board; nothing is loaded from another day. */
  restore(saved: unknown, now: number): void {
    this.roll(now);
    const s = saved as Partial<PersistedBonkBoard> | null;
    if (!s || s.dayKey !== this.day || !Array.isArray(s.entries)) return;
    this.daily.load(s.entries);
  }
}
