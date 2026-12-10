import {
  type GameAction,
  type GameEffect,
  GiftPayloadSchema,
  giftTierOf,
  type LiveEvent,
  type RejectReason,
  type TeamId,
  TeamIdSchema,
} from '@platform/event-contracts';
import {
  defineGame,
  deriveSeed,
  type GameModule,
  GIFT_THANKS,
  type ReduceResult,
  type Rng,
  resolveGift,
  type ValidationResult,
} from '@platform/game-sdk';
import { z } from 'zod';
import { parseCommand } from './commands.ts';
import { type BonkBowlConfig, DEFAULT_CONFIG, MAX_STEPS, STEP_MS } from './config.ts';
import { GIFT_ACTIONS, type GiftPower, isGiftPower } from './gifts.ts';
import { MANIFEST } from './manifest.ts';
import {
  dash,
  emptyLog,
  radiusAt,
  type StepLog,
  shockwave,
  sizeOf,
  step,
  type World,
  worldOf,
} from './physics.ts';
import type {
  BonkBowlPublicState,
  BonkBowlState,
  Fighter,
  FighterKind,
  PlayerState,
  PublicFighter,
} from './state.ts';

/** Action and effect types are namespaced with the game id: `<gameId>.<name>`. */
export const ACTIONS = {
  /** JOIN, BONK, RED, BLUE (or the website's buttons): drop in, or dash when already in. */
  bonk: 'bonk-bowl.bonk',
  like: 'bonk-bowl.like',
  gift: 'bonk-bowl.gift',
} as const;

export const EFFECTS = {
  roundStarted: 'bonk-bowl.round_started',
  droppedIn: 'bonk-bowl.dropped_in',
  /** The ring is full (or closed): the viewer waits for a spot, or for the next round. */
  waiting: 'bonk-bowl.waiting',
  /** A viewer's BONK: their fighter dashes at the nearest rival. */
  lunged: 'bonk-bowl.lunged',
  liked: 'bonk-bowl.liked',
  /** A viewer's fighter left the ring (pushed out, or out of health). */
  bonked: 'bonk-bowl.bonked',
  /** A house fighter or a helper left the ring (bonked, made room, or its time was up). */
  houseOut: 'bonk-bowl.house_out',
  /** A hard bump between rivals: where the stream can show a "BONK!". */
  bump: 'bonk-bowl.bump',
  shielded: 'bonk-bowl.shielded',
  grew: 'bonk-bowl.grew',
  powerDash: 'bonk-bowl.power_dash',
  shockwave: 'bonk-bowl.shockwave',
  summoned: 'bonk-bowl.summoned',
  /** A gift that changed nothing in the fight (powers off, too soon, not in the ring): thanked. */
  cheered: 'bonk-bowl.cheered',
  ringClosed: 'bonk-bowl.ring_closed',
  bossEntered: 'bonk-bowl.boss_entered',
  bossStomp: 'bonk-bowl.boss_stomp',
  bossDown: 'bonk-bowl.boss_down',
  /** Everyone for themselves: the last one standing (or the healthiest when time is up). */
  roundWon: 'bonk-bowl.round_won',
  teamWon: 'bonk-bowl.team_won',
  bossWon: 'bonk-bowl.boss_won',
  noWinner: 'bonk-bowl.no_winner',
} as const;

/** What each gift power is called on screen (the gift moment's second line). */
export const POWER_WORDS: Record<GiftPower, string> = {
  shield: 'Shield up!',
  grow: 'Grows huge!',
  dash: 'Power dash!',
  shockwave: 'Shockwave!',
  summon: 'Two helpers drop in!',
};

/**
 * One stable action id per provider event: a provider that delivers the same event twice gives
 * the same id, and the session applies an action id at most once. Ids are at most 128 characters.
 */
export function actionIdFor(event: LiveEvent): string {
  const raw = `${event.provider}:${event.externalEventId ?? event.eventId}`;
  return raw.length <= 128 ? raw : `${event.provider}:h${deriveSeed(0, raw).toString(36)}`;
}

/** What a website player may send as a `web.action` payload. Anything else is ignored. */
export const WebActionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('join'), team: TeamIdSchema.optional() }),
  z.strictObject({ action: z.literal('bonk') }),
]);

/** `join: true`: the website's join, which never dashes (a page sends it again every round). */
const BonkParamsSchema = z.strictObject({
  via: z.enum(['comment', 'web']),
  join: z.literal(true).optional(),
});
/**
 * `power`: what the creator's gift rules make of the gift (`mapEvent` asks `resolveGift`): one of
 * `GIFT_ACTIONS`, or `thanks`. An action without it (from before gift rules) is worked out again
 * from the gift's name and coins.
 */
const GiftParamsSchema = z.strictObject({
  giftName: z.string().min(1).max(40),
  coinValue: z.number().int().min(0),
  power: z.string().min(1).max(40).optional(),
});

type Intent =
  | { kind: 'bonk'; team: TeamId | null; joinOnly: boolean }
  | { kind: 'like' }
  | {
      kind: 'gift';
      giftName: string;
      coinValue: number;
      power: GiftPower | typeof GIFT_THANKS | null;
    };

type Refusal = Extract<ValidationResult, { ok: false }>;
const refuse = (reason: RejectReason, message?: string): Refusal => ({
  ok: false,
  reason,
  message,
});
const OK: ValidationResult = { ok: true };

/** Actions are untrusted input, even the ones `mapEvent` builds: the shape is checked again. */
function readIntent(action: GameAction): Intent | Refusal {
  switch (action.type) {
    case ACTIONS.bonk: {
      const p = BonkParamsSchema.safeParse(action.params ?? { via: 'comment' });
      return p.success
        ? {
            kind: 'bonk',
            team: action.teamId ?? null,
            joinOnly: p.data.join === true,
          }
        : refuse('invalid_schema');
    }
    case ACTIONS.like:
      return action.params === undefined || Object.keys(action.params).length === 0
        ? { kind: 'like' }
        : refuse('invalid_schema');
    case ACTIONS.gift: {
      const p = GiftParamsSchema.safeParse(action.params);
      if (!p.success) return refuse('invalid_schema');
      const { giftName, coinValue, power } = p.data;
      // Checked again here: only a power the game has, or a thank-you.
      if (power !== undefined && power !== GIFT_THANKS && !isGiftPower(power))
        return refuse('invalid_schema');
      return { kind: 'gift', giftName, coinValue, power: power ?? null };
    }
    default:
      return refuse('unknown_action');
  }
}

const fresh = (): PlayerState => ({
  fighter: null,
  team: null,
  queued: false,
  backAt: 0,
  dashAt: 0,
  likeAt: 0,
  giftAt: 0,
  bonks: 0,
  outs: 0,
});

/** Whole units for screens; never `-0` (JSON would send it as 0, and a client would differ). */
const round1 = (n: number) => Math.round(n) || 0;
const seconds = (ms: number) => `${Math.ceil(ms / 100) / 10}s`;
const unit = (x: number, y: number): [number, number] => {
  const d = Math.hypot(x, y);
  return d > 1e-9 ? [x / d, y / d] : [0, 0];
};

/** Most viewers the stream's tally keeps (the rest are forgotten, fewest wins first). */
const MAX_CROWNS = 50;

/** One tick's (or one action's) work in progress: a state we own, and a world to move. */
interface Work {
  s: BonkBowlState;
  world: World;
  /** Copied on the first change, so an untouched map stays the same object. */
  players: Record<string, PlayerState>;
  playersCopied: boolean;
  effects: GameEffect[];
  now: number;
  rng: Rng;
}

/**
 * Build Bonk Bowl. Every rule is a pure function of (state, action, now, rng): no clock, no
 * `Math.random()`, no I/O. The rules in plain words are in games/bonk-bowl/README.md.
 */
export function createBonkBowl(
  overrides: Partial<BonkBowlConfig> = {},
): Readonly<GameModule<BonkBowlState>> {
  const config: BonkBowlConfig = { ...DEFAULT_CONFIG, ...overrides };
  const teams = config.mode === 'teams';
  const R0 = config.ring.radius;

  const isBossRound = (index: number) => config.bossEvery > 0 && index % config.bossEvery === 0;

  /**
   * What a gift does by the creator's rules (ADR-034): a power, or a thank-you when no rule covers
   * it or its rule says so. Without the gift's id (an action from before gift rules), a rule for
   * one gift matches by its name.
   */
  const rules = config.gifts.rules;
  const powerOfGift = (gift: {
    giftId?: string;
    giftName: string;
    coinValue: number;
  }): GiftPower | typeof GIFT_THANKS => {
    const r = resolveGift(rules, { giftId: gift.giftId ?? '', ...gift }, GIFT_ACTIONS);
    return r && isGiftPower(r.action) ? r.action : GIFT_THANKS;
  };

  // ---- working on a state ----------------------------------------------------------------------

  const begin = (s: BonkBowlState, now: number, rng: Rng): Work => ({
    s: { ...s },
    world: worldOf(s.fighters, s.boss, s.ringRadius, s.round.kind, teams),
    players: s.players,
    playersCopied: false,
    effects: [],
    now,
    rng,
  });

  const setPlayer = (w: Work, actorId: string, p: PlayerState) => {
    if (!w.playersCopied) {
      w.players = { ...w.players };
      w.playersCopied = true;
    }
    w.players[actorId] = p;
  };

  /** The state the work ends with: fighters rebuilt from the world, in the world's order. */
  const finish = (w: Work): BonkBowlState => {
    const fighters: Record<string, Fighter> = {};
    for (const id of w.world.ids) fighters[id] = w.world.bodies[id] as Fighter;
    return { ...w.s, fighters, boss: w.world.boss, players: w.players };
  };

  const isOpen = (s: BonkBowlState) => s.round.phase === 'active' && !s.closed;

  /** Viewers' and house fighters (helpers are extra, up to `maxHelpers`). */
  const bodies = (world: World) =>
    world.ids.reduce((n, id) => n + (world.bodies[id]?.kind === 'helper' ? 0 : 1), 0);

  /** Whether a viewer can drop in now: a free spot, or a house fighter who can step out. */
  const hasRoom = (s: BonkBowlState) => {
    const all = Object.values(s.fighters);
    return (
      all.filter((f) => f.kind !== 'helper').length < config.ringCap ||
      all.some((f) => f.kind === 'house')
    );
  };

  const sideCount = (world: World, team: TeamId) =>
    world.ids.reduce((n, id) => n + (world.bodies[id]?.team === team ? 1 : 0), 0);
  const smallerSide = (world: World): TeamId =>
    sideCount(world, 'red') <= sideCount(world, 'blue') ? 'red' : 'blue';

  /** A free spot: a random point in the ring away from everyone (red on the left in team mode). */
  const spawnPoint = (world: World, rng: Rng, team: TeamId | null) => {
    const reach = world.radius * 0.75;
    let best = { x: 0, y: 0 };
    for (let i = 0; i < 10; i++) {
      let x = (rng.next() * 2 - 1) * reach;
      const y = (rng.next() * 2 - 1) * reach;
      if (x * x + y * y > reach * reach) continue;
      if (team === 'red') x = -Math.abs(x);
      if (team === 'blue') x = Math.abs(x);
      best = { x, y };
      const clear = world.ids.every((id) => {
        const f = world.bodies[id] as Fighter;
        return (f.x - x) ** 2 + (f.y - y) ** 2 > 100 * 100;
      });
      if (clear) break;
    }
    return best;
  };

  const newFighter = (
    w: Work,
    kind: FighterKind,
    actorId: string | null,
    team: TeamId | null,
    at: { x: number; y: number },
  ): string => {
    const id = `f${w.s.nextId}`;
    w.s.nextId += 1;
    const hp = config.fighter.hp[kind];
    w.world.bodies[id] = {
      kind,
      actorId,
      team,
      x: at.x,
      y: at.y,
      vx: 0,
      vy: 0,
      hp,
      maxHp: hp,
      shieldUntil: 0,
      growUntil: 0,
      powerUntil: 0,
      expiresAt: kind === 'helper' ? w.now + config.powers.helperMs : 0,
      nextDashAt: w.now + w.rng.int(600, config.fighter.autoDashMs.max),
      target: null,
      retargetAt: w.now,
      lastBy: null,
      lastAt: 0,
      look: kind === 'viewer' ? 0 : w.s.nextId % 8,
    };
    w.world.ids.push(id);
    return id;
  };

  /** A viewer's fighter drops into the ring now. */
  const dropIn = (w: Work, actorId: string): string => {
    const p = w.players[actorId] ?? fresh();
    const team = teams ? (p.team ?? smallerSide(w.world)) : null;
    const id = newFighter(w, 'viewer', actorId, team, spawnPoint(w.world, w.rng, team));
    setPlayer(w, actorId, { ...p, fighter: id, team, queued: false });
    const first = p.outs === 0;
    if (first) w.s.viewersIn += 1;
    const boss = w.world.boss;
    if (first && boss && boss.maxHp < config.boss.maxHp) {
      const more = Math.min(config.boss.hpPerViewer, config.boss.maxHp - boss.maxHp);
      boss.maxHp += more;
      boss.hp += more;
    }
    const f = w.world.bodies[id] as Fighter;
    w.effects.push({
      type: EFFECTS.droppedIn,
      ...(team && { teamId: team }),
      actorId,
      payload: { fighter: id, x: round1(f.x), y: round1(f.y) },
    });
    return id;
  };

  /** A house fighter steps out so a waiting viewer can drop in (true when one did). */
  const makeRoom = (w: Work): boolean => {
    const id = w.world.ids.find((i) => w.world.bodies[i]?.kind === 'house');
    if (id === undefined) return false;
    const f = w.world.bodies[id] as Fighter;
    w.effects.push({
      type: EFFECTS.houseOut,
      payload: { fighter: id, kind: f.kind, how: 'room', by: null, x: round1(f.x), y: round1(f.y) },
    });
    delete w.world.bodies[id];
    w.world.ids = w.world.ids.filter((i) => i !== id);
    return true;
  };

  /** Into the ring if there is (or can be made) room, else wait in the queue. */
  const enter = (w: Work, actorId: string, front: boolean): string | null => {
    if (bodies(w.world) < config.ringCap || makeRoom(w)) return dropIn(w, actorId);
    queueUp(w, actorId, front, false);
    return null;
  };

  /** Wait for a spot (this round) or for the next round (`next`). */
  const queueUp = (w: Work, actorId: string, front: boolean, next: boolean) => {
    const p = w.players[actorId] ?? fresh();
    const queue = w.s.queue.filter((id) => id !== actorId);
    if (front) queue.unshift(actorId);
    else queue.push(actorId);
    w.s.queue = queue;
    setPlayer(w, actorId, { ...p, queued: true });
    w.effects.push({
      type: EFFECTS.waiting,
      ...(p.team && { teamId: p.team }),
      actorId,
      payload: { place: queue.indexOf(actorId) + 1, next },
    });
  };

  /** Fill the ring from the queue, then with house fighters (only while the ring is open). */
  const fill = (w: Work, burst: number) => {
    const eligible = (id: string) => config.rejoin.enabled || !w.players[id]?.outs;
    let dropped = 0;
    while (w.s.queue.length > 0 && dropped < burst) {
      // A knocked-out viewer queued for the next round keeps their place even if a slot opens.
      const next = w.s.queue.find(eligible);
      if (next === undefined || (bodies(w.world) >= config.ringCap && !makeRoom(w))) break;
      w.s.queue = w.s.queue.filter((id) => id !== next);
      dropIn(w, next);
      dropped += 1;
    }
    let house = 0;
    const want = w.s.queue.some(eligible) ? 0 : Math.min(config.houseMin, config.ringCap);
    while (bodies(w.world) < want && house < burst) {
      const team = teams ? smallerSide(w.world) : null;
      newFighter(w, 'house', null, team, spawnPoint(w.world, w.rng, team));
      house += 1;
    }
  };

  // ---- the end of a round ------------------------------------------------------------------------

  const viewersStanding = (world: World) =>
    world.ids.filter((id) => world.bodies[id]?.kind === 'viewer');

  /** The sides still standing: actor ids (everyone for themselves) or teams. */
  const sides = (world: World): string[] => {
    const out = new Set<string>();
    for (const id of viewersStanding(world)) {
      const f = world.bodies[id] as Fighter;
      out.add(teams ? (f.team as string) : (f.actorId as string));
    }
    return [...out];
  };

  const endRound = (w: Work, winner: string, winnerTeam: TeamId | null) => {
    const s = w.s;
    s.round = { ...s.round, phase: 'ended', winner, winnerTeam };
    const index = s.round.index;
    if (winner === 'crowd' || winner === 'boss') {
      if (winner === 'boss') w.effects.push({ type: EFFECTS.bossWon, payload: { round: index } });
      return;
    }
    if (winner === 'draw') {
      w.effects.push({ type: EFFECTS.noWinner, payload: { round: index } });
      return;
    }
    if (winnerTeam) {
      s.teamWins = { ...s.teamWins, [winnerTeam]: s.teamWins[winnerTeam] + 1 };
      w.effects.push({
        type: EFFECTS.teamWon,
        teamId: winnerTeam,
        payload: { round: index, wins: s.teamWins[winnerTeam] },
      });
      return;
    }
    const wins = (s.crowns[winner] ?? 0) + 1;
    let crowns = { ...s.crowns, [winner]: wins };
    const ranked = Object.entries(crowns).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    if (ranked.length > MAX_CROWNS) crowns = Object.fromEntries(ranked.slice(0, MAX_CROWNS));
    s.crowns = crowns;
    s.champion = winner;
    const fid = w.players[winner]?.fighter;
    w.effects.push({
      type: EFFECTS.roundWon,
      actorId: winner,
      payload: { round: index, wins, fighter: fid ?? null },
    });
  };

  /** Time is up in a brawl: the healthiest viewer (or side) standing wins. */
  const timeUp = (w: Work) => {
    const standing = viewersStanding(w.world).map((id) => w.world.bodies[id] as Fighter);
    if (teams) {
      const score = (t: TeamId) => {
        const mine = standing.filter((f) => f.team === t);
        return [mine.length, mine.reduce((n, f) => n + f.hp, 0)] as const;
      };
      const [rn, rh] = score('red');
      const [bn, bh] = score('blue');
      const winner =
        rn !== bn ? (rn > bn ? 'red' : 'blue') : rh !== bh ? (rh > bh ? 'red' : 'blue') : null;
      return endRound(w, winner ?? 'draw', winner);
    }
    let best: Fighter | null = null;
    for (const f of standing) {
      if (!best) best = f;
      else {
        const bonks = (x: Fighter) => w.players[x.actorId as string]?.bonks ?? 0;
        if (f.hp > best.hp || (f.hp === best.hp && bonks(f) > bonks(best))) best = f;
      }
    }
    endRound(w, best?.actorId ?? 'draw', null);
  };

  // ---- a tick ----------------------------------------------------------------------------------

  const startRound = (s: BonkBowlState, now: number, rng: Rng): ReduceResult<BonkBowlState> => {
    const w = begin(s, now, rng);
    const endsAt = now + config.roundMs;
    const closesAt = now + Math.round(config.roundMs * config.closeShare);
    w.s.round = { ...s.round, phase: 'active', startedAt: now, endsAt, closesAt };
    w.s.simAt = now;
    w.effects.push({
      type: EFFECTS.roundStarted,
      payload: { round: s.round.index, kind: s.round.kind, endsAt, closesAt },
    });
    if (s.round.kind === 'boss') {
      w.world.boss = {
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        hp: config.boss.baseHp,
        maxHp: config.boss.baseHp,
        nextStompAt: now + config.boss.stompMs,
        target: null,
        retargetAt: now,
        lastBy: null,
      };
      w.effects.push({ type: EFFECTS.bossEntered, payload: { hp: config.boss.baseHp } });
    }
    fill(w, config.ringCap);
    return { state: finish(w), effects: w.effects };
  };

  const play = (s: BonkBowlState, now: number, rng: Rng): ReduceResult<BonkBowlState> => {
    if (now - s.simAt < STEP_MS) return { state: s };
    const w = begin(s, now, rng);
    // A server that stalled skips time rather than catching up all at once.
    let at = Math.max(s.simAt, now - MAX_STEPS * STEP_MS);
    const log: StepLog = emptyLog();
    while (at + STEP_MS <= now) {
      at += STEP_MS;
      w.world.radius = radiusAt(config, s.round, at);
      step(w.world, config, at, rng, log);
    }
    w.s.simAt = at;
    w.s.ringRadius = w.world.radius;

    // Helpers whose time is up leave.
    for (const id of [...w.world.ids]) {
      const f = w.world.bodies[id] as Fighter;
      if (f.kind !== 'helper' || f.expiresAt > now) continue;
      w.effects.push({
        type: EFFECTS.houseOut,
        payload: {
          fighter: id,
          kind: f.kind,
          how: 'gone',
          by: null,
          x: round1(f.x),
          y: round1(f.y),
        },
      });
      delete w.world.bodies[id];
      w.world.ids = w.world.ids.filter((i) => i !== id);
    }

    // Who went out, and who bonked them.
    for (const out of log.outs) {
      const f = out.fighter;
      const where = { fighter: out.id, how: out.how, by: out.by, x: round1(f.x), y: round1(f.y) };
      if (f.kind === 'viewer' && f.actorId !== null) {
        const p = w.players[f.actorId] ?? fresh();
        setPlayer(w, f.actorId, {
          ...p,
          fighter: null,
          outs: p.outs + 1,
          backAt: now + config.rejoin.afterMs,
        });
        w.s.knockouts += 1;
        w.effects.push({
          type: EFFECTS.bonked,
          ...(f.team && { teamId: f.team }),
          actorId: f.actorId,
          payload: where,
        });
      } else {
        w.effects.push({ type: EFFECTS.houseOut, payload: { ...where, kind: f.kind } });
      }
      const by = out.by !== null ? w.players[out.by] : undefined;
      if (by && out.by !== f.actorId)
        setPlayer(w, out.by as string, { ...by, bonks: by.bonks + 1 });
    }
    for (const b of log.bumps.slice(0, 3))
      w.effects.push({
        type: EFFECTS.bump,
        payload: {
          first: b.first,
          second: b.second,
          x: round1(b.x),
          y: round1(b.y),
          speed: round1(b.speed),
        },
      });
    for (const st of log.stomps)
      w.effects.push({ type: EFFECTS.bossStomp, payload: { x: round1(st.x), y: round1(st.y) } });

    // The ring closes: nobody new drops in, and the last side standing wins.
    if (!w.s.closed && w.s.round.closesAt !== null && now >= w.s.round.closesAt) {
      w.s.closed = true;
      w.s.contested = sides(w.world).length >= 2;
      w.effects.push({
        type: EFFECTS.ringClosed,
        payload: { standing: viewersStanding(w.world).length },
      });
    }
    if (!w.s.closed) fill(w, 4);

    // The end.
    const boss = w.world.boss;
    if (boss && boss.hp <= 0) {
      boss.hp = 0;
      w.effects.push({
        type: EFFECTS.bossDown,
        ...(boss.lastBy && { actorId: boss.lastBy }),
        payload: { round: w.s.round.index, viewers: w.s.viewersIn },
      });
      endRound(w, 'crowd', null);
    } else if (boss) {
      const nobody = w.s.closed && viewersStanding(w.world).length === 0;
      if (nobody || now >= (w.s.round.endsAt ?? now)) endRound(w, 'boss', null);
    } else if (
      w.s.closed &&
      (w.s.contested ? sides(w.world).length <= 1 : sides(w.world).length === 0)
    ) {
      const [last] = sides(w.world);
      if (last === undefined) endRound(w, 'draw', null);
      else endRound(w, last, teams ? (last as TeamId) : null);
    } else if (now >= (w.s.round.endsAt ?? now)) timeUp(w);

    return { state: finish(w), effects: w.effects };
  };

  // ---- powers ----------------------------------------------------------------------------------

  /** A gift's power on the sender's fighter (in the ring). Returns the effect it makes. */
  const power = (w: Work, id: string, what: GiftPower): { type: string; say: string } => {
    const f = w.world.bodies[id] as Fighter;
    const P = config.powers;
    const now = w.now;
    const shield = () => {
      f.shieldUntil = Math.max(f.shieldUntil, now + P.shieldMs);
      return { type: EFFECTS.shielded, say: POWER_WORDS.shield };
    };
    if (what === 'shield') return shield();
    if (what === 'grow') {
      f.growUntil = now + P.growMs;
      f.hp = Math.min(f.maxHp, f.hp + P.growHeal);
      return { type: EFFECTS.grew, say: POWER_WORDS.grow };
    }
    if (what === 'dash') {
      f.powerUntil = now + P.powerMs;
      f.shieldUntil = Math.max(f.shieldUntil, now + 1_500);
      dash(w.world, f, P.powerDashSpeed);
      return { type: EFFECTS.powerDash, say: POWER_WORDS.dash };
    }
    if (what === 'shockwave') {
      // In a boss round it only hits the boss: everyone else is on the sender's side.
      if (w.world.kind !== 'boss')
        shockwave(w.world, config, now, f, {
          radius: P.shockwaveRadius,
          speed: P.shockwaveSpeed,
          damage: P.shockwaveDamage,
          source: f,
          skip: id,
          credit: f.actorId,
        });
      f.shieldUntil = Math.max(f.shieldUntil, now + 3_000);
      const boss = w.world.boss;
      if (
        boss &&
        Math.hypot(boss.x - f.x, boss.y - f.y) <= P.shockwaveRadius + config.boss.radius
      ) {
        boss.hp -= config.boss.shockwaveDamage;
        if (f.actorId) boss.lastBy = f.actorId;
      }
      return { type: EFFECTS.shockwave, say: POWER_WORDS.shockwave };
    }
    const helpers = w.world.ids.filter((i) => w.world.bodies[i]?.kind === 'helper').length;
    if (helpers + P.helpers > P.maxHelpers) return shield();
    const r = sizeOf(config, f, now) + config.fighter.radius.helper + 6;
    const [ux, uy] = unit(f.x, f.y);
    for (const side of [1, -1]) {
      // Beside the sender, across the line to the middle.
      newFighter(w, 'helper', f.actorId, f.team, {
        x: f.x - uy * r * side,
        y: f.y + ux * r * side,
      });
    }
    return { type: EFFECTS.summoned, say: POWER_WORDS.summon };
  };

  /** A like uses ordinary admission until the viewer has a fighter, then it heals. */
  const intentFor = (s: BonkBowlState, action: GameAction): Intent | Refusal => {
    const intent = readIntent(action);
    if ('ok' in intent || intent.kind !== 'like') return intent;
    if (!config.likes.enabled) return refuse('game_rejected', 'likes are off in this match');
    const id = s.players[action.actorId]?.fighter;
    return s.round.phase === 'active' && id && s.fighters[id]
      ? intent
      : { kind: 'bonk', team: null, joinOnly: true };
  };

  // ---- the module ------------------------------------------------------------------------------

  const module: GameModule<BonkBowlState> = {
    manifest: MANIFEST,
    lobbyActions: [ACTIONS.bonk, ACTIONS.like],

    createInitialState(_seed, previous) {
      const index = (previous?.round.index ?? 0) + 1;
      // Viewers still waiting (or who asked during the pause) are first in the next round.
      const queue = (previous?.queue ?? []).slice(0, config.queueCap);
      const players: Record<string, PlayerState> = {};
      for (const id of queue)
        players[id] = { ...fresh(), queued: true, team: previous?.players[id]?.team ?? null };
      return {
        round: {
          index,
          phase: 'waiting',
          kind: isBossRound(index) ? 'boss' : 'brawl',
          startedAt: null,
          endsAt: null,
          closesAt: null,
          winner: null,
          winnerTeam: null,
        },
        simAt: 0,
        ringRadius: R0,
        nextId: 1,
        fighters: {},
        boss: null,
        queue,
        players,
        knockouts: 0,
        viewersIn: 0,
        closed: false,
        contested: false,
        crowns: previous?.crowns ?? {},
        teamWins: previous?.teamWins ?? { red: 0, blue: 0 },
        champion: previous?.champion ?? null,
      };
    },

    mapEvent(event) {
      if (!event.actorId) return [];
      const base = {
        schemaVersion: 1 as const,
        actionId: actionIdFor(event),
        sessionId: event.sessionId,
        actorId: event.actorId,
      };
      const bonk = (
        via: 'comment' | 'web',
        team: TeamId | null | undefined,
        join = false,
      ): GameAction => ({
        ...base,
        type: ACTIONS.bonk,
        params: join ? { via, join } : { via },
        ...(team && { teamId: team }),
      });
      switch (event.type) {
        case 'comment': {
          const command = parseCommand(event.payload.text, config.joinWord);
          return command ? [bonk('comment', command.team)] : [];
        }
        case 'web.action': {
          const web = WebActionSchema.safeParse(event.payload);
          if (!web.success) return [];
          return web.data.action === 'join'
            ? [bonk('web', web.data.team, true)]
            : [bonk('web', null)];
        }
        case 'like':
          return [{ ...base, type: ACTIONS.like }];
        case 'gift': {
          // A streak of cheap gifts arrives as updates; only the final one counts, once.
          const gift = GiftPayloadSchema.safeParse(event.payload);
          if (!gift.success || !gift.data.streakEnd) return [];
          const { giftName, coinValue } = gift.data;
          const power = powerOfGift(gift.data);
          return [{ ...base, type: ACTIONS.gift, params: { giftName, coinValue, power } }];
        }
        default:
          return []; // follows and shares do nothing
      }
    },

    validateAction(ctx, action) {
      const intent = intentFor(ctx.state, action);
      if ('ok' in intent) return intent;
      const s = ctx.state;
      const p = s.players[action.actorId];
      const inRing = s.round.phase === 'active' && p?.fighter && s.fighters[p.fighter];
      const queueFull = s.queue.length >= config.queueCap;
      switch (intent.kind) {
        case 'bonk': {
          // Already in (or in line): a website join changes nothing, and is not an error.
          if (intent.joinOnly && (inRing || p?.queued)) return OK;
          if (inRing)
            return p && p.dashAt > ctx.now
              ? refuse('cooldown', `bonk again in ${seconds(p.dashAt - ctx.now)}`)
              : OK;
          if (p?.queued) return refuse('game_rejected', 'you are waiting for a spot');
          const back = isOpen(s) && config.rejoin.enabled && p !== undefined && p.backAt > ctx.now;
          if (back) return refuse('cooldown', `back in the ring in ${seconds(p.backAt - ctx.now)}`);
          const dropsIn = isOpen(s) && (!p?.outs || config.rejoin.enabled) && hasRoom(s);
          if (queueFull && !dropsIn)
            return refuse('game_rejected', 'the ring is full: try again soon');
          return OK;
        }
        case 'like':
          return p && p.likeAt > ctx.now ? refuse('game_rejected') : OK;
        case 'gift':
          // Every gift is at least thanked.
          return OK;
      }
    },

    reduceAction(ctx, action): ReduceResult<BonkBowlState> {
      // The runtime only calls this after validateAction said ok for the same ctx and action.
      const intent = intentFor(ctx.state, action);
      if ('ok' in intent) return { state: ctx.state };
      const { actorId } = action;
      const s = ctx.state;
      const w = begin(s, ctx.now, ctx.rng);
      let p = w.players[actorId] ?? fresh();
      // A side named before the first drop-in is kept for the round (team mode only).
      if (teams && intent.kind === 'bonk' && intent.team && !p.fighter && !p.queued && p.outs === 0)
        p = { ...p, team: intent.team };
      setPlayer(w, actorId, p);
      const fid = p.fighter && w.world.bodies[p.fighter] ? p.fighter : null;
      const active = s.round.phase === 'active';
      const canEnter = isOpen(s) && (p.outs === 0 || config.rejoin.enabled);
      /** Not this round: the lobby counts for the first round, otherwise it is the next one. */
      const later = s.round.phase !== 'waiting';

      if (intent.kind === 'bonk') {
        if (intent.joinOnly && ((active && fid) || p.queued)) return { state: s };
        if (active && fid) {
          dash(w.world, w.world.bodies[fid] as Fighter, config.fighter.dashSpeed);
          setPlayer(w, actorId, { ...p, dashAt: ctx.now + config.bonk.cooldownMs });
          w.effects.push({
            type: EFFECTS.lunged,
            ...(p.team && { teamId: p.team }),
            actorId,
            payload: { fighter: fid },
          });
        } else if (canEnter) {
          enter(w, actorId, false);
        } else {
          // The lobby, the pause between rounds, a closed ring: in at the start of a round.
          queueUp(w, actorId, false, later);
        }
        return { state: finish(w), effects: w.effects };
      }

      if (intent.kind === 'like') {
        const f = fid ? (w.world.bodies[fid] as Fighter) : null;
        if (!f) return { state: s };
        const healed = Math.min(f.maxHp, f.hp + config.likes.heal) - f.hp;
        f.hp += healed;
        setPlayer(w, actorId, { ...p, likeAt: ctx.now + config.likes.cooldownMs });
        w.effects.push({
          type: EFFECTS.liked,
          actorId,
          amount: round1(healed),
          payload: { fighter: fid },
        });
        return { state: finish(w), effects: w.effects };
      }

      // A gift: the power its rule gives (or a thank-you).
      const what = intent.power ?? powerOfGift(intent);
      // The platform's tier (1, 10, 100… coins) sizes the reaction on every screen; the power is
      // the creator's rule above. Keys in the effect schema's order (giftTier before giftName).
      const platformTier = giftTierOf(intent.coinValue);
      const gift = {
        via: 'gift' as const,
        ...(platformTier !== null && { giftTier: platformTier }),
        giftName: intent.giftName,
      };
      const thank = (why: string) =>
        w.effects.push({
          type: EFFECTS.cheered,
          ...(p.team && { teamId: p.team }),
          actorId,
          ...gift,
          payload: { why },
        });
      if (!config.gifts.enabled) {
        thank('off');
        return { state: finish(w), effects: w.effects };
      }
      if (what === GIFT_THANKS) {
        thank('thanks');
        return { state: finish(w), effects: w.effects };
      }
      let target = active ? fid : null;
      if (!target) {
        // A gift from outside the ring drops its sender in (first in line when it is full).
        if (canEnter) target = enter(w, actorId, true);
        else queueUp(w, actorId, true, later);
        if (!target) {
          thank('waiting');
          return { state: finish(w), effects: w.effects };
        }
      }
      const sender = w.players[actorId] as PlayerState;
      if (sender.giftAt > ctx.now) {
        thank('soon');
        return { state: finish(w), effects: w.effects };
      }
      const made = power(w, target, what);
      setPlayer(w, actorId, { ...sender, giftAt: ctx.now + config.gifts.cooldownMs });
      w.effects.push({
        type: made.type,
        ...(sender.team && { teamId: sender.team }),
        actorId,
        ...gift,
        payload: { fighter: target, say: made.say },
      });
      return { state: finish(w), effects: w.effects };
    },

    tick(ctx) {
      const s = ctx.state;
      if (s.round.phase === 'waiting') return startRound(s, ctx.now, ctx.rng);
      if (s.round.phase !== 'active') return { state: s };
      return play(s, ctx.now, ctx.rng);
    },

    // Where the round is, whatever the state looks like (SDK proposal P4).
    round: (s) => ({
      index: s.round.index,
      phase: s.round.phase,
      winner: s.round.winner,
      endsAt: s.round.endsAt,
    }),

    score(s): Record<string, number> {
      const standing = Object.values(s.fighters).filter((f) => f.kind === 'viewer');
      if (teams)
        return {
          red: standing.filter((f) => f.team === 'red').length,
          blue: standing.filter((f) => f.team === 'blue').length,
        };
      return { standing: standing.length, knockouts: s.knockouts };
    },

    publicState(s): BonkBowlPublicState {
      const t = s.simAt;
      const fighters: Record<string, PublicFighter> = {};
      let standing = 0;
      const perTeam = { red: 0, blue: 0 };
      for (const [id, f] of Object.entries(s.fighters)) {
        fighters[id] = {
          actor: f.actorId,
          kind: f.kind,
          team: f.team,
          x: round1(f.x),
          y: round1(f.y),
          size: round1(sizeOf(config, f, t)),
          hp: Math.max(0, Math.ceil(f.hp)),
          maxHp: f.maxHp,
          shield: f.shieldUntil > t,
          big: f.growUntil > t,
          power: f.powerUntil > t,
          look: f.look,
        };
        if (f.kind === 'viewer') {
          standing += 1;
          if (f.team) perTeam[f.team] += 1;
        }
      }
      const crowns = Object.entries(s.crowns)
        .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
        .slice(0, 5)
        .map(([actor, wins]) => ({ actor, wins }));
      const every = config.bossEvery;
      const index = s.round.index;
      return {
        round: s.round,
        mode: config.mode,
        joinWord: config.joinWord ?? 'JOIN',
        gifts: config.gifts.enabled,
        ring: {
          radius: round1(s.ringRadius),
          full: R0,
          size: Math.round((s.ringRadius / R0) * 100),
          closed: s.closed,
        },
        fighters,
        boss: s.boss
          ? {
              x: round1(s.boss.x),
              y: round1(s.boss.y),
              size: config.boss.radius,
              hp: Math.max(0, Math.ceil(s.boss.hp)),
              maxHp: s.boss.maxHp,
            }
          : null,
        bossHp: s.boss ? Math.max(0, Math.ceil(s.boss.hp)) : null,
        standing,
        inRing: Object.keys(s.fighters).length,
        knockouts: s.knockouts,
        waiting: s.queue.length,
        teams: {
          red: { standing: teams ? perTeam.red : null, wins: teams ? s.teamWins.red : null },
          blue: { standing: teams ? perTeam.blue : null, wins: teams ? s.teamWins.blue : null },
        },
        crowns,
        champion: s.champion,
        nextBossIn: every > 0 ? (every - (index % every)) % every : null,
      };
    },
  };

  return defineGame(module);
}
