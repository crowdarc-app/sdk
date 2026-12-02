import type { ActorProfile, GameEffect } from '@platform/event-contracts';
import { describe, expect, it } from 'vitest';
import { BonkBoard } from './board.ts';
import { EFFECTS } from './game.ts';

const profile = (id: string): ActorProfile => ({
  actorId: id,
  provider: 'simulator',
  displayName: id.toUpperCase(),
});
const profileOf = (id: string) => (id.startsWith('ghost') ? undefined : profile(id));
const bonked = (victim: string | null, by: string | null): GameEffect =>
  victim
    ? { type: EFFECTS.bonked, actorId: victim, payload: { fighter: 'f1', how: 'ring', by } }
    : { type: EFFECTS.houseOut, payload: { fighter: 'f2', kind: 'house', how: 'hp', by } };

describe('the bonk boards', () => {
  it('rank viewers by fighters they bonked out this round, earliest first on a tie', () => {
    const board = new BonkBoard();
    expect(board.record([bonked('bo', 'ana'), bonked(null, 'cy')], 1_000, profileOf)).toBe(true);
    board.record([bonked(null, 'ana'), bonked('ana', 'cy')], 2_000, profileOf);
    expect(board.top('round', 3).map((e) => [e.rank, e.actor.actorId, e.damage])).toEqual([
      [1, 'ana', 2],
      [2, 'cy', 2],
    ]);
    expect(board.entryOf('round', 'cy')).toMatchObject({ rank: 2, hits: 2, giftDamage: 0 });
    board.resetRound();
    expect(board.top('round', 3)).toEqual([]);
  });

  it('count nothing for going out alone, a bonk on yourself, or an unknown viewer', () => {
    const board = new BonkBoard();
    expect(
      board.record([bonked('bo', null), bonked('bo', 'bo'), bonked('x', 'ghost1')], 1, profileOf),
    ).toBe(false);
    expect(board.top('round', 5)).toEqual([]);
  });

  it('keep the crowns of the day across matches, and start again the next day', () => {
    const day = Date.UTC(2026, 10, 19, 12);
    const board = new BonkBoard({ timeZone: 'UTC' });
    board.record(
      [{ type: EFFECTS.roundWon, actorId: 'ana', actor: profile('ana') }],
      day,
      profileOf,
    );
    const saved = board.snapshot(day);
    expect(saved).toMatchObject({ dayKey: '2026-11-19', entries: [{ score: 1 }] });

    const again = new BonkBoard({ timeZone: 'UTC' });
    again.restore(JSON.parse(JSON.stringify(saved)), day + 3_600_000);
    expect(again.top('daily', 3)).toMatchObject([{ rank: 1, damage: 1 }]);
    const tomorrow = new BonkBoard({ timeZone: 'UTC' });
    tomorrow.restore(saved, day + 86_400_000);
    expect(tomorrow.top('daily', 3)).toEqual([]);
  });
});
