import type {
  ActorProfile,
  GameEffect,
  RejectReason,
  SessionStatus,
  TeamId,
} from '@platform/event-contracts';
import { fill, isTeam, num, resolve, type SceneLang, shownText, teamsOf } from './bind.ts';
import { DEFAULT_ROUND, DEFAULT_TEAMS, type SceneSpec } from './spec.ts';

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

// ---- teaching cards (same timing as CyberWorld's overlay) -----------

export type CoachCard = { kind: 'lobby' } | { kind: 'how'; round: number } | null;

/** Derive teaching cards from the authoritative phase, including on a fresh connection. */
export function coachCard(
  status: SessionStatus | null,
  round: Pick<RoundView, 'phase' | 'index'> | null,
): CoachCard {
  if (round && round.phase !== 'waiting') return null;
  if (status === 'lobby') return { kind: 'lobby' };
  return status === 'running' && round ? { kind: 'how', round: round.index } : null;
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
  /**
   * The same words in Romanian, for a stage that shows Romanian: the platform's own words always
   * have them, a game's when its scene gives `titleRo`/`subRo`/`drawRo`. Absent: show `title`
   * (a game's own words, already in the stage's language when its locale translated the scene).
   */
  titleRo?: string;
  subRo?: string | null;
  team: TeamId | null;
  actor: ActorProfile | null;
}

/** The effect as a template sees it: `{actor}`, `{team}`, `{amount}`, `{giftName}`, `{payload.…}`. */
export function effectContext(effect: GameEffect, lang: SceneLang = 'en'): Record<string, unknown> {
  const ro = lang === 'ro';
  return {
    actor: effect.actor?.displayName ?? (ro ? 'Cineva' : 'Someone'),
    team: effect.teamId ?? null,
    amount: effect.amount ?? null,
    giftName: (effect.giftName && shownText(effect.giftName)) || (ro ? 'un cadou' : 'a gift'),
    via: effect.via ?? null,
    payload: effect.payload ?? {},
  };
}

/** The platform's own words for moments, when the scene gives none. */
const MOMENT_WORDS = {
  en: {
    draw: 'Draw!',
    title: '{winner} wins!',
    sub: 'Round {round}',
    gift: '{actor} sent {giftName}',
  },
  ro: {
    draw: 'Egalitate!',
    title: 'Echipa {winner} câștigă!',
    sub: 'Runda {round}',
    gift: '{actor} trimite {giftName}',
  },
} as const;

/** The default teams' names in Romanian, for a scene that keeps Red and Blue. */
function teamsIn(teams: NonNullable<SceneSpec['teams']>, lang: SceneLang) {
  if (lang !== 'ro' || teams !== DEFAULT_TEAMS) return teams;
  return {
    red: { ...teams.red, label: 'Roșu' },
    blue: { ...teams.blue, label: 'Albastru' },
  };
}

/**
 * A game's words and their Romanian: a game's own template wins, and has Romanian only when it
 * gives its own; without one, the platform's words in both languages.
 */
function wordsOf(
  own: string | undefined,
  ownRo: string | undefined,
  key: keyof typeof MOMENT_WORDS.en,
) {
  // A game that spells out the built-in English words gets the built-in Romanian too.
  return own === undefined || (ownRo === undefined && own === MOMENT_WORDS.en[key])
    ? { en: MOMENT_WORDS.en[key], ro: MOMENT_WORDS.ro[key] }
    : { en: own, ro: ownRo };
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
  scene: Pick<SceneSpec, 'moments' | 'teams' | 'wordsRo'>,
  previous: RoundView | null,
  next: RoundView | null,
): Moment | null {
  if (!previous || !next || next.phase !== 'ended' || previous.phase === 'ended') return null;
  if (previous.index !== next.index) return null;
  const words = scene.moments?.roundWon;
  const teams = teamsOf(scene);
  const teamsRo = teamsIn(teams, 'ro');
  const draw = next.winner === 'draw' || next.winner === null;
  const context = { winner: next.winner, round: next.index };
  const title = draw
    ? wordsOf(words?.draw, words?.drawRo, 'draw')
    : wordsOf(words?.title, words?.titleRo, 'title');
  const sub = wordsOf(words?.sub, words?.subRo, 'sub');
  return {
    id: nextId(),
    kind: 'round',
    title: fill(title.en, context, teams),
    sub: fill(sub.en, context, teams) || null,
    ...(title.ro !== undefined && { titleRo: fill(title.ro, context, teamsRo, 'ro') }),
    ...(sub.ro !== undefined && { subRo: fill(sub.ro, context, teamsRo, 'ro') || null }),
    team: draw ? null : (next.winner as TeamId),
    actor: null,
  };
}

/** A gift on stage, unless calm mode is on or the scene turned gift moments off. */
export function giftMoment(
  scene: Pick<SceneSpec, 'moments' | 'teams' | 'wordsRo'>,
  effect: GameEffect,
  calm: boolean,
): Moment | null {
  const rule = scene.moments?.gift;
  if (calm || rule === false || effect.via !== 'gift') return null;
  if (rule && !rule.effects.includes(effect.type)) return null;
  if (rule?.minAmount !== undefined && (effect.amount ?? 0) < rule.minAmount) return null;
  const teams = teamsOf(scene);
  const teamsRo = teamsIn(teams, 'ro');
  const context = effectContext(effect);
  const contextRo = effectContext(effect, 'ro');
  const title = wordsOf(rule?.title, rule?.titleRo, 'gift');
  return {
    id: nextId(),
    kind: 'gift',
    title: fill(title.en, context, teams),
    sub: rule?.sub ? fill(rule.sub, context, teams) || null : null,
    ...(title.ro !== undefined && {
      titleRo: fill(title.ro, contextRo, teamsRo, 'ro', scene.wordsRo),
    }),
    ...(rule?.subRo && {
      subRo: fill(rule.subRo, contextRo, teamsRo, 'ro', scene.wordsRo) || null,
    }),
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
export function feedLine(scene: Pick<SceneSpec, 'feed' | 'teams' | 'wordsRo'>, effect: GameEffect) {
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
    ...(translated && {
      textRo: fill(
        translated,
        effectContext(effect, 'ro'),
        teamsIn(teams, 'ro'),
        'ro',
        scene.wordsRo,
      ),
    }),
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
const REFUSAL_TEXT_RO: Partial<Record<RejectReason, string>> = {
  round_not_active: 'așteaptă runda următoare',
  cooldown: 'prea repede, mai așteaptă puțin',
  team_locked: 'rămâi în echipă până se termină runda',
  rate_limited: 'prea repede, mai așteaptă puțin',
};
const NOT_COUNTED = { en: 'that did not count', ro: 'asta nu a contat' } as const;

/** Why a viewer's chat command did nothing: viewers cannot see a reply, so the stream says it. */
export function refusalLine(refusal: {
  actor: ActorProfile;
  reason: RejectReason;
  message?: string;
  teamId?: TeamId;
}): FeedLine {
  const said = refusal.message ? shownText(refusal.message) : '';
  const why = (said || REFUSAL_TEXT[refusal.reason] || NOT_COUNTED.en).slice(0, 80);
  // A game's own message is in its words (a Romanian stage translates it, if it can); the
  // platform's reasons have Romanian here.
  const whyRo = said ? undefined : REFUSAL_TEXT_RO[refusal.reason] || NOT_COUNTED.ro;
  return {
    id: nextId(),
    text: `${refusal.actor.displayName}: ${why}`,
    ...(whyRo && { textRo: `${refusal.actor.displayName}: ${whyRo}` }),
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
