import type {
  GiftGuideRow,
  LeaderboardEntry,
  OverlayLook,
  SessionStatus,
} from '@platform/event-contracts';
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import { clock, fill, formatValue, num, type SceneLang, share, type View } from '../bind.ts';
import { DESIGN, type Surface, zonesFor } from '../frame.ts';
import { type GuideRow, guideOn, guideRows } from '../gifts.ts';
import { type FeedLine, feedLine, renameLines, type SceneEventSource } from '../moments.ts';
import {
  AlertQueue,
  alertOf,
  CELEBRATION_MS,
  celebrationOf,
  type OverlayAlert,
  type OverlayCelebration,
  overlayPlacement,
  pieceShown,
} from '../overlay-moments.ts';
import type { OverlaySceneSpec, OverlayWidget } from '../overlay-spec.ts';
import { SceneLangContext, useSceneLang } from './lang.ts';

/** Sounds a page may play for an overlay (the kit plays none itself). */
export type OverlayCue = 'alert' | 'alert.big' | 'celebrate';

const KEEP_LINES = 20;

export interface OverlayMoments {
  /** The alert on screen now, with how far through it is. */
  alert: { item: OverlayAlert; progress: number } | null;
  celebration: OverlayCelebration | null;
  lines: FeedLine[];
}

/**
 * An overlay's effects turned into alert cards (one at a time), celebrations and feed lines
 * (ADR-035). Calm mode keeps the alerts (they are the overlay) without sound, and the page draws
 * them without bursts.
 */
export function useOverlayMoments(options: {
  source: SceneEventSource;
  scene: OverlaySceneSpec;
  calm: boolean;
  now: number;
  onCue?: (cue: OverlayCue) => void;
}): OverlayMoments {
  const { source, scene, calm, now, onCue } = options;
  const queue = useRef(new AlertQueue<OverlayAlert>());
  const [, bump] = useState(0);
  const [lines, setLines] = useState<FeedLine[]>([]);
  const [party, setParty] = useState<{ c: OverlayCelebration; until: number } | null>(null);
  const cue = useRef(onCue);
  cue.current = onCue;
  const calmNow = useRef(calm);
  calmNow.current = calm;
  const names = useRef(new Map<string, string>());
  const nowRef = useRef(now);
  nowRef.current = now;

  useEffect(
    () =>
      source.on((e) => {
        if (e.type === 'effects') {
          const fresh: FeedLine[] = [];
          for (const effect of e.effects) {
            if (effect.actor) names.current.set(effect.actor.actorId, effect.actor.displayName);
            const alert = alertOf(scene, effect);
            if (alert && queue.current.push(alert) && !calmNow.current)
              cue.current?.(alert.size === 'big' ? 'alert.big' : 'alert');
            const c = celebrationOf(scene, effect);
            if (c) {
              setParty({ c, until: nowRef.current + CELEBRATION_MS });
              if (!calmNow.current) cue.current?.('celebrate');
            }
            const line = feedLine(scene, effect);
            if (line) fresh.push(line);
          }
          if (fresh.length > 0) setLines((l) => [...fresh.reverse(), ...l].slice(0, KEEP_LINES));
          bump((n) => n + 1);
          return;
        }
        if (e.type === 'profiles') {
          const before = new Map(names.current);
          for (const a of e.actors) names.current.set(a.actorId, a.displayName);
          setLines((l) => renameLines(l, before, e.actors));
        }
      }),
    [source, scene],
  );

  const current = queue.current.current(now);
  return {
    alert: current ? { item: current.item, progress: current.progress } : null,
    celebration: party && now < party.until ? party.c : null,
    lines,
  };
}

export interface OverlaySceneStageProps {
  scene: OverlaySceneSpec;
  look: OverlayLook;
  state: View | null;
  status: SessionStatus | null;
  engineNow: number | null;
  calm: boolean;
  surface: Surface;
  /** Design height of the frame (1920, or taller on a tall phone). */
  height?: number;
  /** The top gifters of this LIVE (the platform's board for every overlay). */
  board?: readonly LeaderboardEntry[] | null;
  /**
   * What gifts do in this match, from the creator's gift rules (`session.settings.giftGuide`):
   * shown when the scene has a `giftGuide`, instead of the scene's own rows.
   */
  giftGuide?: readonly GiftGuideRow[] | null;
  alert: { item: OverlayAlert; progress: number } | null;
  celebration: OverlayCelebration | null;
  lines: readonly FeedLine[];
  notice?: { text: string; bad?: boolean } | null;
  guides?: boolean;
  version?: number;
  /** Draw no pieces (the arcade draws them): only alerts' and notices' DOM parts. */
  piecesHidden?: boolean;
  /** A first-party overlay may supply its own visual inside the same safe band as the scene pieces. */
  stageContent?: ReactNode;
  /** The language of the pieces' own words and numbers (the stream's): English by default. */
  language?: SceneLang;
  children?: ReactNode;
}

/**
 * An overlay drawn by the scene kit (ADR-035): its pieces in a band inside TikTok's safe zones, at
 * the creator's place, size and colour, on a transparent frame over the camera; an alert card at a
 * time, celebrations, a few lines. The look an overlay made with the builder always has, and the
 * fallback of a first-party overlay's arcade module.
 */
export function OverlaySceneStage(props: OverlaySceneStageProps) {
  const { scene, look, state, calm, surface } = props;
  const ro = props.language === 'ro';
  const height = props.height ?? DESIGN.height;
  const zones = zonesFor(surface);
  const place = overlayPlacement(look, height, zones);
  const pieces = scene.stage.filter((w) => pieceShown(w, state));
  const gifts =
    scene.giftGuide && guideOn(scene, state, props.giftGuide)
      ? guideRows(scene, props.giftGuide)
      : null;
  const style = {
    '--sk-h': `${height}px`,
    '--sk-top': `${zones.top}px`,
    '--sk-bottom': `${zones.bottom}px`,
    '--sk-x': `${zones.x}px`,
    '--ov-top': `${place.top}px`,
    '--ov-bottom': `${height - place.bottom}px`,
    '--ov-scale': String(place.scale),
  } as CSSProperties;

  return (
    <SceneLangContext.Provider value={props.language ?? 'en'}>
      <div
        className={`sk-stage ov-stage sk-tone-${look.theme}`}
        data-surface={surface}
        data-calm={calm ? '' : undefined}
        data-status={props.status ?? 'none'}
        data-version={props.version}
        data-align={look.overlayAlign}
        data-position={look.position}
        data-size={look.size}
        data-theme={look.theme}
        style={style}
      >
        <div className="ov-artwork">
          <div className="ov-band" data-anchor={place.anchor}>
            <div className="ov-stack">
              {!props.piecesHidden &&
                (props.stageContent ??
                  pieces.map((w, i) => (
                    <OverlayPiece
                      // biome-ignore lint/suspicious/noArrayIndexKey: an overlay's stage is fixed
                      key={i}
                      widget={w}
                      state={state}
                      engineNow={props.engineNow}
                      board={props.board ?? null}
                    />
                  )))}
              {!props.piecesHidden && gifts && gifts.length > 0 && (
                <GuideCard
                  title={scene.giftGuide?.title ?? (ro ? 'Ce fac cadourile' : 'What gifts do')}
                  rows={gifts}
                />
              )}
              {props.alert && (
                <AlertCard
                  key={props.alert.item.id}
                  alert={props.alert.item}
                  progress={props.alert.progress}
                  calm={calm}
                />
              )}
              {props.lines.length > 0 && (
                <ul className="ov-lines" aria-live="polite">
                  {props.lines.map((l) => (
                    <li key={l.id}>{l.text}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          {props.celebration && (
            <Celebration key={props.celebration.id} c={props.celebration} calm={calm} />
          )}
        </div>
        {props.guides && (
          <div className="sk-guides" aria-hidden="true">
            <i className="top">TikTok top UI (approx.)</i>
            <i className="bottom">TikTok comments and gifts (approx.)</i>
          </div>
        )}
        {props.notice && (
          <div className={`sk-notice${props.notice.bad ? ' bad' : ''}`} role="status">
            {props.notice.text}
          </div>
        )}
        {props.children}
      </div>
    </SceneLangContext.Provider>
  );
}

function OverlayPiece({
  widget,
  state,
  engineNow,
  board,
}: {
  widget: OverlayWidget;
  state: View | null;
  engineNow: number | null;
  board: readonly LeaderboardEntry[] | null;
}) {
  const lang = useSceneLang();
  switch (widget.type) {
    case 'goal':
      return <Goal widget={widget} state={state} />;
    case 'counter':
      return (
        <section className="ov-card ov-counter" data-count={widget.items.length}>
          {widget.label && (
            <h3 className="ov-label">{fill(widget.label, state, undefined, lang)}</h3>
          )}
          <div className="ov-counts">
            {widget.items.map((item) => (
              <div
                key={item.label}
                className={`ov-count${item.tone ? ` sk-tone-${item.tone}` : ''}`}
              >
                <b>
                  {formatValue(num(state, item.value) ?? 0, item.format ?? null, undefined, lang)}
                </b>
                <span>{item.label}</span>
              </div>
            ))}
          </div>
        </section>
      );
    case 'meter': {
      const value = num(state, widget.value);
      const max = num(state, widget.max);
      return (
        <section className={`ov-card ov-meter${widget.tone ? ` sk-tone-${widget.tone}` : ''}`}>
          <h3 className="ov-label">{fill(widget.label, state, undefined, lang)}</h3>
          <Bar fill={share(value, max)} />
          {widget.show !== 'none' && (
            <p className="ov-numbers">
              {widget.show === 'percent'
                ? `${Math.round(share(value, max) * 100)}%`
                : `${formatValue(value ?? 0, null, undefined, lang)} / ${formatValue(max ?? 0, null, undefined, lang)}`}
            </p>
          )}
        </section>
      );
    }
    case 'timer': {
      const endsAt = num(state, widget.endsAt);
      const left = endsAt === null || engineNow === null ? null : Math.max(0, endsAt - engineNow);
      return (
        <section className="ov-card ov-timer" data-running={left !== null ? '' : undefined}>
          <h3 className="ov-label">{fill(widget.label, state, undefined, lang)}</h3>
          <b className="ov-clock">{left === null ? '--:--' : clock(left)}</b>
          {widget.note && <p className="ov-note">{fill(widget.note, state, undefined, lang)}</p>}
        </section>
      );
    }
    case 'gifters': {
      const rows = (board ?? []).slice(0, widget.limit ?? 3);
      return (
        <section
          className="ov-card ov-gifters"
          aria-label={lang === 'ro' ? 'Cei mai generoși' : 'Top gifters'}
        >
          <h3 className="ov-label">
            {widget.title ?? (lang === 'ro' ? 'Cei mai generoși' : 'Top gifters')}
          </h3>
          {rows.length === 0 ? (
            <p className="ov-note">
              {lang === 'ro' ? 'Primul cadou ia primul loc.' : 'The first gift takes the top spot.'}
            </p>
          ) : (
            <ol>
              {rows.map((e) => (
                <li key={e.actor.actorId}>
                  <span className="ov-rank">{e.rank}</span>
                  <Initial name={e.actor.displayName} />
                  <span className="ov-name">{e.actor.displayName}</span>
                  <b>{formatValue(e.damage, null, undefined, lang)}</b>
                </li>
              ))}
            </ol>
          )}
        </section>
      );
    }
  }
}

function Goal({
  widget,
  state,
}: {
  widget: Extract<OverlayWidget, { type: 'goal' }>;
  state: View | null;
}) {
  const lang = useSceneLang();
  const value = num(state, widget.value) ?? 0;
  const max = num(state, widget.max) ?? 0;
  const done = max > 0 && value >= max;
  const unit = widget.unit ? fill(widget.unit, state, undefined, lang) : '';
  return (
    <section className="ov-card ov-goal" data-done={done ? '' : undefined}>
      <div className="ov-goal-head">
        <h3 className="ov-label">{fill(widget.title, state, undefined, lang)}</h3>
        <p className="ov-numbers">
          <b>{formatValue(value, null, undefined, lang)}</b> /{' '}
          {formatValue(max, null, undefined, lang)}
          {unit && <span> {unit}</span>}
        </p>
      </div>
      <Bar fill={share(value, max)} />
      {widget.reward && <p className="ov-reward">{fill(widget.reward, state, undefined, lang)}</p>}
      {widget.note && <p className="ov-note">{fill(widget.note, state, undefined, lang)}</p>}
    </section>
  );
}

/** What gifts do (the creator's gift rules): information only, it never asks for gifts. */
function GuideCard({ title, rows }: { title: string; rows: readonly GuideRow[] }) {
  const ro = useSceneLang() === 'ro';
  return (
    <section
      className="ov-card ov-guide"
      aria-label={ro ? 'Ce fac cadourile pe acest stream' : 'What gifts do on this stream'}
    >
      <h3 className="ov-label">{title}</h3>
      <ol>
        {rows.slice(0, 4).map((row) => (
          <li key={`${row.coins}-${row.label}-${row.does}`}>
            <span className="ov-guide-gift">
              {row.coins !== null && (
                <span className="ov-guide-coins">
                  {ro ? row.coins.replaceAll(',', '.') : row.coins}
                </span>
              )}{' '}
              {row.label}
            </span>
            <b>{row.does}</b>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Bar({ fill: f }: { fill: number }) {
  return (
    <div className="ov-bar" role="presentation">
      <i style={{ width: `${Math.round(f * 1000) / 10}%` }} />
    </div>
  );
}

function Initial({ name }: { name: string }) {
  const letter = [...name.trim()][0]?.toUpperCase() ?? '?';
  return <span className="ov-initial">{letter}</span>;
}

function AlertCard({
  alert,
  progress,
  calm,
}: {
  alert: OverlayAlert;
  progress: number;
  calm: boolean;
}) {
  return (
    <section
      className="ov-card ov-alert"
      data-size={alert.size}
      data-calm={calm ? '' : undefined}
      role="status"
    >
      {alert.actor && <Initial name={alert.actor.displayName} />}
      <div className="ov-alert-text">
        <strong>{alert.title}</strong>
        {alert.sub && <span>{alert.sub}</span>}
      </div>
      {alert.combo > 1 && <b className="ov-combo">×{alert.combo}</b>}
      <i className="ov-alert-time" style={{ transform: `scaleX(${1 - progress})` }} />
    </section>
  );
}

const CONFETTI = 14;

function Celebration({ c, calm }: { c: OverlayCelebration; calm: boolean }) {
  return (
    <div className="ov-celebrate" data-calm={calm ? '' : undefined} role="status">
      {!calm && (
        <div className="ov-confetti" aria-hidden="true">
          {Array.from({ length: CONFETTI }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: decoration
            <i key={i} style={{ '--i': i } as CSSProperties} />
          ))}
        </div>
      )}
      <section className="ov-celebrate-card">
        <strong>{c.title}</strong>
        {c.sub && <span>{c.sub}</span>}
      </section>
    </div>
  );
}
