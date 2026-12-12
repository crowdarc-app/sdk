import { NameFilter, type TeamId } from '@platform/event-contracts';
import {
  DEFAULT_TEAMS,
  type Each,
  type Format,
  type Item,
  isPath,
  type SceneSpec,
} from './spec.ts';

/**
 * Reading the public state through a scene's paths. Pure and defensive: the state comes from a game
 * (possibly AI-written) and a path may point at nothing, or at the wrong kind of value. Nothing here
 * throws; a missing value reads as `null` and is drawn as empty.
 */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type View = Readonly<Record<string, unknown>>;

const NAMES = new NameFilter();
const checked = new Map<string, boolean>();

/**
 * A text the game wrote (from its state or an effect) as a screen shows it: '' when it holds a word
 * the platform's name filter blocks, as a viewer's name with it would be. Viewers' own words never
 * reach a game made with the builder (the sandbox hands it command words only, and the checker
 * refuses a game that shows them); the server filters every text with its full list, this is the
 * renderer's own last line with the shipped one.
 */
export function shownText(text: string): string {
  let blocked = checked.get(text);
  if (blocked === undefined) {
    blocked = NAMES.isBlocked(text);
    if (checked.size >= 2_000) checked.clear();
    checked.set(text, blocked);
  }
  return blocked ? '' : text;
}

/** The value at `path`, walking own properties only, or `undefined`. */
export function resolve(root: unknown, path: string): unknown {
  if (!isPath(path)) return undefined;
  let at: unknown = root;
  for (const step of path.split('.')) {
    if (at === null || typeof at !== 'object') return undefined;
    if (Array.isArray(at)) {
      const i = Number(step);
      if (!Number.isInteger(i) || i < 0 || i >= at.length) return undefined;
      at = at[i];
    } else {
      if (!Object.hasOwn(at, step)) return undefined;
      at = (at as Record<string, unknown>)[step];
    }
  }
  return at;
}

/** A finite number at `path` (or the literal), else `null`. */
export function num(root: unknown, value: number | string | undefined): number | null {
  if (value === undefined) return null;
  const v = typeof value === 'number' ? value : resolve(root, value);
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function str(root: unknown, path: string | undefined): string | null {
  if (path === undefined) return null;
  const v = resolve(root, path);
  if (typeof v === 'string') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return null;
}

export const isTeam = (v: unknown): v is TeamId => v === 'red' || v === 'blue';

export function teamsOf(scene: Pick<SceneSpec, 'teams'>) {
  return scene.teams ?? DEFAULT_TEAMS;
}

/** The language a stage's words and numbers are in. */
export type SceneLang = 'en' | 'ro';

/** 1,000 in English; 1.000 in Romanian. */
const thousands = (n: number, lang: SceneLang = 'en') => {
  const text = Math.round(n).toLocaleString('en-US');
  return lang === 'ro' ? text.replaceAll(',', '.') : text;
};

/** `mm:ss` from milliseconds, never negative. */
export function clock(ms: number): string {
  const t = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

/** A value as text in a placeholder. Numbers are rounded for a stream: nobody reads 12.37. */
export function formatValue(
  value: unknown,
  format: Format | null,
  teams: NonNullable<SceneSpec['teams']> = DEFAULT_TEAMS,
  lang: SceneLang = 'en',
): string {
  const ro = lang === 'ro';
  if (format === 'team')
    return isTeam(value) ? teams[value].label : value === 'draw' ? (ro ? 'Egalitate' : 'Draw') : '';
  if (typeof value === 'number' && Number.isFinite(value)) {
    switch (format) {
      case 'abs':
        return thousands(Math.abs(value), lang);
      case 'signed':
        return value > 0 ? `+${thousands(value, lang)}` : thousands(value, lang);
      case 'pct':
        return `${Math.round(value * 100)}%`;
      case 'clock':
        return clock(value);
      case 'num':
        return Math.abs(value) < 10 && !Number.isInteger(value)
          ? ro
            ? value.toFixed(1).replace('.', ',')
            : value.toFixed(1)
          : thousands(value, lang);
      default:
        return thousands(value, lang);
    }
  }
  if (typeof value === 'string') return shownText(value.slice(0, 60));
  if (typeof value === 'boolean') return value ? (ro ? 'da' : 'yes') : ro ? 'nu' : 'no';
  return '';
}

const PLACEHOLDER = /\{([^{}|]+)(?:\|([a-z]+))?\}/g;

/** A payload word in Romanian when the scene's word map has it (only `payload.…` values). */
function inRomanian(
  value: unknown,
  path: string,
  lang: SceneLang,
  words: Readonly<Record<string, string>> | undefined,
): unknown {
  if (lang !== 'ro' || !words || typeof value !== 'string' || !path.startsWith('payload.'))
    return value;
  return Object.hasOwn(words, value) ? words[value] : value;
}

/**
 * Fill a template's placeholders from `context`. A team id under `team` or `winner` is written as
 * the team's name even without `|team`, so `{team} wins` reads "Red wins". In Romanian, a
 * `{payload.…}` value that is a key of `wordsRo` (the scene's word map) is written as its Romanian.
 */
export function fill(
  template: string,
  context: unknown,
  teams: NonNullable<SceneSpec['teams']> = DEFAULT_TEAMS,
  lang: SceneLang = 'en',
  wordsRo?: Readonly<Record<string, string>>,
): string {
  return template
    .replace(PLACEHOLDER, (_all, path: string, format?: string) => {
      const value = inRomanian(resolve(context, path), path, lang, wordsRo);
      const f = (format as Format | undefined) ?? (isTeam(value) ? 'team' : null);
      return formatValue(value, f, teams, lang);
    })
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** One row of a list widget, read from the state. */
export interface ItemView {
  key: string;
  label: string;
  value: number | null;
  team: TeamId | null;
}

/** The items of a fixed list, or of `each` over a list in the state (at most `limit`, 8). */
export function itemsOf(
  source: readonly Item[] | Each,
  root: unknown,
  teams: NonNullable<SceneSpec['teams']> = DEFAULT_TEAMS,
): ItemView[] {
  if (Array.isArray(source)) {
    return source.map((item, i) => ({
      key: String(i),
      label: fill(item.label, root, teams),
      value: num(root, item.value),
      team: item.team ?? null,
    }));
  }
  const each = source as Each;
  const list = resolve(root, each.each);
  const entries: [string, unknown][] = Array.isArray(list)
    ? list.map((v, i) => [String(i), v])
    : list !== null && typeof list === 'object'
      ? Object.entries(list)
      : [];
  const field = (key: string, item: unknown, f: string | undefined) =>
    f === undefined ? undefined : f === '$key' ? key : resolve(item, f);
  return entries.slice(0, each.limit ?? 8).map(([key, item]) => {
    const value = field(key, item, each.value);
    const name = field(key, item, each.label);
    const team = field(key, item, each.team);
    const own = field(key, item, each.key);
    return {
      key: typeof own === 'string' || typeof own === 'number' ? String(own) : key,
      label:
        typeof name === 'string'
          ? shownText(name.slice(0, 40))
          : typeof name === 'number'
            ? formatValue(name, null)
            : key,
      value: typeof value === 'number' && Number.isFinite(value) ? value : null,
      team: isTeam(team) ? team : null,
    };
  });
}

/** `value / max`, kept within 0..1; 0 when either is missing. */
export function share(value: number | null, max: number | null): number {
  if (value === null || max === null || max <= 0) return 0;
  return Math.min(1, Math.max(0, value / max));
}
