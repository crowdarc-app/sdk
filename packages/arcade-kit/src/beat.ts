/**
 * The beat clock for music games, on engine time. A LIVE reaches viewers a few seconds late, so no
 * game asks for precise timing: what counts is a loose window of 2 to 4 seconds (a few beats), and
 * the pulse on screen is only there to feel the music.
 */
export interface Beat {
  /** Beats since the start (0 before the first). */
  index: number;
  /** 0 at a beat, rising to 1 just before the next. */
  phase: number;
  /** 1 on the beat, fading to 0 (for a glow or a bounce). */
  pulse: number;
  /** Bars since the start, and the beat within the bar (0..beatsPerBar-1). */
  bar: number;
  inBar: number;
}

export function beatAt(ms: number, bpm: number, offsetMs = 0, beatsPerBar = 4): Beat {
  const period = 60_000 / Math.max(1, bpm);
  const t = Math.max(0, ms - offsetMs);
  const raw = t / period;
  const index = Math.floor(raw);
  const phase = raw - index;
  return {
    index,
    phase,
    pulse: (1 - phase) ** 3,
    bar: Math.floor(index / beatsPerBar),
    inBar: index % beatsPerBar,
  };
}

/** Rhythm windows on LIVE are between these lengths (the stream delay is a few seconds). */
export const LOOSE_WINDOW_MS = { min: 2_000, max: 4_000 } as const;

/** A window of `beats` beats at `bpm`, kept between 2 and 4 seconds. */
export function looseWindowMs(bpm: number, beats = 4): number {
  const ms = (beats * 60_000) / Math.max(1, bpm);
  return Math.min(LOOSE_WINDOW_MS.max, Math.max(LOOSE_WINDOW_MS.min, ms));
}

export interface Window {
  index: number;
  /** 0..1 through the window. */
  phase: number;
  leftMs: number;
}

/** Which window `ms` falls in, windows of `windowMs` from `startMs`. */
export function windowAt(ms: number, windowMs: number, startMs = 0): Window {
  const t = Math.max(0, ms - startMs);
  const index = Math.floor(t / windowMs);
  const into = t - index * windowMs;
  return { index, phase: into / windowMs, leftMs: windowMs - into };
}
