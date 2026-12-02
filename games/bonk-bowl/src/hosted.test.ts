import { type GameEffect, settingDefaults } from '@platform/event-contracts';
import { describe, expect, it } from 'vitest';
import { EFFECTS } from './game.ts';
import { bonkBowlHosted } from './hosted.ts';
import { SETTINGS } from './settings.ts';
import type { BonkBowlPublicState, BonkBowlState } from './state.ts';

const defaults = settingDefaults(SETTINGS);

describe('Bonk Bowl on the host', () => {
  it('names the viewers the stream shows: fighters in the ring and the crowned', () => {
    const game = bonkBowlHosted.create(defaults);
    const s = game.createInitialState(1);
    const view = {
      ...(game.publicState?.(s) as BonkBowlPublicState),
      fighters: {
        f1: { actor: 'ana', kind: 'viewer' },
        f2: { actor: null, kind: 'house' },
        f3: { actor: 'ana', kind: 'helper' },
      },
      crowns: [{ actor: 'bo', wins: 2 }],
      champion: 'cy',
    } as unknown as Record<string, unknown>;
    expect(bonkBowlHosted.actorsIn(view)).toEqual(['ana', 'bo', 'cy']);
  });

  it('tells a website player their side and when BONK is ready again', () => {
    const player = { fighter: 'f1', team: 'red', dashAt: 5_000, giftAt: 0, backAt: 0 };
    const s = {
      round: { index: 3 },
      closed: false,
      fighters: { f1: {} },
      players: { ana: player, bo: { ...player, fighter: null, team: null, backAt: 6_000 } },
    } as unknown as BonkBowlState;
    expect(bonkBowlHosted.playerInfo(s, 'ana', 4_000)).toEqual({
      round: 3,
      team: 'red',
      readyAt: { bonk: 5_000 },
    });
    // Bonked out: BONK drops them back in after the wait (no wait once the ring has closed).
    expect(bonkBowlHosted.playerInfo(s, 'bo', 4_000).readyAt).toEqual({ bonk: 6_000 });
    expect(bonkBowlHosted.playerInfo({ ...s, closed: true }, 'bo', 4_000).readyAt).toEqual({});
    expect(bonkBowlHosted.playerInfo(s, 'nobody', 4_000)).toEqual({
      round: 3,
      team: null,
      readyAt: {},
    });
  });

  it('adds its own counters to the match summary, champions by their names then', () => {
    const ledger = bonkBowlHosted.summary.ledger(() => undefined);
    const won = (id: string, name: string): GameEffect => ({
      type: EFFECTS.roundWon,
      actorId: id,
      actor: { actorId: id, provider: 'simulator', displayName: name },
    });
    ledger.observe([
      { type: EFFECTS.droppedIn, actorId: 'ana' },
      { type: EFFECTS.bonked, actorId: 'ana' },
      { type: EFFECTS.shockwave, actorId: 'bo', via: 'gift' },
      { type: EFFECTS.cheered, actorId: 'bo', via: 'gift' },
      won('ana', 'Ana'),
      won('ana', 'Ana'),
      won('bo', 'Bo'),
      { type: EFFECTS.bossDown },
    ]);
    const saved = JSON.parse(JSON.stringify(ledger.toRecord()));
    const again = bonkBowlHosted.summary.ledger(() => undefined);
    again.restore(saved);
    const summary = bonkBowlHosted.summary.summarize(again.toRecord(), { hidden: new Set(['bo']) });
    expect(summary).toMatchObject({
      dropIns: 1,
      bonkedOut: 1,
      powers: { shockwave: 1 },
      cheers: 1,
      rounds: { won: 3, crowd: 1 },
      champions: [
        { name: 'Ana', wins: 2 },
        { name: 'hidden player', wins: 1 },
      ],
    });
  });

  it('accepts only the website’s two moves', () => {
    expect(bonkBowlHosted.webActions.safeParse({ action: 'join', team: 'blue' }).success).toBe(
      true,
    );
    expect(bonkBowlHosted.webActions.safeParse({ action: 'bonk' }).success).toBe(true);
    expect(bonkBowlHosted.webActions.safeParse({ action: 'win' }).success).toBe(false);
  });
});
