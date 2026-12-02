import { describe, expect, it } from 'vitest';
import { musicOf } from './music.ts';
import { parseScene, type SceneSpec } from './spec.ts';

const scene = (music?: SceneSpec['music']): SceneSpec => {
  const r = parseScene({
    schemaVersion: 1,
    stage: [{ type: 'meter', label: 'Groove', value: 'groove', max: 100 }],
    howToPlay: { steps: [{ say: 'SPIN', does: 'dance' }], chips: ['SPIN'] },
    ...(music && { music }),
  });
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r.scene;
};
const MUSIC = { bpm: 'song.bpm', startedAt: 'song.startedAt', track: 'song.id' };
const state = (phase: string, extra: Record<string, unknown> = {}) => ({
  round: { index: 2, phase, endsAt: 90_000, winner: null },
  song: { bpm: 116, startedAt: 1_000, id: 'club', ...extra },
  groove: 0,
});

describe('the game’s own music', () => {
  it('is checked like the rest of the scene', () => {
    expect(parseScene({ ...scene(), music: { bpm: 'a..b', startedAt: 'x' } }).ok).toBe(false);
    expect(parseScene({ ...scene(), music: { bpm: 'x', startedAt: 'y', volume: 1 } }).ok).toBe(
      false,
    );
    expect(scene(MUSIC).music).toEqual(MUSIC);
  });

  it('plays while a round runs, with its tempo, first beat and track', () => {
    expect(musicOf(scene(MUSIC), state('active'), 'running')).toEqual({
      bpm: 116,
      startedAt: 1_000,
      track: 'club',
      key: '2:1000:116:club',
    });
  });

  it('is silent between rounds, while the match is paused or over, and for a scene without it', () => {
    expect(musicOf(scene(MUSIC), state('waiting'), 'running')).toBeNull();
    expect(musicOf(scene(MUSIC), state('ended'), 'running')).toBeNull();
    expect(musicOf(scene(MUSIC), state('active'), 'paused')).toBeNull();
    expect(musicOf(scene(MUSIC), state('active'), 'lobby')).toBeNull();
    expect(musicOf(scene(), state('active'), 'running')).toBeNull();
  });

  it('plays nothing for a tempo out of range, and the plain beat for a track it cannot name', () => {
    expect(musicOf(scene(MUSIC), state('active', { bpm: 600 }), 'running')).toBeNull();
    expect(musicOf(scene(MUSIC), state('active', { startedAt: null }), 'running')).toBeNull();
    expect(musicOf(scene(MUSIC), state('active', { id: '../x' }), 'running')?.track).toBeNull();
    expect(
      musicOf(scene({ bpm: 'song.bpm', startedAt: 'song.startedAt' }), state('active'), null)
        ?.track,
    ).toBeNull();
  });
});
