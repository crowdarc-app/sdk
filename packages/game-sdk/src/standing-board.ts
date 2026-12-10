import type {
  ActorProfile,
  GameEffect,
  LeaderboardEntry,
  LeaderboardScope,
} from '@platform/event-contracts';

interface Line {
  actor: ActorProfile;
  score: number;
  /** Successful plays on the round board, wins on the daily board. */
  count: number;
  /** Points directly awarded by gifts. */
  gift: number;
  /** When this viewer first scored on this board: the tie-break (earlier first). */
  since: number;
}

export interface PersistedStandingBoard {
  dayKey: string;
  entries: Line[];
  round?: Line[];
}

/** Most viewers one board keeps (the lowest are dropped first). */
const MAX_LINES = 2_000;

class Board {
  private readonly latestScore: boolean;
  private readonly shareRanks: boolean;
  constructor(latestScore = false, shareRanks = false) {
    this.shareRanks = shareRanks;
    this.latestScore = latestScore;
  }
  private readonly lines = new Map<string, Line>();

  set(actor: ActorProfile, score: number, count: number, gift: number, now: number) {
    const line = this.lines.get(actor.actorId);
    if (line) {
      line.score = this.latestScore ? score : Math.max(line.score, score);
      line.count = Math.max(line.count, count);
      line.gift = Math.max(line.gift, gift);
      line.actor = actor;
    } else this.lines.set(actor.actorId, { actor, score, count, gift, since: now });
    this.trim();
  }

  add(actor: ActorProfile, now: number) {
    const line = this.lines.get(actor.actorId);
    if (line) {
      line.score += 1;
      line.count += 1;
      line.actor = actor;
    } else this.lines.set(actor.actorId, { actor, score: 1, count: 1, gift: 0, since: now });
    this.trim();
  }

  private trim() {
    if (this.lines.size <= MAX_LINES) return;
    const last = this.sorted().at(-1);
    if (last) this.lines.delete(last.actor.actorId);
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
    let rankIndex = 0;
    return this.sorted()
      .slice(0, n)
      .map((line, i, lines) => {
        if (!this.shareRanks || lines[i - 1]?.score !== line.score) rankIndex = i;
        return entry(line, rankIndex);
      });
  }

  entryOf(actorId: string): LeaderboardEntry | null {
    const sorted = this.sorted();
    const i = sorted.findIndex((l) => l.actor.actorId === actorId);
    const line = sorted[i];
    return line
      ? entry(line, this.shareRanks ? sorted.findIndex((row) => row.score === line.score) : i)
      : null;
  }

  clear() {
    this.lines.clear();
  }

  dump(): Line[] {
    return this.sorted().map((l) => ({ ...l }));
  }

  load(entries: readonly Line[], keepZero = false) {
    this.clear();
    for (const e of entries.slice(0, MAX_LINES))
      if (e.score > 0 || (keepZero && e.score === 0)) this.lines.set(e.actor.actorId, { ...e });
  }
}

/** The platform's entry: what is ranked goes in `damage`, as on every board. */
const entry = (l: Line, i: number): LeaderboardEntry => ({
  rank: i + 1,
  actor: l.actor,
  damage: l.score,
  hits: l.count,
  giftDamage: Math.min(l.gift, l.score),
  captures: 0,
});

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

export class StandingBoard {
  private readonly round: Board;
  private readonly daily = new Board();
  private readonly format: Intl.DateTimeFormat;
  private day: string | null = null;

  private readonly events: {
    standing: string;
    won: string;
    countKey: string;
    orderKey?: string;
    saveRound?: boolean;
    /** Equal round scores share a place; display order still uses the normal tie-break. */
    shareRoundRanks?: boolean;
    /** Round standings can go down as well as up. */
    latestScore?: boolean;
  };

  constructor(events: StandingBoard['events'], options: { timeZone?: string } = {}) {
    this.round = new Board(events.latestScore, events.shareRoundRanks);
    this.events = events;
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
      if (!e.actorId) continue;
      if (e.type === this.events.standing) {
        const actor = e.actor ?? profileOf(e.actorId);
        if (!actor) continue;
        const order = this.events.orderKey ? e.payload?.[this.events.orderKey] : undefined;
        this.round.set(
          actor,
          num(e.amount),
          num(e.payload?.[this.events.countKey]),
          num(e.payload?.gift),
          typeof order === 'number' && Number.isFinite(order) ? order : now,
        );
        changed = true;
      } else if (e.type === this.events.won) {
        const actor = e.actor ?? profileOf(e.actorId);
        if (!actor) continue;
        this.daily.add(actor, now);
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

  snapshot(now: number): PersistedStandingBoard {
    this.roll(now);
    return {
      dayKey: this.day ?? this.dayKey(now),
      entries: this.daily.dump(),
      ...(this.events.saveRound && { round: this.round.dump() }),
    };
  }

  /** Reload a saved daily board; nothing is loaded from another day. */
  restore(saved: unknown, now: number): void {
    this.roll(now);
    const s = saved as Partial<PersistedStandingBoard> | null;
    const valid = (e: Line) =>
      e &&
      typeof e === 'object' &&
      typeof e.actor?.actorId === 'string' &&
      typeof e.score === 'number';
    if (this.events.saveRound && Array.isArray(s?.round))
      this.round.load(s.round.filter(valid), true);
    if (s && s.dayKey === this.day && Array.isArray(s.entries))
      this.daily.load(s.entries.filter(valid));
  }
}
