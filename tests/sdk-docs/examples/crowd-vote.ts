// #region crowd-vote
import type { GameAction, GameManifest, LiveEvent } from '@platform/event-contracts';
import { defineGame, type GameModule } from '@platform/game-sdk';

/** "A or B?": every viewer votes once a round, by typing A or B or by tapping on the website. */
type Choice = 'a' | 'b';

type VoteState = {
  round: { index: number; phase: 'waiting' | 'active' | 'ended'; endsAt: number | null };
  votes: Record<Choice, number>;
  /** Who already voted this round. Private: see `publicState`. */
  voters: Record<string, Choice>;
};

const ROUND_MS = 30_000;

const manifest: GameManifest = {
  schemaVersion: 1,
  gameId: 'crowd-vote',
  name: 'Crowd Vote',
  version: '0.1.0',
  sdkVersion: '^0.1.0',
  author: { id: 'example', displayName: 'Example Studio' },
  renderers: ['web'],
  supportedInputTypes: ['comment', 'web.action'],
  capabilities: ['rounds'],
  entrypoint: './src/index.ts',
  clientBundle: './client/',
  permissions: [],
};

const readChoice = (value: unknown): Choice | null => {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return text === 'a' || text === 'b' ? text : null;
};

const crowdVote: GameModule<VoteState> = {
  manifest,

  createInitialState: (_seed, previous) => ({
    round: { index: (previous?.round.index ?? 0) + 1, phase: 'waiting', endsAt: null },
    votes: { a: 0, b: 0 },
    voters: {},
  }),

  mapEvent(event: LiveEvent): GameAction[] {
    const choice =
      event.type === 'comment'
        ? readChoice(event.payload.text)
        : event.type === 'web.action'
          ? readChoice(event.payload.vote)
          : null;
    if (!choice || !event.actorId) return [];
    return [
      {
        schemaVersion: 1,
        actionId: `${event.provider}:${event.externalEventId ?? event.eventId}`,
        sessionId: event.sessionId,
        actorId: event.actorId,
        type: 'crowd-vote.vote',
        params: { choice },
      },
    ];
  },

  validateAction(ctx, action) {
    if (action.type !== 'crowd-vote.vote') return { ok: false, reason: 'unknown_action' };
    if (ctx.state.round.phase !== 'active') return { ok: false, reason: 'round_not_active' };
    if (!readChoice(action.params?.choice)) return { ok: false, reason: 'invalid_schema' };
    if (ctx.state.voters[action.actorId]) {
      return { ok: false, reason: 'game_rejected', message: 'one vote per round' };
    }
    return { ok: true };
  },

  reduceAction(ctx, action) {
    const choice = readChoice(action.params?.choice) ?? 'a'; // validated above
    const s = ctx.state;
    return {
      state: {
        ...s,
        votes: { ...s.votes, [choice]: s.votes[choice] + 1 },
        voters: { ...s.voters, [action.actorId]: choice },
      },
      effects: [{ type: 'crowd-vote.voted', actorId: action.actorId, payload: { choice } }],
    };
  },

  tick(ctx) {
    const s = ctx.state;
    if (s.round.phase === 'waiting') {
      return {
        state: { ...s, round: { ...s.round, phase: 'active', endsAt: ctx.now + ROUND_MS } },
      };
    }
    if (s.round.phase === 'active' && s.round.endsAt !== null && ctx.now >= s.round.endsAt) {
      return { state: { ...s, round: { ...s.round, phase: 'ended' } } };
    }
    return { state: s };
  },

  score: (s) => ({ a: s.votes.a, b: s.votes.b }),

  // Clients see the totals, never who voted for what.
  publicState: (s) => ({ round: s.round, votes: s.votes }),
};

export const crowdVoteGame = defineGame(crowdVote);
// #endregion crowd-vote
