// #region session
import { ACTIONS, createTugOfWar, type TugOfWarState } from '@games/starter';
import type { ServerMessage } from '@platform/event-contracts';
import { GameSession } from '@platform/game-runtime';

let wall = Date.UTC(2026, 10, 17, 18, 0, 0);
const session = new GameSession<TugOfWarState>({
  sessionId: 's1',
  game: createTugOfWar(),
  seed: 42,
  clock: () => wall, // inject the clock: tests and simulations run on fake time
});
const sent: ServerMessage['type'][] = [];
session.subscribe((message) => sent.push(message.type));

session.start(); // lobby -> running, then one tick (the round opens)
const result = session.submit({
  schemaVersion: 1,
  actionId: 'simulator:ext-1',
  sessionId: 's1',
  actorId: 'ana',
  type: ACTIONS.pull,
  params: { via: 'comment' },
});
// result: { status: 'accepted', actionId: 'simulator:ext-1', version: 2 }
// sent: ['session.status', 'state.delta', 'game.effect', 'state.delta', 'scoreboard.updated',
//        'game.effect']

// Engine time stands still while paused, so a pause never eats into a round.
session.pause();
const pausedAt = session.now();
wall += 60_000;
const stillPaused = session.now(); // === pausedAt
session.resume();

// Saving and restoring: the record is plain JSON.
const record = session.toRecord();
const restored = GameSession.restore(record, { game: createTugOfWar(), clock: () => wall });
// restored.status === 'paused' (a host decides when play continues); same state, same version
// #endregion session

export const sessionExample = { result, sent, pausedAt, stillPaused, session, restored };
