import { describe, expect, it } from 'vitest';
import { ClientMessageSchema, ServerMessageSchema, StatePatchOpSchema } from './protocol.ts';

/** The state.delta example from plan §8.3. */
const delta = {
  type: 'state.delta',
  schemaVersion: 1,
  sessionId: 'session-demo',
  version: 31,
  previousVersion: 30,
  changes: [
    { op: 'replace', path: '/regions/europe-west/ownerTeam', value: 'blue' },
    { op: 'replace', path: '/regions/europe-west/integrity', value: 50 },
  ],
  serverTime: '2026-11-15T08:14:00.000Z',
} as const;

describe('ServerMessageSchema', () => {
  it('accepts the state.delta example from the plan', () => {
    expect(ServerMessageSchema.safeParse(delta).success).toBe(true);
  });

  it('rejects a delta whose previousVersion is not lower than version', () => {
    expect(ServerMessageSchema.safeParse({ ...delta, previousVersion: 31 }).success).toBe(false);
    expect(ServerMessageSchema.safeParse({ ...delta, previousVersion: 40 }).success).toBe(false);
  });

  it('accepts a snapshot carrying opaque game state', () => {
    const result = ServerMessageSchema.safeParse({
      type: 'session.snapshot',
      schemaVersion: 1,
      sessionId: 'session-demo',
      version: 31,
      status: 'running',
      state: { regions: {} },
      serverTime: '2026-11-15T08:14:00.000Z',
    });
    expect(result.success).toBe(true);
  });

  it('accepts an accepted action.result and a rejected one', () => {
    const base = {
      type: 'action.result',
      schemaVersion: 1,
      sessionId: 'session-demo',
      serverTime: '2026-11-15T08:14:00.000Z',
    } as const;
    expect(
      ServerMessageSchema.safeParse({
        ...base,
        result: { status: 'accepted', actionId: 'a', version: 32 },
      }).success,
    ).toBe(true);
    expect(
      ServerMessageSchema.safeParse({
        ...base,
        result: { status: 'rejected', actionId: 'a', reason: 'rate_limited' },
      }).success,
    ).toBe(true);
  });

  it('accepts game.effect, scoreboard.updated and connection.health', () => {
    const common = {
      schemaVersion: 1,
      sessionId: 'session-demo',
      serverTime: '2026-11-15T08:14:00.000Z',
    } as const;
    expect(
      ServerMessageSchema.safeParse({
        ...common,
        type: 'game.effect',
        version: 32,
        effects: [{ type: 'cyberworld.region_captured', targetId: 'europe-west', teamId: 'blue' }],
      }).success,
    ).toBe(true);
    expect(
      ServerMessageSchema.safeParse({
        ...common,
        type: 'scoreboard.updated',
        version: 32,
        scores: { red: 7, blue: 9 },
      }).success,
    ).toBe(true);
    expect(
      ServerMessageSchema.safeParse({
        ...common,
        type: 'connection.health',
        providers: [{ provider: 'tiktok', status: 'degraded' }],
      }).success,
    ).toBe(true);
  });

  it('accepts session.settings (calm mode) and actors.updated, schema version 1', () => {
    const common = {
      schemaVersion: 1,
      sessionId: 'session-demo',
      serverTime: '2026-11-15T08:14:00.000Z',
    } as const;
    expect(
      ServerMessageSchema.safeParse({ ...common, type: 'session.settings', calm: true }).success,
    ).toBe(true);
    expect(ServerMessageSchema.safeParse({ ...common, type: 'session.settings' }).success).toBe(
      false,
    );
    const settings = { ...common, type: 'session.settings', calm: false };
    const commands = Array.from({ length: 32 }, (_, n) => ({
      id: `act${n}`,
      word: `go${n}`,
      was: [`act${n}`],
    }));
    expect(ServerMessageSchema.safeParse({ ...settings, commands }).success).toBe(true);
    expect(
      ServerMessageSchema.safeParse({
        ...settings,
        commands: [...commands, { id: 'last', word: 'z', was: ['last'] }],
      }).success,
    ).toBe(false);
    const hidden = {
      actorId: 'tiktok:42',
      provider: 'tiktok',
      displayName: 'hidden player',
      avatar: { kind: 'generated', seed: 'hidden' },
    };
    expect(
      ServerMessageSchema.safeParse({ ...common, type: 'actors.updated', actors: [hidden] })
        .success,
    ).toBe(true);
    expect(
      ServerMessageSchema.safeParse({ ...common, type: 'actors.updated', actors: [] }).success,
    ).toBe(false);
  });

  it('keeps the snapshot as it was: old clients reject unknown snapshot keys', () => {
    const snapshot = {
      type: 'session.snapshot',
      schemaVersion: 1,
      sessionId: 'session-demo',
      version: 1,
      status: 'running',
      state: {},
      serverTime: '2026-11-15T08:14:00.000Z',
    };
    expect(ServerMessageSchema.safeParse(snapshot).success).toBe(true);
    expect(ServerMessageSchema.safeParse({ ...snapshot, calm: true }).success).toBe(false);
  });

  it('rejects an unknown message type', () => {
    expect(ServerMessageSchema.safeParse({ ...delta, type: 'admin.grant' }).success).toBe(false);
  });
});

describe('StatePatchOpSchema', () => {
  it('requires JSON-Pointer paths', () => {
    expect(StatePatchOpSchema.safeParse({ op: 'remove', path: '/a/b' }).success).toBe(true);
    expect(StatePatchOpSchema.safeParse({ op: 'remove', path: 'a/b' }).success).toBe(false);
  });

  it('rejects unsupported operations', () => {
    expect(StatePatchOpSchema.safeParse({ op: 'move', from: '/a', path: '/b' }).success).toBe(
      false,
    );
  });
});

describe('ClientMessageSchema', () => {
  const base = { schemaVersion: 1, sessionId: 'session-demo' } as const;

  it('accepts client.ack and resync.request', () => {
    expect(ClientMessageSchema.safeParse({ ...base, type: 'client.ack', version: 5 }).success).toBe(
      true,
    );
    expect(
      ClientMessageSchema.safeParse({
        ...base,
        type: 'resync.request',
        reason: 'gap',
        lastVersion: 5,
      }).success,
    ).toBe(true);
  });

  it('does not let a client send state or admin messages', () => {
    expect(ClientMessageSchema.safeParse({ ...base, type: 'state.delta' }).success).toBe(false);
    expect(ClientMessageSchema.safeParse({ ...base, type: 'session.end' }).success).toBe(false);
  });
});
