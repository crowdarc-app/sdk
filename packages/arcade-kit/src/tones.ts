import type { TeamId } from '@platform/event-contracts';
import { type SceneSpec, teamsOf } from '@platform/scene-kit';

/**
 * The kit's colours and type: the website's palette (coral, cobalt, mint, butter, ink, as in the
 * scene kit) made bolder for the arcade, and Figtree. No on-stream text is under 26 design px.
 */
export type Tone = 'coral' | 'cobalt' | 'mint' | 'butter' | 'ink';

export interface ToneColors {
  main: number;
  deep: number;
  soft: number;
  /** Text on `main`. */
  ink: number;
  /** A brighter variant for glows. */
  glow: number;
}

export const TONES: Readonly<Record<Tone, ToneColors>> = {
  coral: { main: 0xec6a4c, deep: 0xc4492c, soft: 0xfbdcd3, ink: 0xffffff, glow: 0xff9a7a },
  cobalt: { main: 0x254fda, deep: 0x1a3aa8, soft: 0xd8e0fb, ink: 0xffffff, glow: 0x6f93ff },
  mint: { main: 0x7ccaa6, deep: 0x3f8c69, soft: 0xdbf1e6, ink: 0x1d2433, glow: 0xa8f0cd },
  butter: { main: 0xf4d96c, deep: 0x9c7b12, soft: 0xf8e7a4, ink: 0x1d2433, glow: 0xfff0a0 },
  ink: { main: 0x1d2433, deep: 0x0d121c, soft: 0xdcdee3, ink: 0xffffff, glow: 0x5a6680 },
};

export const INK = 0x1d2433;
export const CREAM = 0xfef6ec;
export const GOLD = 0xf4c534;
export const SILVER = 0xc9d2de;
export const BRONZE = 0xd08a4c;

export interface TeamLook {
  id: TeamId;
  label: string;
  tone: Tone;
  colors: ToneColors;
}

/** The scene's two teams with their colours. */
export function teamLooks(scene: Pick<SceneSpec, 'teams'>): Record<TeamId, TeamLook> {
  const teams = teamsOf(scene);
  const look = (id: TeamId): TeamLook => {
    const t = teams[id];
    const tone = (t.tone in TONES ? t.tone : id === 'red' ? 'coral' : 'cobalt') as Tone;
    return { id, label: t.label, tone, colors: TONES[tone] };
  };
  return { red: look('red'), blue: look('blue') };
}

/** Keep a name short enough for a banner: at most `max` characters, with an ellipsis. */
export function shortName(name: string, max = 14): string {
  const chars = Array.from(name);
  return chars.length <= max ? name : `${chars.slice(0, max - 1).join('')}…`;
}

/** Deterministic hash of a string (layout, colours of house players). */
export function hash32(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
