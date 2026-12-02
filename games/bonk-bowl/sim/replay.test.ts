import { parseScene, ReplaySchema, unboundPaths } from '@platform/scene-kit';
import { describe, expect, it } from 'vitest';
import REPLAY from '../scene/replay.json' with { type: 'json' };
import SCENE from '../scene/scene.json' with { type: 'json' };
import { EFFECTS } from '../src/game.ts';
import { MANIFEST } from '../src/manifest.ts';
import { recordReplay } from './record-replay.ts';

/** The scene and the "Try it" replay ship with the game (ADR-025): they must stay true to it. */
describe('the Bonk Bowl scene', () => {
  it('is a valid scene', () => {
    const r = parseScene(SCENE);
    expect(r.ok ? [] : r.problems).toEqual([]);
  });

  it('reads only paths the public state has', () => {
    const r = parseScene(SCENE);
    if (!r.ok) throw new Error('invalid scene');
    const states = ReplaySchema.parse(REPLAY).frames.flatMap((f) => (f.state ? [f.state] : []));
    expect(unboundPaths(r.scene, states)).toEqual([]);
  });

  it('has a feed line for every effect a viewer causes on the stream', () => {
    const lines = Object.keys(SCENE.feed.lines);
    for (const type of [
      EFFECTS.droppedIn,
      EFFECTS.waiting,
      EFFECTS.bonked,
      EFFECTS.shielded,
      EFFECTS.grew,
      EFFECTS.powerDash,
      EFFECTS.shockwave,
      EFFECTS.summoned,
      EFFECTS.cheered,
      EFFECTS.roundWon,
      EFFECTS.teamWon,
      EFFECTS.bossDown,
    ])
      expect(lines).toContain(type);
  });

  it('shows the gift guide by the default gift sizes', () => {
    expect(SCENE.giftGuide.rows.map((r) => r.coins)).toEqual([1, 10, 100]);
  });
});

describe('the Try it replay', () => {
  it('is a valid replay of this game version', () => {
    const replay = ReplaySchema.parse(REPLAY);
    expect(replay.gameId).toBe(MANIFEST.gameId);
    expect(replay.gameVersion).toBe(MANIFEST.version);
  });

  it('is what the rules produce today (run `pnpm --filter @games/bonk-bowl replay` after a change)', () => {
    expect(recordReplay()).toEqual(REPLAY);
  });

  it('shows a whole round: the lobby, fighters dropping in and bonked out, gifts, a winner', () => {
    const replay = ReplaySchema.parse(REPLAY);
    const statuses = replay.frames.flatMap((f) => (f.status ? [f.status] : []));
    expect(statuses).toEqual(['lobby', 'running']);
    const effects = replay.frames.flatMap((f) => f.effects ?? []);
    const count = (type: string) => effects.filter((e) => e.type === type).length;
    expect(count(EFFECTS.droppedIn)).toBeGreaterThan(20);
    expect(count(EFFECTS.bonked)).toBeGreaterThan(20);
    expect(count(EFFECTS.ringClosed)).toBe(1);
    expect(effects.filter((e) => e.via === 'gift').length).toBeGreaterThan(2);
    expect(count(EFFECTS.roundWon)).toBe(1);
    // Simulated viewers only: never a real person's name in a public file.
    expect(effects.every((e) => !e.actor || e.actor.provider === 'simulator')).toBe(true);
  });
});
