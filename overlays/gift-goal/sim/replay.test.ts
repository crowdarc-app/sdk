import { overlayUnboundPaths, parseOverlayScene, ReplaySchema } from '@platform/scene-kit';
import { describe, expect, it } from 'vitest';
import REPLAY from '../scene/replay.json' with { type: 'json' };
import SCENE from '../scene/scene.json' with { type: 'json' };
import { MANIFEST } from '../src/manifest.ts';
import { EFFECTS } from '../src/overlay.ts';
import { recordReplay } from './record-replay.ts';

describe('the Gift Goal scene', () => {
  it('is a valid overlay scene', () => {
    const r = parseOverlayScene(SCENE);
    expect(r.ok ? [] : r.problems).toEqual([]);
  });

  it('reads only paths the public state has', () => {
    const r = parseOverlayScene(SCENE);
    if (!r.ok) throw new Error('invalid scene');
    const states = ReplaySchema.parse(REPLAY).frames.flatMap((f) => (f.state ? [f.state] : []));
    expect(overlayUnboundPaths(r.scene, states)).toEqual([]);
  });

  it('alerts on counted gifts and celebrates a goal', () => {
    expect(SCENE.alerts.effects).toEqual([EFFECTS.counted]);
    expect(SCENE.celebrate.effects).toEqual([EFFECTS.reached]);
    expect(Object.keys(SCENE.feed.lines)).toEqual([EFFECTS.thanked]);
  });
});

describe('the Try it replay', () => {
  it('is a valid replay of this version, and what the rules produce today', () => {
    const replay = ReplaySchema.parse(REPLAY);
    expect(replay.gameId).toBe(MANIFEST.gameId);
    expect(replay.gameVersion).toBe(MANIFEST.version);
    expect(recordReplay()).toEqual(REPLAY);
  });

  it('fills a goal and starts the next, from simulated viewers only', () => {
    const replay = ReplaySchema.parse(REPLAY);
    const effects = replay.frames.flatMap((f) => f.effects ?? []);
    expect(effects.filter((e) => e.type === EFFECTS.counted).length).toBeGreaterThan(10);
    expect(effects.some((e) => e.type === EFFECTS.reached)).toBe(true);
    expect(effects.every((e) => !e.actor || e.actor.provider === 'simulator')).toBe(true);
  });
});
