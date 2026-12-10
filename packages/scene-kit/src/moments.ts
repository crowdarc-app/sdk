import type {
  ActorProfile,
  GameEffect,
  RejectReason,
  SessionStatus,
  TeamId,
} from '@platform/event-contracts';
import { fill, isTeam, num, resolve, shownText, teamsOf } from './bind.ts';
import { DEFAULT_ROUND, type SceneSpec } from './spec.ts';

/**
 * What happens on screen around the widgets, decided from the state and the effects (pure): the
 * round, the teaching cards, feed lines, and moments (a round won, a big gift). Calm mode (plan
 * §12.3) is applied here too: no gift moments while it is on.
 */

export type RoundPhase = 'waiting' | 'active' | 'ended';

export interface RoundView {
  index: number;
  phase: RoundPhase;
  endsAt: number | null;
  startedAt: number | null;
  winner: TeamId | 'draw' | null;
}

/** The round, read through the scene's round paths; `null` when the state has none. */
export function roundOf(scene: Pick<SceneSpec, 'round'>, state: unknown): RoundView | null {
  const paths = scene.round ?? DEFAULT_ROUND;
  const index = num(state, paths.index);
  const phase = resolve(state, paths.phase);
  if (index === null || (phase !== 'waiting' && phase !== 'active' && phase !== 'ended'))
    return null;
  const winner = resolve(state, paths.winner);
  return {
    index,
    phase,
    endsAt: num(state, paths.endsAt),
    startedAt: paths.startedAt ? num(state, paths.startedAt) : null,
    winner: isTeam(winner) || winner === 'draw' ? winner : null,
  };
}

/** What a scene listens to: a live match's connection, or a replay. */
export type SceneEvent =
  | { type: 'effects'; effects: readonly GameEffect[] }
  | {
      type: 'refused';
      refusal: { actor: ActorProfile; reason: RejectReason; message?: string; teamId?: TeamId };
    }
  | { type: 'profiles'; actors: readonly ActorProfile[] };

export interface SceneEventSource {
  on(listener: (e: SceneEvent) => void): () => void;
}

// ---- teaching cards (same timing as CyberWorld's overlay, apps/web/src/model/coach.ts) -----------

export type CoachCard = { kind: 'lobby' } | { kind: 'how'; round: number } | null;

/** How long the how-to-play card stays up when a round opens. */
export const HOW_TO_PLAY_MS = 12_000;
/** The card comes back this often during a round, for viewers who arrived since. */
export const REMINDER_EVERY_MS = 180_000;
export const REMINDER_MS = 8_000;

/** Which card the stream shows now: how to join before the start, how to play as a round opens. */
export function coachCard(
  status: SessionStatus | null,
  round: RoundView | null,
  engineNow: number | null,
  /** How long the card stays when a round opens (a short replay shows it briefly). */
  howToPlayMs = HOW_TO_PLAY_MS,
): CoachCard {
  if (status === 'lobby') return { kind: 'lobby' };
  if (status !== 'running' || !round || engineNow === null) return null;
  if (round.phase !== 'active' || round.startedAt === null) return null;
  const t = engineNow - round.startedAt;
  if (t < 0) return null;
  // A short round is mostly play: there the card takes no more than a fifth of it.
  const opening =
    round.endsAt === null
      ? howToPlayMs
      : Math.min(howToPlayMs, (round.endsAt - round.startedAt) / 5);
  if (t < opening || (t >= REMINDER_EVERY_MS && t % REMINDER_EVERY_MS < REMINDER_MS))
    return { kind: 'how', round: round.index };
  return null;
}

/** The side with nobody on it while the other has players, during a round. */
export function teamNeedingPlayers(
  status: SessionStatus | null,
  round: RoundView | null,
  players: Record<TeamId, number | null> | null,
): TeamId | null {
  if (status !== 'running' || round?.phase !== 'active' || !players) return null;
  const { red, blue } = players;
  if (red === 0 && blue !== null && blue > 0) return 'red';
  if (blue === 0 && red !== null && red > 0) return 'blue';
  return null;
}

/** Time left in the round on the engine clock, or `null` when the round has no end yet. */
export function roundRemainingMs(round: RoundView | null, engineNow: number | null): number | null {
  if (!round || round.endsAt === null || engineNow === null) return null;
  if (round.phase === 'ended') return 0;
  return Math.max(0, round.endsAt - engineNow);
}

// ---- moments ---------------------------------------------------------------------------------

export interface Moment {
  id: number;
  kind: 'round' | 'gift';
  title: string;
  sub: string | null;
  team: TeamId | null;
  actor: ActorProfile | null;
}

/** The effect as a template sees it: `{actor}`, `{team}`, `{amount}`, `{giftName}`, `{payload.…}`. */
export function effectContext(effect: GameEffect): Record<string, unknown> {
  return {
    actor: effect.actor?.displayName ?? 'Someone',
    team: effect.teamId ?? null,
    amount: effect.amount ?? null,
    giftName: (effect.giftName && shownText(effect.giftName)) || 'a gift',
    via: effect.via ?? null,
    payload: effect.payload ?? {},
  };
}

let seq = 0;
const nextId = () => {
  seq += 1;
  return seq;
};

/**
 * A round won: when the round goes from playing to ended. Not on the first state a page sees (a
 * page opened during a recap shows no stale banner).
 */
export function roundMoment(
  scene: Pick<SceneSpec, 'moments' | 'teams'>,
  previous: RoundView | null,
  next: RoundView | null,
): Moment | null {
  if (!previous || !next || next.phase !== 'ended' || previous.phase === 'ended') return null;
  if (previous.index !== next.index) return null;
  const words = scene.moments?.roundWon;
  const teams = teamsOf(scene);
  const draw = next.winner === 'draw' || next.winner === null;
  const context = { winner: next.winner, round: next.index };
  return {
    id: nextId(),
    kind: 'round',
    title: draw
      ? fill(words?.draw ?? 'Draw!', context, teams)
      : fill(words?.title ?? '{winner} wins!', context, teams),
    sub: fill(words?.sub ?? 'Round {round}', context, teams) || null,
    team: draw ? null : (next.winner as TeamId),
    actor: null,
  };
}

/** A gift on stage, unless calm mode is on or the scene turned gift moments off. */
export function giftMoment(
  scene: Pick<SceneSpec, 'moments' | 'teams'>,
  effect: GameEffect,
  calm: boolean,
): Moment | null {
  const rule = scene.moments?.gift;
  if (calm || rule === false || effect.via !== 'gift') return null;
  if (rule && !rule.effects.includes(effect.type)) return null;
  if (rule?.minAmount !== undefined && (effect.amount ?? 0) < rule.minAmount) return null;
  const teams = teamsOf(scene);
  const context = effectContext(effect);
  return {
    id: nextId(),
    kind: 'gift',
    title: fill(rule?.title ?? '{actor} sent {giftName}', context, teams),
    sub: rule?.sub ? fill(rule.sub, context, teams) || null : null,
    team: effect.teamId ?? null,
    actor: effect.actor ?? null,
  };
}

// ---- the feed --------------------------------------------------------------------------------

export interface FeedLine {
  id: number;
  text: string;
  textRo?: string;
  team: TeamId | null;
  /** A gift: kept on top for a few seconds even in a busy chat. */
  gift: boolean;
  /** A refused command: why nothing happened. */
  hint: boolean;
  actorId: string | null;
}

/** The scene's line for an effect (`type:via` first, then `type`), or `null` (not shown). */
export function feedLine(scene: Pick<SceneSpec, 'feed' | 'teams'>, effect: GameEffect) {
  const lines = scene.feed?.lines;
  if (!lines) return null;
  const viaKey = effect.via && `${effect.type}:${effect.via}`;
  const key = viaKey && Object.hasOwn(lines, viaKey) ? viaKey : effect.type;
  if (!Object.hasOwn(lines, key)) return null;
  const context = effectContext(effect),
    teams = teamsOf(scene);
  const text = fill(lines[key]!, context, teams);
  const translated = scene.feed?.linesRo?.[key];
  if (!text) return null;
  return {
    id: nextId(),
    text,
    ...(translated && { textRo: fill(translated, context, teams, 'ro') }),
    team: effect.teamId ?? null,
    gift: effect.via === 'gift',
    hint: false,
    actorId: effect.actorId ?? effect.actor?.actorId ?? null,
  } satisfies FeedLine;
}

const REFUSAL_TEXT: Partial<Record<RejectReason, string>> = {
  round_not_active: 'wait for the next round',
  cooldown: 'too fast, wait a moment',
  team_locked: 'you are on a team until the round ends',
  rate_limited: 'too fast, wait a moment',
};

/** Why a viewer's chat command did nothing: viewers cannot see a reply, so the stream says it. */
export function refusalLine(refusal: {
  actor: ActorProfile;
  reason: RejectReason;
  message?: string;
  teamId?: TeamId;
}): FeedLine {
  const said = refusal.message ? shownText(refusal.message) : '';
  const why = (said || REFUSAL_TEXT[refusal.reason] || 'that did not count').slice(0, 80);
  return {
    id: nextId(),
    text: `${refusal.actor.displayName}: ${why}`,
    team: refusal.teamId ?? null,
    gift: false,
    hint: true,
    actorId: refusal.actor.actorId,
  };
}

/** Lines with these players' names swapped (a player hidden or shown again). */
export function renameLines(
  lines: readonly FeedLine[],
  before: ReadonlyMap<string, string>,
  actors: readonly ActorProfile[],
): FeedLine[] {
  const byId = new Map(actors.map((a) => [a.actorId, a.displayName]));
  return lines.map((l) => {
    const name = l.actorId ? byId.get(l.actorId) : undefined;
    const old = l.actorId ? before.get(l.actorId) : undefined;
    return name && old
      ? {
          ...l,
          text: l.text.split(old).join(name),
          ...(l.textRo && { textRo: l.textRo.split(old).join(name) }),
        }
      : l;
  });
}
