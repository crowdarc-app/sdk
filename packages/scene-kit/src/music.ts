import { num, resolve } from './bind.ts';
import { roundOf } from './moments.ts';
import type { SceneSpec } from './spec.ts';

/**
 * The game's own music (ADR-033), as the stream link page should play it now: a scene's `music`
 * read from the state, only while a round runs in a running match. Pure, so it is tested without
 * a browser; the page plays it with the game's sound engine.
 */
export interface SceneMusic {
  bpm: number;
  /** Engine time (ms) of beat 0. */
  startedAt: number;
  /** The track the state names, or null (the plain beat). */
  track: string | null;
  /** Changes when the music must start again (a new round, another tempo). */
  key: string;
}

/** Tempos played; anything else is a mistake in the state and plays nothing. */
export const MUSIC_BPM = { min: 40, max: 240 } as const;

export function musicOf(
  scene: Pick<SceneSpec, 'music' | 'round'>,
  state: unknown,
  status: string | null | undefined,
): SceneMusic | null {
  const music = scene.music;
  if (!music) return null;
  if (status !== undefined && status !== null && status !== 'running') return null;
  const round = roundOf(scene, state);
  if (round?.phase !== 'active') return null;
  const bpm = num(state, music.bpm);
  const startedAt = num(state, music.startedAt);
  if (bpm === null || bpm < MUSIC_BPM.min || bpm > MUSIC_BPM.max || startedAt === null) return null;
  const track = music.track ? resolve(state, music.track) : null;
  const id = typeof track === 'string' && /^[a-z0-9-]{1,40}$/.test(track) ? track : null;
  return { bpm, startedAt, track: id, key: `${round.index}:${startedAt}:${bpm}:${id ?? ''}` };
}
