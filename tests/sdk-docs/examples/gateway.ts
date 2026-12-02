// #region gateway
import { createTugOfWar, type TugOfWarState } from '@games/starter';
import type { GameEffect, LiveEvent } from '@platform/event-contracts';
import { EventGateway } from '@platform/event-gateway';
import { GameSession } from '@platform/game-runtime';

let now = Date.UTC(2026, 10, 17, 18, 0, 0);
const clock = () => now;
const game = createTugOfWar();

// The gateway keeps display profiles and puts them on effects; the session is created first,
// so it reaches the gateway through a variable.
let gateway: EventGateway | undefined;
const session = new GameSession<TugOfWarState>({
  sessionId: 's1',
  game,
  seed: 1,
  clock,
  decorateEffect: (effect) => gateway?.decorate(effect) ?? effect,
});
gateway = new EventGateway({ session, game, clock });
const effects: GameEffect[] = [];
session.subscribe((m) => {
  if (m.type === 'game.effect') effects.push(...m.effects);
});
session.start();

const comment = (eventId: string, text: string): LiveEvent => ({
  schemaVersion: 1,
  eventId,
  externalEventId: `tt-${eventId}`,
  sessionId: 's1',
  provider: 'simulator',
  type: 'comment',
  actorId: 'simulator:ana',
  actor: { actorId: 'simulator:ana', provider: 'simulator', displayName: 'Ana' },
  receivedAt: new Date(now).toISOString(),
  payload: { text },
});

const joined = gateway.ingest(comment('1', 'red'));
// { status: 'processed', eventId: '1', results: [{ status: 'accepted', ... }] }
const chatter = gateway.ingest(comment('2', 'gg'));
// { status: 'ignored', eventId: '2' }: mapEvent returned []
const replayed = gateway.ingest({ ...comment('3', 'red'), externalEventId: 'tt-1' });
// { status: 'rejected', reason: 'duplicate', eventId: '3' }: same provider id as event 1
now += 1_000;
const pulled = gateway.ingest(comment('4', 'pull!'));
// processed; effects now ends with the pull, carrying actor: { displayName: 'Ana', ... }
// #endregion gateway

export const gatewayExample = {
  joined,
  chatter,
  replayed,
  pulled,
  effects,
  stats: gateway.stats(),
};
