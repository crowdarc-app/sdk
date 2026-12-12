import { type RefObject, useEffect, useRef, useState } from 'react';
import { type FitMode, type Frame, frameFor } from '../frame.ts';
import {
  type FeedLine,
  feedLine,
  giftMoment,
  type Moment,
  type RoundView,
  refusalLine,
  renameLines,
  roundMoment,
  type SceneEventSource,
} from '../moments.ts';
import type { SceneSpec } from '../spec.ts';

/** Sounds a page may play for a scene (the kit plays none itself). */
export type SceneCue = 'round.start' | 'round.end' | 'gift' | 'hit';

const KEEP_LINES = 40;

export interface SceneMoments {
  lines: FeedLine[];
  moment: Moment | null;
  /** Bumped on each effect a boss listens to. */
  hits: number;
}

/**
 * Effects and round changes turned into feed lines, moments and sounds. Calm mode (plan §12.3):
 * no gift moments, and the page is told so it can keep sound low.
 */
export function useSceneMoments(options: {
  source: SceneEventSource;
  scene: SceneSpec;
  round: RoundView | null;
  calm: boolean;
  /** Explain refused chat commands (the stream, where viewers cannot see a reply). */
  refusals?: boolean;
  onCue?: (cue: SceneCue) => void;
}): SceneMoments {
  const { source, scene, round, calm, refusals = false, onCue } = options;
  const [lines, setLines] = useState<FeedLine[]>([]);
  const [moment, setMoment] = useState<Moment | null>(null);
  const [hits, setHits] = useState(0);
  const calmNow = useRef(calm);
  calmNow.current = calm;
  const cue = useRef(onCue);
  cue.current = scene.platformCues === false ? undefined : onCue;
  const names = useRef(new Map<string, string>());

  useEffect(() => {
    if (calm) setMoment((m) => (m?.kind === 'gift' ? null : m));
  }, [calm]);

  useEffect(() => {
    const hitTypes = new Set(
      scene.stage.flatMap((w) => (w.type === 'boss' ? (w.hitOn ?? []) : [])),
    );
    return source.on((e) => {
      if (e.type === 'effects') {
        const fresh: FeedLine[] = [];
        let big: Moment | null = null;
        let hit = 0;
        for (const effect of e.effects) {
          if (effect.actor) names.current.set(effect.actor.actorId, effect.actor.displayName);
          const line = feedLine(scene, effect);
          if (line) fresh.push(line);
          big = giftMoment(scene, effect, calmNow.current) ?? big;
          if (hitTypes.has(effect.type)) hit += 1;
        }
        if (fresh.length > 0) setLines((l) => [...fresh.reverse(), ...l].slice(0, KEEP_LINES));
        if (big) {
          setMoment(big);
          cue.current?.('gift');
        }
        if (hit > 0) {
          setHits((h) => h + hit);
          cue.current?.('hit');
        }
        return;
      }
      if (e.type === 'refused') {
        if (!refusals) return;
        names.current.set(e.refusal.actor.actorId, e.refusal.actor.displayName);
        setLines((l) => [refusalLine(e.refusal), ...l].slice(0, KEEP_LINES));
        return;
      }
      const before = new Map(names.current);
      for (const a of e.actors) names.current.set(a.actorId, a.displayName);
      setLines((l) => renameLines(l, before, e.actors));
    });
  }, [source, scene, refusals]);

  // Round changes: a moment when a round is won, a cue when one starts.
  const previous = useRef<RoundView | null>(null);
  const key = round ? `${round.index}:${round.phase}:${round.winner ?? ''}` : '';
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per round change (`key`)
  useEffect(() => {
    const before = previous.current;
    previous.current = round;
    const won = roundMoment(scene, before, round);
    if (won) {
      setMoment(won);
      cue.current?.('round.end');
    } else if (before && round?.phase === 'active' && before.phase !== 'active') {
      cue.current?.('round.start');
    }
  }, [key, scene]);

  return { lines, moment, hits };
}

/** Feed lines on the stream: the newest few, each for a while (an old line reads as stale). */
export const STREAM_FEED_LINES = 3;
export const STREAM_FEED_MS = 20_000;
/** A refusal or a gift stays on top this long even in a busy chat, so it can be read. */
export const STREAM_HINT_MS = 6_000;

export function useRecentLines(lines: readonly FeedLine[], now: number, keep = STREAM_FEED_LINES) {
  const seen = useRef(new Map<number, number>());
  const age = (l: FeedLine) => {
    let at = seen.current.get(l.id);
    if (at === undefined) {
      at = now;
      seen.current.set(l.id, at);
    }
    return now - at;
  };
  const fresh = lines.filter((l) => age(l) < STREAM_FEED_MS);
  const hint = fresh.find((l) => (l.hint || l.gift) && age(l) < STREAM_HINT_MS);
  const recent = hint ? [hint, ...fresh.filter((l) => l !== hint)] : fresh;
  if (seen.current.size > 64) {
    const ids = new Set(lines.map((l) => l.id));
    for (const id of seen.current.keys()) if (!ids.has(id)) seen.current.delete(id);
  }
  return recent.slice(0, keep);
}

/** Re-render every `ms` (clocks, countdowns, old feed lines leaving). */
export function useTicker(ms: number): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return tick;
}

/**
 * How the 1080-wide design frame fits the window (`target` omitted) or an element (a replay in a
 * catalog card), recomputed on resize.
 */
export function useFrame(mode: FitMode, target?: RefObject<HTMLElement | null>): Frame {
  const measure = (): Frame => {
    const el = target?.current;
    const w = el ? el.clientWidth : window.innerWidth;
    const h = el ? el.clientHeight : window.innerHeight;
    return frameFor(mode, w, h);
  };
  const [frame, setFrame] = useState<Frame>(() =>
    typeof window === 'undefined' ? frameFor(mode, 1080, 1920) : measure(),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: `measure` reads the same inputs
  useEffect(() => {
    const update = () =>
      setFrame((f) => {
        const next = measure();
        return f.scale === next.scale &&
          f.height === next.height &&
          f.x === next.x &&
          f.y === next.y
          ? f
          : next;
      });
    update();
    window.addEventListener('resize', update);
    const el = target?.current;
    const ro = el ? new ResizeObserver(update) : null;
    if (el) ro?.observe(el);
    return () => {
      window.removeEventListener('resize', update);
      ro?.disconnect();
    };
  }, [mode, target]);
  return frame;
}
