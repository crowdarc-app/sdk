import { describe, expect, it } from 'vitest';
import TUG from '../../../games/starter/scene/scene.json' with { type: 'json' };
import {
  BOSS_SCENE,
  BOSS_STATE,
  RACE_SCENE,
  RACE_STATE,
  VOTE_SCENE,
  VOTE_STATE,
} from './fixtures.ts';
import { statePaths, unboundPaths } from './lint.ts';
import {
  isPath,
  MAX_SCENE_BYTES,
  parseScene,
  placeholders,
  type SceneSpec,
  sceneForCompetition,
  sceneOrThrow,
  templateProblem,
} from './spec.ts';

const minimal = (over: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  stage: [{ type: 'counter', items: [{ label: 'Score', value: 'score' }] }],
  howToPlay: { steps: [{ say: 'GO', does: 'type it' }], chips: ['GO'] },
  ...over,
});

/** The problems of a scene, as `at: message` lines. */
const problems = (input: unknown) => {
  const r = parseScene(input);
  return r.ok ? [] : r.problems.map((p) => `${p.at}: ${p.message}`);
};

describe('parseScene', () => {
  it('accepts the Tug of War scene and the example scenes', () => {
    for (const scene of [TUG, RACE_SCENE, VOTE_SCENE, BOSS_SCENE]) {
      expect(problems(scene)).toEqual([]);
    }
  });

  it('accepts every widget type', () => {
    const types = [TUG, RACE_SCENE, VOTE_SCENE, BOSS_SCENE].flatMap((s) =>
      (s as SceneSpec).stage.map((w) => w.type),
    );
    expect(new Set(types)).toEqual(
      new Set(['tug', 'lanes', 'grid', 'meter', 'bars', 'boss', 'counter', 'cards']),
    );
  });

  it('accepts a minimal scene: one widget and how to play', () => {
    const r = parseScene(minimal());
    expect(r.ok).toBe(true);
  });

  it('refuses what is not a scene', () => {
    expect(problems(null)).not.toEqual([]);
    expect(problems('scene')).not.toEqual([]);
    expect(problems([])).not.toEqual([]);
    expect(problems({ ...minimal(), schemaVersion: 2 })[0]).toMatch(/^schemaVersion:/);
  });

  it('refuses unknown fields, which are usually typos', () => {
    expect(problems({ ...minimal(), colour: 'red' })[0]).toMatch(/colour/);
    expect(
      problems(minimal({ stage: [{ type: 'meter', label: 'Hype', value: 'h', max: 1, size: 3 }] })),
    ).toEqual([expect.stringMatching(/^stage\.0: .*size/)]);
  });

  it('refuses unknown widgets, and says where', () => {
    expect(problems(minimal({ stage: [{ type: 'video', src: 'x' }] }))[0]).toMatch(/^stage\.0/);
  });

  it('needs one to four widgets', () => {
    expect(problems(minimal({ stage: [] }))[0]).toMatch(/^stage:/);
    const meter = { type: 'meter', label: 'M', value: 'm', max: 1 };
    expect(problems(minimal({ stage: [meter, meter, meter, meter, meter] }))[0]).toMatch(/^stage:/);
  });

  it('needs how to play: at least one step and one command', () => {
    expect(problems({ schemaVersion: 1, stage: minimal().stage })[0]).toMatch(/^howToPlay/);
    expect(problems(minimal({ howToPlay: { steps: [], chips: ['GO'] } }))[0]).toMatch(
      /^howToPlay\.steps/,
    );
    expect(
      problems(minimal({ howToPlay: { steps: [{ say: 'GO', does: 'x' }], chips: [] } }))[0],
    ).toMatch(/^howToPlay\.chips/);
  });

  it('refuses paths that are not simple paths', () => {
    for (const bad of [
      '',
      'teams..red',
      'teams.red.',
      'a b',
      'teams[0]',
      '$.teams',
      'teams/red',
      'a.b.c.d.e.f.g.h.i',
      '01',
      'x.1000',
    ]) {
      expect(
        problems(minimal({ stage: [{ type: 'meter', label: 'M', value: bad, max: 1 }] })),
        bad,
      ).toEqual([expect.stringMatching(/^stage\.0\.value: a path/)]);
    }
  });

  it('never lets a path reach an object prototype', () => {
    for (const bad of ['__proto__', 'a.constructor', 'prototype.x', 'a.__proto__.b']) {
      expect(isPath(bad), bad).toBe(false);
    }
    expect(isPath('teams.red.players')).toBe(true);
    expect(isPath('lanes.0.progress')).toBe(true);
    expect(isPath('_private2')).toBe(true);
  });

  it('checks every placeholder of a text', () => {
    expect(templateProblem('Round {round.index}')).toBeNull();
    expect(templateProblem('{actor} pulled for {team|team}')).toBeNull();
    expect(templateProblem('{time|clock} left')).toBeNull();
    expect(templateProblem('{a b}')).toMatch(/not a path/);
    expect(templateProblem('{x|shout}')).toMatch(/unknown format/);
    expect(templateProblem('{a}{b}{c}{d}{e}')).toMatch(/at most 4/);
    expect(templateProblem('half { open')).toMatch(/braces/);
    expect(templateProblem('}{')).toMatch(/braces/);
    expect(templateProblem('{__proto__}')).toMatch(/not a path/);
    expect(placeholders('{a.b|int} and {c}')).toEqual([
      { path: 'a.b', format: 'int' },
      { path: 'c', format: null },
    ]);
  });

  it('refuses links in anything shown on stream', () => {
    expect(
      problems(
        minimal({
          howToPlay: { steps: [{ say: 'GO', does: 'see www.example.com' }], chips: ['GO'] },
        }),
      ),
    ).toEqual([expect.stringMatching(/does: no links/)]);
    expect(
      problems(
        minimal({ howToPlay: { steps: [{ say: 'GO', does: 'x' }], chips: ['https://x.io'] } }),
      ),
    ).toEqual([expect.stringMatching(/chips\.0: no links/)]);
  });

  it('keeps labels short and plain', () => {
    const chips = ['A VERY LONG COMMAND NAME'];
    expect(
      problems(minimal({ howToPlay: { steps: [{ say: 'GO', does: 'x' }], chips } }))[0],
    ).toMatch(/^howToPlay\.chips\.0/);
    expect(
      problems(
        minimal({
          teams: { red: { label: '{x}', tone: 'coral' }, blue: { label: 'B', tone: 'cobalt' } },
        }),
      )[0],
    ).toMatch(/no placeholders/);
  });

  it('allows only the palette, no CSS colours', () => {
    expect(
      problems(
        minimal({ stage: [{ type: 'meter', label: 'M', value: 'm', max: 1, tone: '#ff0000' }] }),
      )[0],
    ).toMatch(/^stage\.0\.tone/);
    expect(
      problems(
        minimal({ stage: [{ type: 'meter', label: 'M', value: 'm', max: 1, tone: 'mint' }] }),
      ),
    ).toEqual([]);
  });

  it('refuses team names that are the same', () => {
    expect(
      problems(
        minimal({
          teams: { red: { label: 'Us', tone: 'coral' }, blue: { label: 'us', tone: 'mint' } },
        }),
      ),
    ).toEqual(['teams: the two teams need different names']);
  });

  it('checks limits that must be above zero', () => {
    expect(
      problems(minimal({ stage: [{ type: 'tug', value: 'v', limit: 0, positive: 'red' }] })),
    ).toEqual(['stage.0.limit: must be above 0']);
    expect(
      problems(minimal({ stage: [{ type: 'meter', label: 'M', value: 'v', max: -1 }] })),
    ).toEqual(['stage.0.max: must be above 0']);
  });

  it('refuses card keys that repeat', () => {
    const cards = [
      { key: 'a', label: 'A' },
      { key: 'a', label: 'B' },
    ];
    expect(problems(minimal({ stage: [{ type: 'cards', cards }] }))).toEqual([
      'stage.0.cards: card keys must differ',
    ]);
  });

  it('checks feed and moment effect types', () => {
    expect(problems(minimal({ feed: { lines: { 'tug.pulled:gift': '{actor}' } } }))).toEqual([]);
    expect(problems(minimal({ feed: { lines: { pulled: '{actor}' } } }))[0]).toMatch(
      /^feed\.lines/,
    );
    expect(problems(minimal({ feed: { lines: { 'tug.pulled:magic': '{actor}' } } }))[0]).toMatch(
      /how it was sent/,
    );
    expect(
      problems(minimal({ moments: { gift: { effects: ['Tug.Pulled'], title: 'x' } } }))[0],
    ).toMatch(/^moments\.gift/);
  });

  it('allows at most 16 feed lines', () => {
    const lines = Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`g.e${i}`, '{actor}']));
    expect(problems(minimal({ feed: { lines } }))).toEqual(['feed.lines: at most 16 feed lines']);
  });

  it('keeps website buttons small and plain', () => {
    const button = (send: unknown) =>
      problems(minimal({ controls: { buttons: [{ label: 'PULL', send }] } }));
    expect(button({ action: 'pull' })).toEqual([]);
    expect(button({})[0]).toMatch(/one to four fields/);
    expect(button({ action: { nested: true } })[0]).toMatch(/^controls\.buttons\.0\.send/);
    expect(button({ 'bad key': 1 })[0]).toMatch(/^controls\.buttons\.0\.send/);
  });

  it('takes a game without two crews (`solo`), joining one team or none', () => {
    expect(problems(minimal({ solo: {} }))).toEqual([]);
    expect(problems(minimal({ solo: { joinAs: 'red' } }))).toEqual([]);
    expect(problems(minimal({ solo: { joinAs: 'green' } }))[0]).toMatch(/^solo\.joinAs/);
    expect(problems(minimal({ solo: { team: 'red' } }))[0]).toMatch(/^solo/);
    // No team scores in the header of a game without teams.
    expect(
      problems(
        minimal({
          solo: {},
          header: { score: { red: 'a', blue: 'b', label: 'points' } },
        }),
      ),
    ).toEqual([
      'header: a game without two crews (`solo`) shows no team score or players in its header',
    ]);
  });

  it('refuses a scene that is too big', () => {
    const steps = [{ say: 'GO', does: 'x'.repeat(60) }];
    const huge = minimal({
      howToPlay: { steps, chips: ['GO'] },
      feed: { lines: { 'g.a': 'y'.repeat(80) } },
      pad: 'z'.repeat(MAX_SCENE_BYTES),
    });
    expect(problems(huge)[0]).toMatch(/^\(scene\): too big/);
  });

  it('refuses what is not plain JSON', () => {
    const loop: Record<string, unknown> = { schemaVersion: 1 };
    loop.self = loop;
    expect(problems(loop)).toEqual(['(scene): not plain JSON']);
  });

  it('sceneOrThrow lists every problem', () => {
    expect(() => sceneOrThrow({ schemaVersion: 1 }, 'tug scene')).toThrow(
      /tug scene is invalid: stage: .*howToPlay/,
    );
    expect(sceneOrThrow(minimal()).stage).toHaveLength(1);
  });
});

describe('unboundPaths', () => {
  it('finds the paths a scene reads that name nothing in the state', () => {
    expect(unboundPaths(BOSS_SCENE, [BOSS_STATE])).toEqual([]);
    expect(unboundPaths(RACE_SCENE, [RACE_STATE])).toEqual([]);
    expect(unboundPaths(VOTE_SCENE, [VOTE_STATE])).toEqual([]);
    expect(unboundPaths(BOSS_SCENE, [{ ...BOSS_STATE, boss: { hp: 1 } }])).toEqual([
      { at: 'stage.0.name', path: 'boss.name' },
      { at: 'stage.0.maxHp', path: 'boss.maxHp' },
    ]);
  });

  it('lists every path, placeholders included', () => {
    const paths = statePaths(RACE_SCENE).map((p) => p.path);
    expect(paths).toEqual(
      expect.arrayContaining(['finish', 'racers', 'hype', 'laps', 'round.endsIn', 'round.index']),
    );
  });
});

it('selects team instructions and score bindings only for an opted-in scene', () => {
  const base = sceneOrThrow(
    minimal({
      solo: { joinAs: 'red' },
      teamPlay: {
        header: { score: { red: 'teams.red.points', blue: 'teams.blue.points', label: 'Wins' } },
        howToPlay: { steps: [{ say: 'RED or BLUE', does: 'pick a team' }], chips: ['RED', 'BLUE'] },
      },
    }),
  );
  expect(sceneForCompetition(base, undefined)).toBe(base);
  const teams = sceneForCompetition(base, 'teams');
  expect(teams.solo).toBeUndefined();
  expect(teams.howToPlay.chips).toEqual(['RED', 'BLUE']);
  expect(teams.header?.score?.red).toBe('teams.red.points');
  expect(sceneForCompetition(teams, 'teams')).toBe(teams);
});
