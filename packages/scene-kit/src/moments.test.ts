import type { ActorProfile, GameEffect } from '@platform/event-contracts';
import { describe, expect, it } from 'vitest';
import {
  coachCard,
  feedLine,
  giftMoment,
  type RoundView,
  refusalLine,
  renameLines,
  roundMoment,
  roundOf,
  roundRemainingMs,
  teamNeedingPlayers,
} from './moments.ts';
import { sceneOrThrow } from './spec.ts';

const scene = sceneOrThrow({
  schemaVersion: 1,
  teams: { red: { label: 'Cats', tone: 'coral' }, blue: { label: 'Dogs', tone: 'cobalt' } },
  stage: [{ type: 'tug', value: 'rope', limit: 100, positive: 'red' }],
  howToPlay: { steps: [{ say: 'PULL', does: 'pull' }], chips: ['PULL'] },
  feed: {
    lines: {
      'tug.pulled': '{actor} pulled for {team}',
      'tug.pulled:gift': '{actor} sent {giftName}',
      'tug.joined': '{actor} joined {team}',
    },
  },
  moments: {
    roundWon: { title: '{winner} take it!', sub: 'Round {round}' },
    gift: { effects: ['tug.pulled'], minAmount: 5, title: '{actor}: {giftName}', sub: '+{amount}' },
  },
});

const ana: ActorProfile = { actorId: 'tiktok:ana', provider: 'tiktok', displayName: 'ana' };
const effect = (over: Partial<GameEffect> = {}): GameEffect => ({
  type: 'tug.pulled',
  actorId: ana.actorId,
  actor: ana,
  teamId: 'red',
  via: 'comment',
  amount: 2,
  ...over,
});
const round = (over: Partial<RoundView> = {}): RoundView => ({
  index: 1,
  phase: 'active',
  endsAt: 90_000,
  startedAt: 0,
  winner: null,
  ...over,
});

describe('the round', () => {
  it('is read through the scene round paths (default: round.*)', () => {
    expect(
      roundOf(scene, {
        round: { index: 2, phase: 'ended', endsAt: 5, winner: 'blue', startedAt: 1 },
      }),
    ).toEqual({ index: 2, phase: 'ended', endsAt: 5, startedAt: 1, winner: 'blue' });
    const custom = sceneOrThrow({
      ...scene,
      round: { index: 'r.n', phase: 'r.p', endsAt: 'r.e', winner: 'r.w' },
    });
    expect(roundOf(custom, { r: { n: 4, p: 'waiting', e: null, w: null } })).toEqual({
      index: 4,
      phase: 'waiting',
      endsAt: null,
      startedAt: null,
      winner: null,
    });
  });

  it('is null when the state has none, or an odd phase', () => {
    expect(roundOf(scene, {})).toBeNull();
    expect(roundOf(scene, { round: { index: 1, phase: 'playing' } })).toBeNull();
    expect(roundOf(scene, null)).toBeNull();
  });

  it('counts down on the engine clock', () => {
    expect(roundRemainingMs(round(), 30_000)).toBe(60_000);
    expect(roundRemainingMs(round(), 100_000)).toBe(0);
    expect(roundRemainingMs(round({ phase: 'ended' }), 0)).toBe(0);
    expect(roundRemainingMs(round({ endsAt: null }), 0)).toBeNull();
    expect(roundRemainingMs(round(), null)).toBeNull();
  });
});

describe('teaching cards', () => {
  it('asks to pick a team before the start', () => {
    expect(coachCard('lobby', null)).toEqual({ kind: 'lobby' });
  });

  it('shows instructions while waiting and removes them on the first active state', () => {
    expect(coachCard('running', round({ phase: 'waiting', index: 3 }))).toEqual({
      kind: 'how',
      round: 3,
    });
    for (const phase of ['active', 'ended'] as const) {
      for (const status of ['lobby', 'paused', 'running', 'ended'] as const)
        expect(coachCard(status, round({ phase }))).toBeNull();
    }
    expect(coachCard('running', null)).toBeNull();
  });

  it('asks for players when one side is empty', () => {
    expect(teamNeedingPlayers('running', round(), { red: 0, blue: 3 })).toBe('red');
    expect(teamNeedingPlayers('running', round(), { red: 2, blue: 0 })).toBe('blue');
    expect(teamNeedingPlayers('running', round(), { red: 0, blue: 0 })).toBeNull();
    expect(teamNeedingPlayers('lobby', round(), { red: 0, blue: 3 })).toBeNull();
    expect(teamNeedingPlayers('running', round(), { red: null, blue: null })).toBeNull();
  });
});

describe('moments', () => {
  it('shows a round won when the round ends', () => {
    const m = roundMoment(scene, round(), round({ phase: 'ended', winner: 'red', index: 1 }));
    expect(m).toMatchObject({ kind: 'round', title: 'Cats take it!', sub: 'Round 1', team: 'red' });
    const draw = roundMoment(scene, round(), round({ phase: 'ended', winner: 'draw' }));
    expect(draw).toMatchObject({ title: 'Draw!', team: null });
  });

  it('shows no stale round moment', () => {
    // The first state a page sees, a recap that was already on, a new round.
    expect(roundMoment(scene, null, round({ phase: 'ended', winner: 'red' }))).toBeNull();
    expect(
      roundMoment(scene, round({ phase: 'ended' }), round({ phase: 'ended', winner: 'red' })),
    ).toBeNull();
    expect(roundMoment(scene, round({ index: 1 }), round({ index: 2, phase: 'ended' }))).toBeNull();
  });

  it('puts a big enough gift on stage', () => {
    const gift = effect({ via: 'gift', giftName: 'Rose', amount: 8 });
    expect(giftMoment(scene, gift, false)).toMatchObject({
      kind: 'gift',
      title: 'ana: Rose',
      sub: '+8',
      team: 'red',
      actor: ana,
    });
    expect(giftMoment(scene, { ...gift, amount: 4 }, false)).toBeNull();
    expect(giftMoment(scene, { ...gift, type: 'tug.cheered' }, false)).toBeNull();
    expect(giftMoment(scene, effect(), false)).toBeNull();
  });

  it('puts no gift on stage in calm mode, or when the scene says so', () => {
    const gift = effect({ via: 'gift', giftName: 'Rose', amount: 8 });
    expect(giftMoment(scene, gift, true)).toBeNull();
    expect(giftMoment({ ...scene, moments: { gift: false } }, gift, false)).toBeNull();
    // No gift rule: any gift, with the kit's words.
    expect(giftMoment({ ...scene, moments: {} }, gift, false)?.title).toBe('ana sent Rose');
  });
});

describe('moments in Romanian', () => {
  const plain = { ...scene, teams: undefined, moments: {} };
  const ended = (winner: RoundView['winner']) =>
    roundMoment(plain, round({ index: 3 }), round({ phase: 'ended', winner, index: 3 }));

  it('gives the platform’s own words a Romanian version', () => {
    expect(ended('blue')).toMatchObject({
      title: 'Blue wins!',
      sub: 'Round 3',
      titleRo: 'Echipa Albastru câștigă!',
      subRo: 'Runda 3',
    });
    expect(ended('draw')).toMatchObject({ title: 'Draw!', titleRo: 'Egalitate!' });
    const gift = effect({ via: 'gift', giftName: 'Rose', amount: 8 });
    expect(giftMoment(plain, gift, false)).toMatchObject({
      title: 'ana sent Rose',
      titleRo: 'ana trimite Rose',
    });
    // A gift without a name, from nobody known.
    const unnamed = effect({ via: 'gift', giftName: undefined, actor: undefined, amount: 8 });
    expect(giftMoment(plain, unnamed, false)).toMatchObject({
      title: 'Someone sent a gift',
      titleRo: 'Cineva trimite un cadou',
    });
  });

  it('uses a game’s own Romanian, with its team names', () => {
    const own = sceneOrThrow({
      schemaVersion: 1,
      teams: { red: { label: 'Cats', tone: 'coral' }, blue: { label: 'Dogs', tone: 'cobalt' } },
      stage: [{ type: 'tug', value: 'rope', limit: 100, positive: 'red' }],
      howToPlay: { steps: [{ say: 'PULL', does: 'pull' }], chips: ['PULL'] },
      moments: {
        roundWon: {
          title: '{winner} take it!',
          titleRo: '{winner} o iau!',
          sub: 'Pull {round}',
          subRo: 'Tragerea {round}',
          draw: 'Nobody pulls',
          drawRo: 'Nimeni nu trage',
        },
        gift: {
          effects: ['tug.pulled'],
          title: '{actor}: {giftName}',
          titleRo: '{actor} dă {giftName}',
          sub: '+{amount}',
          subRo: '+{amount} trageri',
        },
      },
    });
    const won = roundMoment(own, round(), round({ phase: 'ended', winner: 'red' }));
    expect(won).toMatchObject({ titleRo: 'Cats o iau!', subRo: 'Tragerea 1' });
    const draw = roundMoment(own, round(), round({ phase: 'ended', winner: 'draw' }));
    expect(draw).toMatchObject({ title: 'Nobody pulls', titleRo: 'Nimeni nu trage' });
    const gift = giftMoment(own, effect({ via: 'gift', giftName: 'Rose', amount: 1200 }), false);
    expect(gift).toMatchObject({ titleRo: 'ana dă Rose', subRo: '+1.200 trageri' });
  });

  it('leaves a game’s own words without Romanian as they are (its locale translates them)', () => {
    const won = roundMoment(scene, round(), round({ phase: 'ended', winner: 'red' }));
    expect(won?.titleRo).toBeUndefined();
    // Its sub ("Round {round}") repeats the built-in English, so it has the built-in Romanian.
    expect(won?.subRo).toBe('Runda 1');
    const gift = giftMoment(scene, effect({ via: 'gift', giftName: 'Rose', amount: 8 }), false);
    expect(gift?.titleRo).toBeUndefined();
    expect(gift?.subRo).toBeUndefined();
    // A title of its own with the platform's sub: the sub still has its Romanian.
    const titled = roundMoment(
      { ...plain, moments: { roundWon: { title: '{winner} did it' } } },
      round(),
      round({ phase: 'ended', winner: 'red' }),
    );
    expect(titled).toMatchObject({ title: 'Red did it', sub: 'Round 1', subRo: 'Runda 1' });
    expect(titled?.titleRo).toBeUndefined();
  });

  it('writes payload words in Romanian from `wordsRo` in feed lines and moments', () => {
    const words = sceneOrThrow({
      schemaVersion: 1,
      stage: [{ type: 'tug', value: 'rope', limit: 100, positive: 'red' }],
      howToPlay: { steps: [{ say: 'CAST', does: 'cast' }], chips: ['CAST'] },
      feed: {
        lines: { 'fish.caught': '{actor} caught a {payload.fish}' },
        linesRo: { 'fish.caught': '{actor} a prins un {payload.fish}' },
      },
      moments: {
        gift: {
          effects: ['fish.caught'],
          title: '{actor}: {payload.fish}',
          titleRo: '{actor}: {payload.fish}',
          sub: 'it was {payload.result}',
          subRo: 'a fost {payload.result}',
        },
      },
      wordsRo: { 'golden carp': 'crap auriu', banked: 'pus la adăpost' },
    });
    const caught = effect({
      type: 'fish.caught',
      via: 'gift',
      giftName: 'Rose',
      payload: { fish: 'golden carp', result: 'banked' },
    });
    expect(feedLine(words, caught)).toMatchObject({
      text: 'ana caught a golden carp',
      textRo: 'ana a prins un crap auriu',
    });
    expect(giftMoment(words, caught, false)).toMatchObject({
      title: 'ana: golden carp',
      titleRo: 'ana: crap auriu',
      sub: 'it was banked',
      subRo: 'a fost pus la adăpost',
    });
    const other = effect({ type: 'fish.caught', via: 'gift', payload: { fish: 'boot' } });
    expect(feedLine(words, other)?.textRo).toBe('ana a prins un boot');
  });

  it('gives a gift title that repeats the built-in English the built-in Romanian', () => {
    const same = sceneOrThrow({
      ...plain,
      moments: { gift: { effects: ['x.y'], title: '{actor} sent {giftName}', sub: '+{amount}' } },
    });
    const gift = effect({ type: 'x.y', via: 'gift', giftName: 'Crown', amount: 6 });
    expect(giftMoment(same, gift, false)).toMatchObject({
      title: 'ana sent Crown',
      titleRo: 'ana trimite Crown',
    });
    const own = sceneOrThrow({
      ...plain,
      moments: { gift: { effects: ['x.y'], title: '{actor} gave {giftName}' } },
    });
    expect(giftMoment(own, gift, false)?.titleRo).toBeUndefined();
  });

  it('checks `wordsRo`: plain words, at most 64', () => {
    expect(() => sceneOrThrow({ ...plain, wordsRo: { cut: '{tăiat}' } })).toThrow();
    expect(() => sceneOrThrow({ ...plain, wordsRo: { cut: '' } })).toThrow();
    const many = Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`w${i}`, `c${i}`]));
    expect(() => sceneOrThrow({ ...plain, wordsRo: many })).toThrow();
    expect(sceneOrThrow({ ...plain, wordsRo: { cut: 'tăiat' } }).wordsRo).toEqual({ cut: 'tăiat' });
  });

  it('keeps old scenes valid and checks the new fields’ length', () => {
    expect(() =>
      sceneOrThrow({ ...plain, moments: { roundWon: { title: 'x', titleRo: 'y'.repeat(41) } } }),
    ).toThrow();
  });
});

describe('the feed', () => {
  it('writes the scene line for an effect, the :via line first', () => {
    expect(feedLine(scene, effect())).toMatchObject({
      text: 'ana pulled for Cats',
      team: 'red',
      gift: false,
      actorId: 'tiktok:ana',
    });
    expect(feedLine(scene, effect({ via: 'gift', giftName: 'Rose' }))).toMatchObject({
      text: 'ana sent Rose',
      gift: true,
    });
    expect(feedLine(scene, effect({ type: 'tug.other' }))).toBeNull();
    expect(feedLine({ ...scene, feed: undefined }, effect())).toBeNull();
  });

  it('never uses an inherited key as a line', () => {
    expect(feedLine(scene, effect({ type: 'constructor' }))).toBeNull();
  });

  it('says why a chat command did nothing, in both languages', () => {
    expect(refusalLine({ actor: ana, reason: 'cooldown' })).toMatchObject({
      text: 'ana: too fast, wait a moment',
      textRo: 'ana: prea repede, mai așteaptă puțin',
    });
    expect(refusalLine({ actor: ana, reason: 'round_not_active' }).textRo).toBe(
      'ana: așteaptă runda următoare',
    );
    expect(refusalLine({ actor: ana, reason: 'team_locked' }).textRo).toBe(
      'ana: rămâi în echipă până se termină runda',
    );
    expect(refusalLine({ actor: ana, reason: 'invalid_target' })).toMatchObject({
      text: 'ana: that did not count',
      textRo: 'ana: asta nu a contat',
    });
    // A game's own message is in its words: the stage translates it if it can.
    expect(
      refusalLine({ actor: ana, reason: 'game_rejected', message: 'too small' }).textRo,
    ).toBeUndefined();
    expect(
      refusalLine({ actor: ana, reason: 'game_rejected', message: 'too small to pull' }),
    ).toMatchObject({
      text: 'ana: too small to pull',
      hint: true,
    });
  });

  it('renames a hidden player in lines already shown', () => {
    const line = feedLine(scene, effect());
    if (!line) throw new Error('no line');
    const hidden = { ...ana, displayName: 'hidden player' };
    const [renamed] = renameLines([line], new Map([[ana.actorId, 'ana']]), [hidden]);
    expect(renamed?.text).toBe('hidden player pulled for Cats');
  });
});
