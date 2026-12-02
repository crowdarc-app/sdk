import { parseScene, ReplaySchema, unboundPaths } from '@platform/scene-kit';
import { describe, expect, it } from 'vitest';
import REPLAY from '../scene/replay.json' with { type: 'json' };
import SCENE from '../scene/scene.json' with { type: 'json' };
import { EFFECTS } from '../src/game.ts';
import { MANIFEST } from '../src/manifest.ts';
import { recordReplay } from './record-replay.ts';

/**
 * The scene and the "Try it" replay ship with the game (ADR-025): they must stay true to it.
 */
// #region scene-checks
describe('the Tug of War scene', () => {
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

  it('has a feed line for every effect a viewer causes', () => {
    const lines = Object.keys(SCENE.feed.lines);
    for (const type of [EFFECTS.joined, EFFECTS.pulled, EFFECTS.cheered])
      expect(lines).toContain(type);
  });
});
// #endregion scene-checks

describe('the Try it replay', () => {
  it('is a valid replay of this game version', () => {
    const replay = ReplaySchema.parse(REPLAY);
    expect(replay.gameId).toBe(MANIFEST.gameId);
    expect(replay.gameVersion).toBe(MANIFEST.version);
  });

  it('is what the rules produce today (run `pnpm --filter @games/starter replay` after a change)', () => {
    expect(recordReplay()).toEqual(REPLAY);
  });

  it('shows a whole round: the lobby, both sides leading, gifts, and a winner', () => {
    const replay = ReplaySchema.parse(REPLAY);
    const statuses = replay.frames.flatMap((f) => (f.status ? [f.status] : []));
    expect(statuses).toEqual(['lobby', 'running']);
    const ropes = replay.frames.flatMap((f) =>
      typeof f.state?.rope === 'number' ? [f.state.rope] : [],
    );
    expect(Math.max(...ropes)).toBeGreaterThan(10);
    expect(Math.min(...ropes)).toBeLessThan(-10);
    const effects = replay.frames.flatMap((f) => f.effects ?? []);
    expect(effects.filter((e) => e.via === 'gift').length).toBeGreaterThan(2);
    expect(effects.some((e) => e.type === EFFECTS.roundEnded)).toBe(true);
    // Simulated viewers only: never a real person's name in a public file.
    expect(effects.every((e) => !e.actor || e.actor.provider === 'simulator')).toBe(true);
  });
});
