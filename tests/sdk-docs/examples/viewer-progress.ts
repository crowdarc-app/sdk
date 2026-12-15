// #region viewer-progress
import { GameSession } from '@platform/game-runtime';
import { defineGame } from '@platform/game-sdk';
import { z } from 'zod';

type Book = Record<string, number>;
const stamp = z.strictObject({ v: z.literal(1), count: z.int().min(0).max(1000) });
const progress = {
  world: 'summer',
  *entries(state: Readonly<Book>) {
    for (const [key, count] of Object.entries(state)) {
      yield [key.slice(1), { v: 1, count }] as const;
    }
  },
};

const game = defineGame<Book>({
  manifest: {
    schemaVersion: 1,
    gameId: 'stamp-book',
    name: 'Stamp Book',
    version: '0.1.0',
    sdkVersion: '^0.1.0',
    author: { id: 'example', displayName: 'Example Studio' },
    renderers: ['web'],
    supportedInputTypes: ['web.action'],
    capabilities: [],
    entrypoint: './src/index.ts',
    clientBundle: './client/',
    permissions: [],
  },
  viewerProgress: progress,
  createInitialState: () => ({}),
  validateAction({ state }, action) {
    if (action.type !== 'stamp-book.collect') return { ok: false, reason: 'unknown_action' };
    if (state[`#${action.actorId}`] === undefined && Object.keys(state).length >= 100) {
      return { ok: false, reason: 'game_rejected', message: 'Book full' };
    }
    return { ok: true };
  },
  reduceAction({ state, viewerProgress }, action) {
    const key = `#${action.actorId}`; // prefix opaque ids to avoid inherited property names
    const count = state[key] ?? stamp.safeParse(viewerProgress).data?.count ?? 0;
    return { state: { ...state, [key]: Math.min(1000, count + 1) } };
  },
  publicState: (state) => ({ players: Object.keys(state).length }),
  score: () => ({}),
});

// One creator, game and world. This test host uses a map and fixed, trusted actor ids.
function play(sessionId: string, saves: ReadonlyMap<string, unknown>, actors: string[]) {
  const session = new GameSession({
    game,
    sessionId,
    seed: 7,
    clock: () => 0,
    viewerProgress: (actorId) => saves.get(actorId),
  });
  session.start();
  for (const [i, actorId] of actors.entries()) {
    session.submit({
      schemaVersion: 1,
      actionId: `collect-${i}`,
      sessionId,
      actorId,
      type: 'stamp-book.collect',
    });
  }
  return session;
}

const first = play('first', new Map(), ['ana']);
const saved = new Map(progress.entries(first.state));
const second = play('second', saved, ['ana', 'ana', 'jo']);
// Ana now has three stamps and Jo has one. The public snapshot shows only { players: 2 }.
// #endregion viewer-progress

export const progressExample = { first, saved, second, play };
