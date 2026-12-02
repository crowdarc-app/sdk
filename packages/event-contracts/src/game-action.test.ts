import { describe, expect, it } from 'vitest';
import { ActionResultSchema, GameActionSchema } from './game-action.ts';

const valid = {
  schemaVersion: 1,
  actionId: 'act-1',
  sessionId: 'session-demo',
  actorId: 'sim-user-7',
  teamId: 'red',
  type: 'cyberworld.attack',
  targetId: 'europe-west',
} as const;

describe('GameActionSchema', () => {
  it('accepts a valid namespaced action', () => {
    expect(GameActionSchema.safeParse(valid).success).toBe(true);
  });

  it('accepts an action without team, target or params', () => {
    const { teamId: _t, targetId: _g, ...minimal } = valid;
    expect(GameActionSchema.safeParse(minimal).success).toBe(true);
  });

  it.each(['attack', 'CyberWorld.attack', 'cyberworld.', '.attack', 'cyber world.attack'])(
    'rejects malformed action type %j',
    (type) => {
      expect(GameActionSchema.safeParse({ ...valid, type }).success).toBe(false);
    },
  );

  it('rejects a team that does not exist', () => {
    expect(GameActionSchema.safeParse({ ...valid, teamId: 'green' }).success).toBe(false);
  });

  it('rejects unknown keys', () => {
    expect(GameActionSchema.safeParse({ ...valid, damage: 1000 }).success).toBe(false);
  });
});

describe('ActionResultSchema', () => {
  it('accepts an accepted result with a version', () => {
    expect(
      ActionResultSchema.safeParse({ status: 'accepted', actionId: 'a', version: 31 }).success,
    ).toBe(true);
  });

  it('requires a known reason on rejection', () => {
    expect(
      ActionResultSchema.safeParse({ status: 'rejected', actionId: 'a', reason: 'cooldown' })
        .success,
    ).toBe(true);
    expect(
      ActionResultSchema.safeParse({ status: 'rejected', actionId: 'a', reason: 'because' })
        .success,
    ).toBe(false);
    expect(ActionResultSchema.safeParse({ status: 'rejected', actionId: 'a' }).success).toBe(false);
  });
});
