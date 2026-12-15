import { applyPatch, type ServerMessage, ServerMessageSchema } from '@platform/event-contracts';
import { defineGame } from '@platform/game-sdk';
import { describe, expect, it } from 'vitest';
import { GameSession } from './session.ts';

/** A tiny game: a public counter, a private counter, and a tick counter that is private too. */
interface Tiny {
  round: number;
  n: number;
  secret: number;
  ticks: number;
}

const tiny = (version = '1.0.0') =>
  defineGame<Tiny>({
    manifest: {
      schemaVersion: 1,
      gameId: 'tiny-test',
      name: 'Tiny',
      version,
      sdkVersion: '^0.1.0',
      author: { id: 'test', displayName: 'Test' },
      renderers: ['web'],
      supportedInputTypes: ['web.action'],
      capabilities: [],
      entrypoint: './x.js',
      clientBundle: './x/',
      permissions: [],
    },
    createInitialState: (_seed, previous) => ({
      round: (previous?.round ?? 0) + 1,
      n: 0,
      secret: 0,
      ticks: 0,
    }),
    validateAction: (_ctx, a) =>
      a.type === 'tiny.add' || a.type === 'tiny.secret'
        ? { ok: true }
        : { ok: false, reason: 'unknown_action' },
    reduceAction: (ctx, a) =>
      a.type === 'tiny.add'
        ? {
            state: { ...ctx.state, n: ctx.state.n + Number(a.params?.by ?? 1) },
            effects: [{ type: 'tiny.added', actorId: a.actorId }],
          }
        : { state: { ...ctx.state, secret: ctx.state.secret + 1 } },
    tick: (ctx) => ({ state: { ...ctx.state, ticks: ctx.state.ticks + 1 } }),
    score: (s) => ({ n: s.n }),
    publicState: (s) => ({ round: s.round, n: s.n }),
  });

const SID = 'session-1';
let ids = 0;
const action = (type = 'tiny.add', extra: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  actionId: `act-${++ids}`,
  sessionId: SID,
  actorId: 'u1',
  type,
  ...extra,
});

function setup(version = '1.0.0') {
  let wall = 1_000_000;
  const clock = () => wall;
  const messages: ServerMessage[] = [];
  const session = new GameSession<Tiny>({
    sessionId: SID,
    game: tiny(version),
    seed: 42,
    clock,
    decorateEffect: (e) => ({ ...e, payload: { decorated: true } }),
  });
  session.subscribe((m) => messages.push(m));
  return {
    session,
    messages,
    clock,
    advance: (ms: number) => {
      wall += ms;
    },
  };
}

it('gives opted-in games private actor progress only on matching, nonduplicate actions', () => {
  const calls: string[] = [];
  const game = defineGame<Tiny>({
    ...tiny(),
    viewerProgress: { world: 'summer', entries: (state) => [['u1', state.secret]] },
    reduceAction: ({ state, viewerProgress }) => ({
      state: { ...state, secret: typeof viewerProgress === 'number' ? viewerProgress : 0 },
    }),
  });
  const options = {
    game,
    sessionId: SID,
    seed: 1,
    clock: () => 0,
    viewerProgress: (actor: string) => {
      calls.push(actor);
      return actor === 'u1' ? 42 : undefined;
    },
  };
  const session = new GameSession(options);
  session.start();
  session.submit(action('tiny.secret', { sessionId: 'other' }));
  const add = action('tiny.secret', { params: { viewerProgress: 500 } });
  session.submit(add);
  session.submit(add);
  expect(session.state.secret).toBe(42);
  expect(session.snapshot().state).toEqual({ round: 1, n: 0 });
  expect([...(game.viewerProgress?.entries(session.state) ?? [])]).toEqual([['u1', 42]]);
  const restored = GameSession.restore(session.toRecord(), options);
  restored.resume();
  restored.submit(action('tiny.secret', { actorId: 'u2', params: { viewerProgress: 500 } }));
  expect(restored.state.secret).toBe(0);
  const ordinary = new GameSession({ ...options, game: tiny() });
  ordinary.start();
  ordinary.submit(action());
  expect(calls).toEqual(['u1', 'u2']);
});

describe('lifecycle', () => {
  it('moves lobby -> running -> paused -> running -> ended and announces each step', () => {
    const { session, messages } = setup();
    expect(session.status).toBe('lobby');
    expect(session.start()).toEqual({ ok: true });
    expect(session.pause()).toEqual({ ok: true });
    expect(session.resume()).toEqual({ ok: true });
    expect(session.end()).toEqual({ ok: true });
    const statuses = messages.filter((m) => m.type === 'session.status').map((m) => m.status);
    expect(statuses).toEqual(['running', 'paused', 'running', 'ended']);
  });

  it('refuses impossible transitions', () => {
    const { session } = setup();
    expect(session.pause().ok).toBe(false);
    session.start();
    session.end();
    expect(session.start().ok).toBe(false);
    expect(session.resume().ok).toBe(false);
  });

  it('freezes engine time while paused', () => {
    const { session, advance } = setup();
    session.start();
    advance(1_000);
    const before = session.now();
    session.pause();
    advance(60_000);
    expect(session.now()).toBe(before);
    session.resume();
    advance(500);
    expect(session.now()).toBe(before + 500);
  });

  it('stamps messages with engine time, so clients can run the round clock across pauses', () => {
    const { session, messages, advance } = setup();
    session.start();
    advance(2_000);
    session.pause();
    advance(30_000);
    expect(session.snapshot().engineTime).toBe(session.now());
    session.resume();
    const status = messages.filter((m) => m.type === 'session.status');
    expect(status.map((m) => m.engineTime)).toEqual([1_000_000, 1_002_000, 1_002_000]);
    session.submit(action());
    const delta = messages.find((m) => m.type === 'state.delta');
    expect(delta?.engineTime).toBe(1_002_000);
    for (const m of messages) expect(ServerMessageSchema.safeParse(m).success).toBe(true);
  });
});

describe('actions', () => {
  it('refuses actions until the session is running', () => {
    const { session } = setup();
    expect(session.submit(action())).toMatchObject({
      status: 'rejected',
      reason: 'round_not_active',
    });
  });

  it("accepts only the game's lobby actions before the start", () => {
    const session = new GameSession<Tiny>({
      sessionId: SID,
      game: defineGame({ ...tiny(), lobbyActions: ['tiny.secret'] }),
      seed: 42,
      clock: () => 1_000_000,
    });
    expect(session.status).toBe('lobby');
    expect(session.submit(action('tiny.secret'))).toMatchObject({ status: 'accepted' });
    expect(session.submit(action('tiny.add'))).toMatchObject({ reason: 'round_not_active' });
    session.start();
    session.pause();
    // Paused is not the lobby: the match is frozen for everyone.
    expect(session.submit(action('tiny.secret'))).toMatchObject({ reason: 'round_not_active' });
  });

  it('accepts, bumps the version, and emits a contiguous delta and decorated effects', () => {
    const { session, messages } = setup();
    session.start();
    const result = session.submit(action('tiny.add', { params: { by: 3 } }));
    expect(result).toEqual({ status: 'accepted', actionId: expect.any(String), version: 1 });
    const delta = messages.find((m) => m.type === 'state.delta');
    expect(delta).toMatchObject({
      previousVersion: 0,
      version: 1,
      changes: [{ op: 'replace', path: '/n', value: 3 }],
    });
    const fx = messages.find((m) => m.type === 'game.effect');
    expect(fx).toMatchObject({
      version: 1,
      effects: [{ type: 'tiny.added', payload: { decorated: true } }],
    });
    expect(messages.find((m) => m.type === 'scoreboard.updated')).toMatchObject({
      scores: { n: 3 },
    });
  });

  it('does not bump the version for private-only changes', () => {
    const { session, messages } = setup();
    session.start();
    const before = messages.length;
    expect(session.submit(action('tiny.secret')).status).toBe('accepted');
    session.tick(); // ticks are private too
    expect(session.version).toBe(0);
    expect(messages.length).toBe(before);
  });

  it('applies an action id at most once, but lets a rejected one be retried', () => {
    const { session } = setup();
    session.start();
    const a = action();
    expect(session.submit(a).status).toBe('accepted');
    expect(session.submit(a)).toMatchObject({ status: 'rejected', reason: 'duplicate' });
    expect(session.state.n).toBe(1);
    const unknown = action('tiny.nope');
    expect(session.submit(unknown)).toMatchObject({ reason: 'unknown_action' });
    expect(session.submit(unknown)).toMatchObject({ reason: 'unknown_action' }); // not "duplicate"
  });

  it('rejects malformed actions and actions for another session', () => {
    const { session } = setup();
    session.start();
    expect(session.submit({ nonsense: true })).toMatchObject({
      reason: 'invalid_schema',
      actionId: 'invalid',
    });
    expect(session.submit({ ...action(), sessionId: 'other' })).toMatchObject({
      reason: 'wrong_session',
    });
  });

  it('only ticks while running', () => {
    const { session } = setup();
    session.tick();
    expect(session.state.ticks).toBe(0);
    session.start(); // start ticks once
    session.tick();
    expect(session.state.ticks).toBe(2);
    session.pause();
    session.tick();
    expect(session.state.ticks).toBe(2);
  });
});

describe('clients', () => {
  it('a client applying every delta to the first snapshot ends with the same public state', () => {
    const { session, messages } = setup();
    const replica = {
      state: session.snapshot().state as Record<string, unknown>,
      version: session.version,
    };
    session.subscribe((m) => {
      if (m.type === 'state.delta') {
        expect(m.previousVersion).toBe(replica.version);
        replica.state = applyPatch(replica.state, m.changes);
        replica.version = m.version;
      } else if (m.type === 'session.snapshot') {
        replica.state = m.state as Record<string, unknown>;
        replica.version = m.version;
      }
    });
    session.start();
    for (let i = 0; i < 50; i++) session.submit(action(i % 3 === 0 ? 'tiny.secret' : 'tiny.add'));
    session.nextRound();
    for (let i = 0; i < 5; i++) session.submit(action());
    expect(replica.state).toEqual(session.publicState);
    expect(replica.version).toBe(session.version);
    for (const m of messages) expect(ServerMessageSchema.safeParse(m).success).toBe(true);
  });

  it('nextRound resets the state, keeps counting rounds, and sends a full snapshot', () => {
    const { session, messages } = setup();
    expect(session.nextRound().ok).toBe(false);
    session.start();
    session.submit(action());
    const v = session.version;
    expect(session.nextRound()).toEqual({ ok: true });
    expect(session.publicState).toEqual({ round: 2, n: 0 });
    expect(messages.at(-2)).toMatchObject({ type: 'session.snapshot', version: v + 1 });
  });
});

describe('restore', () => {
  it('comes back paused with the same state, version and round clock', () => {
    const a = setup();
    a.session.start();
    a.session.submit(action());
    a.advance(2_000);
    const record = JSON.parse(JSON.stringify(a.session.toRecord()));
    const engineAtSave = a.session.now();

    let wall = 9_000_000;
    const restored = GameSession.restore<Tiny>(record, { game: tiny(), clock: () => wall });
    expect(restored.status).toBe('paused');
    expect(restored.version).toBe(1);
    expect(restored.publicState).toEqual({ round: 1, n: 1 });
    expect(restored.now()).toBe(engineAtSave);
    restored.resume();
    wall += 300;
    expect(restored.now()).toBe(engineAtSave + 300);
  });

  it('refuses to resume a record from another game version: it comes back interrupted', () => {
    const a = setup('1.0.0');
    a.session.start();
    const restored = GameSession.restore<Tiny>(a.session.toRecord(), {
      game: tiny('2.0.0'),
      clock: () => 0,
    });
    expect(restored.status).toBe('interrupted');
    expect(restored.resume().ok).toBe(false);
  });
});
