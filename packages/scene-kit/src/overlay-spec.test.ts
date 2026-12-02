import { describe, expect, it } from 'vitest';
import {
  isOverlayScene,
  overlayStatePaths,
  overlayUnboundPaths,
  parseOverlayScene,
} from './overlay-spec.ts';
import { parseScene } from './spec.ts';

/** The overlay scene (ADR-035): plain JSON, strict, no teams, rounds or how-to-play. */
const GOAL = {
  schemaVersion: 1,
  kind: 'overlay',
  stage: [
    {
      type: 'goal',
      title: '{goal.title}',
      value: 'goal.count',
      max: 'goal.target',
      reward: '{goal.reward}',
      unit: 'coins',
      note: 'Goal {goal.number|int} of {goals|int}',
    },
    { type: 'gifters', title: 'Top gifters', limit: 3 },
  ],
  alerts: { effects: ['gift-goal.gift'], title: '{actor} sent {giftName}', sub: '+{amount|int}' },
  celebrate: { effects: ['gift-goal.reached'], title: 'Goal reached!', sub: '{payload.reward}' },
};

const problems = (input: unknown) => {
  const r = parseOverlayScene(input);
  return r.ok ? [] : r.problems.map((p) => `${p.at}: ${p.message}`);
};

describe('parseOverlayScene', () => {
  it('accepts a goal overlay with alerts and a celebration', () => {
    expect(problems(GOAL)).toEqual([]);
    expect(isOverlayScene(GOAL)).toBe(true);
  });

  it('accepts counters, meters and a timer', () => {
    expect(
      problems({
        ...GOAL,
        stage: [
          {
            type: 'counter',
            items: [
              { label: 'Likes', value: 'likes' },
              { label: 'Follows', value: 'follows', tone: 'mint' },
            ],
          },
          { type: 'meter', label: 'Hype', value: 'hype', max: 100 },
          { type: 'timer', label: 'Time left', endsAt: 'timer.endsAt' },
        ],
      }),
    ).toEqual([]);
  });

  it('says a game scene is not an overlay scene, and the other way round', () => {
    expect(problems({ ...GOAL, kind: undefined })).toEqual([
      'kind: an overlay scene says "kind": "overlay" (a game has a game scene, with howToPlay)',
    ]);
    const game = parseScene(GOAL);
    expect(game.ok ? [] : game.problems.map((p) => p.message)).toEqual([
      'this is an overlay scene: a game scene has no "kind" (overlays use parseOverlayScene)',
    ]);
  });

  it('refuses what an overlay does not have, and what a scene cannot say', () => {
    expect(problems({ ...GOAL, howToPlay: { steps: [], chips: [] } })[0]).toMatch(/howToPlay/);
    expect(problems({ ...GOAL, teams: {} })[0]).toMatch(/teams/);
    expect(
      problems({ ...GOAL, stage: [{ type: 'tug', value: 'x', limit: 1, positive: 'red' }] }),
    ).not.toEqual([]);
    expect(
      problems({ ...GOAL, stage: [{ type: 'goal', title: 'Go', value: 'x', max: 10, x: 40 }] })[0],
    ).toMatch(/x/);
    expect(
      problems({
        ...GOAL,
        stage: [{ type: 'goal', title: 'See www.example.com', value: 'x', max: 10 }],
      }),
    ).toEqual(['stage.0.title: no links']);
    expect(
      problems({ ...GOAL, stage: [{ type: 'goal', title: 'Go', value: 'x', max: 0 }] }),
    ).toEqual(['stage.0.max: must be above 0']);
    expect(
      problems({ ...GOAL, stage: [{ type: 'gifters' }, { type: 'gifters', limit: 2 }] }),
    ).toEqual(['stage: one top gifters board is enough']);
    expect(problems({ ...GOAL, stage: [{ type: 'gifters', limit: 9 }] })[0]).toMatch(/limit/);
  });

  it('lists the paths an overlay reads, and those that name nothing', () => {
    const r = parseOverlayScene(GOAL);
    if (!r.ok) throw new Error('invalid');
    expect(overlayStatePaths(r.scene).map((p) => p.path)).toEqual([
      'goal.title',
      'goal.count',
      'goal.target',
      'goal.reward',
      'goal.number',
      'goals',
    ]);
    expect(
      overlayUnboundPaths(r.scene, [
        { goal: { title: 'a', count: 1, target: 5, reward: null, number: 1 }, goals: 2 },
      ]),
    ).toEqual([]);
    expect(overlayUnboundPaths(r.scene, [{ goal: { count: 1 } }]).map((p) => p.path)).toEqual([
      'goal.title',
      'goal.target',
      'goal.reward',
      'goal.number',
      'goals',
    ]);
  });
});
