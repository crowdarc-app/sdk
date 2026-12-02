import type { SceneSpec } from './spec.ts';

/**
 * Example scenes for the kit's tests: one per kind of game the builder's templates start from, so
 * every widget is checked against a realistic state. Not exported from the package.
 */

/** A race: lanes from a list in the state, plus a meter and counters. */
export const RACE_SCENE = {
  schemaVersion: 1,
  stage: [
    {
      type: 'lanes',
      label: 'First to {finish} wins',
      max: 'finish',
      lanes: { each: 'racers', label: 'name', value: 'distance', team: 'team', limit: 6 },
    },
    { type: 'meter', label: 'Hype', value: 'hype', max: 100, tone: 'butter', show: 'percent' },
    {
      type: 'counter',
      items: [
        { label: 'Laps', value: 'laps', tone: 'mint' },
        { label: 'Time', value: 'round.endsIn', format: 'clock' },
      ],
    },
  ],
  howToPlay: {
    steps: [{ say: 'GO', does: 'type it to push your racer' }],
    chips: ['GO'],
  },
} satisfies SceneSpec;

/** A vote: cards with a highlighted leader, and bars. */
export const VOTE_SCENE = {
  schemaVersion: 1,
  teams: { red: { label: 'Cats', tone: 'coral' }, blue: { label: 'Dogs', tone: 'cobalt' } },
  stage: [
    {
      type: 'cards',
      label: 'Vote now',
      cards: [
        { key: 'a', label: 'Pizza', value: 'votes.a' },
        { key: 'b', label: 'Tacos', value: 'votes.b', tone: 'mint' },
        { key: 'c', label: 'Sushi', value: 'votes.c', tone: 'butter' },
      ],
      highlight: 'leader',
      show: 'percent',
    },
    {
      type: 'bars',
      bars: [
        { label: '{teams.red.name}', value: 'teams.red.points', team: 'red' },
        { label: 'Dogs', value: 'teams.blue.points', team: 'blue' },
      ],
    },
  ],
  howToPlay: {
    steps: [
      { say: 'A, B or C', does: 'type a letter to vote' },
      { say: 'GIFT', does: 'counts as 3 votes' },
    ],
    chips: ['A', 'B', 'C'],
  },
  giftGuide: { rows: [{ gift: 'Rose', coins: 1, does: '3 votes' }] },
  moments: { gift: false },
} satisfies SceneSpec;

/** A boss fight and a territory grid. */
export const BOSS_SCENE = {
  schemaVersion: 1,
  header: {
    score: { red: 'teams.red.damage', blue: 'teams.blue.damage', label: 'damage' },
    players: { red: 'teams.red.players', blue: 'teams.blue.players' },
  },
  stage: [
    {
      type: 'boss',
      name: '{boss.name}',
      look: 'dragon',
      hp: 'boss.hp',
      maxHp: 'boss.maxHp',
      hitOn: ['boss-fight.hit'],
    },
    {
      type: 'grid',
      label: 'Castle walls',
      each: 'walls',
      columns: 4,
      owner: 'owner',
      name: '$key',
      value: 'hp',
      max: 10,
    },
  ],
  howToPlay: {
    steps: [{ say: 'HIT', does: 'type it to hit the dragon' }],
    chips: ['RED', 'BLUE', 'HIT'],
  },
  feed: { lines: { 'boss-fight.hit': '{actor} hit for {amount}' } },
  leaderboard: { title: 'Top hitters' },
} satisfies SceneSpec;

export const RACE_STATE = {
  round: {
    index: 2,
    phase: 'active',
    endsAt: 90_000,
    winner: null,
    startedAt: 30_000,
    endsIn: 61_000,
  },
  finish: 500,
  hype: 42,
  laps: 3,
  racers: [
    { name: 'Comet', distance: 320, team: 'red' },
    { name: 'Bolt', distance: 410, team: 'blue' },
    { name: 'Pebble', distance: 120 },
  ],
};

export const VOTE_STATE = {
  round: { index: 1, phase: 'active', endsAt: 60_000, winner: null },
  votes: { a: 12, b: 30, c: 8 },
  leader: 'b',
  teams: { red: { name: 'Cats', points: 4 }, blue: { points: 9 } },
};

export const BOSS_STATE = {
  round: { index: 1, phase: 'active', endsAt: 120_000, winner: null },
  boss: { name: 'Big Ember', hp: 1_250, maxHp: 5_000 },
  teams: { red: { damage: 2_100, players: 14 }, blue: { damage: 1_650, players: 11 } },
  walls: {
    N: { owner: 'red', hp: 7 },
    E: { owner: 'blue', hp: 3 },
    S: { owner: null, hp: 10 },
    W: { owner: 'red', hp: 1 },
  },
};
