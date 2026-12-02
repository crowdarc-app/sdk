// #region apply-action
import { ACTIONS, createTugOfWar } from '@games/starter';
import { applyAction, createContext } from '@platform/game-sdk';

const game = createTugOfWar();
// The first tick opens the round. createContext builds the same context the runtime would.
const waiting = game.createInitialState(1);
const opened = game.tick?.(createContext('s1', waiting, 0, 1, 'tick:0')).state ?? waiting;

const outcome = applyAction(game, {
  sessionId: 's1',
  state: opened,
  now: 1_000,
  sessionSeed: 1,
  action: {
    schemaVersion: 1,
    actionId: 'a1',
    sessionId: 's1',
    actorId: 'ana',
    type: ACTIONS.join,
    teamId: 'red',
  },
});
// outcome.status === 'accepted'; outcome.state.players.ana.team === 'red';
// outcome.effects: [{ type: 'tug-of-war.joined', teamId: 'red', actorId: 'ana' }]

const refused = applyAction(game, {
  sessionId: 's1',
  state: waiting, // the round has not opened yet
  now: 1_000,
  sessionSeed: 1,
  action: {
    schemaVersion: 1,
    actionId: 'a2',
    sessionId: 's1',
    actorId: 'bo',
    type: ACTIONS.pull,
  },
});
// refused: { status: 'rejected', reason: 'round_not_active', message: 'wait for the next round',
//            state: waiting }  (the same object: a refusal changes nothing)
// #endregion apply-action

export const applyActionExample = { outcome, refused, waiting };
