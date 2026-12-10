import { parseScene, placeholders, type SceneSpec, sceneForCompetition } from '@platform/scene-kit';
import { describe, expect, it } from 'vitest';
import SCENE from '../scene/scene.json' with { type: 'json' };
import { GIFT_ACTIONS } from '../src/gifts.ts';
import { countRo, giftActionRo, romanianScene, teamWinsRo } from './ro.ts';

const scene = SCENE as SceneSpec;
const ro = romanianScene(scene);
/** What viewers type: these stay as they are. */
const COMMANDS = new Set(['JOIN', 'BONK', 'RED or BLUE']);
const holes = (text: string) => placeholders(text).map((p) => `${p.path}|${p.format}`);

describe('Bonk Bowl in Romanian', () => {
  it('is a valid scene, solo and in teams', () => {
    const parsed = parseScene(ro);
    expect(parsed.ok ? [] : parsed.problems).toEqual([]);
    expect(parseScene(sceneForCompetition(ro, 'teams')).ok).toBe(true);
  });

  it('has a Romanian feed line for every English one, with the same placeholders', () => {
    const lines = scene.feed?.lines ?? {};
    const linesRo = ro.feed?.linesRo ?? {};
    expect(Object.keys(linesRo).sort()).toEqual(Object.keys(lines).sort());
    for (const [key, english] of Object.entries(lines)) {
      const romanian = linesRo[key] ?? '';
      expect(holes(romanian).sort(), key).toEqual(holes(english).sort());
      expect(romanian, key).not.toBe(english);
    }
  });

  it('explains every step in Romanian, keeping the commands', () => {
    const all = [...ro.howToPlay.steps, ...(ro.teamPlay?.howToPlay.steps ?? [])];
    for (const step of all) {
      expect(step.doesRo, step.does).toBeTruthy();
      expect(step.doesRo).not.toBe(step.does);
      if (COMMANDS.has(step.say)) expect(step.sayRo, step.say).toBeUndefined();
      else expect(step.sayRo, step.say).toBeTruthy();
    }
    expect(ro.howToPlay.chips).toEqual(scene.howToPlay.chips);
    expect(ro.controls?.buttons.map((b) => b.label)).toEqual(['BONK']);
  });

  it('names every gift action in Romanian, and leaves other text alone', () => {
    for (const action of GIFT_ACTIONS) {
      expect(giftActionRo(action.label), action.id).not.toBe(action.label);
    }
    expect(giftActionRo('My own caption')).toBe('My own caption');
  });

  it('translates every label, row and moment', () => {
    const english = (s: SceneSpec) => [
      ...s.stage.flatMap((w) => [
        w.label,
        ...(w.type === 'counter' ? w.items.map((i) => i.label) : []),
      ]),
      s.giftGuide?.title,
      s.giftGuide?.note,
      ...(s.giftGuide?.rows.flatMap((r) => [r.gift, r.does]) ?? []),
      s.leaderboard?.title,
      s.moments?.roundWon?.title,
      s.moments?.roundWon?.sub,
      s.moments?.roundWon?.draw,
      s.moments?.gift ? s.moments.gift.title : undefined,
      ...(s.controls?.buttons.map((b) => b.hint) ?? []),
      s.teamPlay?.roundWon?.title,
      s.teamPlay?.roundWon?.sub,
      s.teamPlay?.roundWon?.draw,
    ];
    const before = english(scene);
    const after = english(ro);
    before.forEach((text, i) => {
      if (text === undefined) return;
      expect(after[i], text).toBeTruthy();
      expect(after[i], text).not.toBe(text);
    });
    // The English card's second line is the game's English words.
    expect(ro.moments?.gift).not.toHaveProperty('sub');
    expect(ro.teams?.blue.label).toBe('Albastru');
  });

  it('counts and crowns in Romanian', () => {
    expect(countRo(1, 'lovitură', 'lovituri')).toBe('1 lovitură');
    expect(countRo(3, 'lovitură', 'lovituri')).toBe('3 lovituri');
    expect(countRo(20, 'lovitură', 'lovituri')).toBe('20 de lovituri');
    expect(countRo(1500, 'lovitură', 'lovituri')).toBe('1.500 de lovituri');
    expect(countRo(0, 'RĂMAS', 'RĂMAȘI')).toBe('0 RĂMAȘI');
    expect(teamWinsRo('Albastru')).toBe('Albaștrii câștigă!');
  });
});
