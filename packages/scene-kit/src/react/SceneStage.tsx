import type {
  CommandWord,
  GiftGuideRow,
  HostCamera,
  LeaderboardEntry,
  SessionStatus,
} from '@platform/event-contracts';
import { type CSSProperties, type ReactNode, type RefObject, useLayoutEffect, useRef } from 'react';
import { num, teamsOf, type View } from '../bind.ts';
import { DESIGN, type FitMode, type Frame, type Surface, zonesFor } from '../frame.ts';
import { guideOn, guideRows } from '../gifts.ts';
import { coachCard, type FeedLine, type Moment, roundOf, teamNeedingPlayers } from '../moments.ts';
import { bottomTurn } from '../panels.ts';
import type { SceneSpec } from '../spec.ts';
import { useFrame } from './hooks.ts';
import { SceneLangContext } from './lang.ts';
import {
  Chips,
  Coach,
  Feed,
  GiftGuide,
  Header,
  Leaderboard,
  MomentBanner,
  NeedsPlayers,
} from './parts.tsx';
import { SceneWidget } from './widgets.tsx';

/** The leaderboard and the gift guide take turns in the same slot, this long each. */
export { TURN_MS } from '../panels.ts';

export interface SceneStageProps {
  broadcastLanguage?: 'ro' | 'en' | undefined;
  camera?: HostCamera;
  scene: SceneSpec;
  state: View | null;
  status: SessionStatus | null;
  engineNow: number | null;
  calm: boolean;
  /** The game's name, small at the top. */
  gameName: string;
  surface: Surface;
  /** Design height of the frame (1920, or taller when filling a tall phone). */
  height?: number;
  /** Feed lines to show now (already trimmed to the newest few). */
  lines: readonly FeedLine[];
  moment: Moment | null;
  hits?: number;
  /** The match's leaderboard (this round), when the game keeps one. */
  board?: LeaderboardEntry[] | null;
  /**
   * What gifts do in this match, from the creator's gift rules (`session.settings.giftGuide`,
   * ADR-034). Null or absent: the scene's own gift guide.
   */
  giftGuide?: readonly GiftGuideRow[] | null;
  /**
   * The chat commands whose word is not the game's own (`session.settings.commands`), for a stage
   * that writes commands itself. The scene's own words already carry them (`sceneWithCommands`).
   */
  commands?: readonly CommandWord[] | null;
  /** Wall-clock time, for the turns of the bottom slot. */
  now?: number;
  /** The player page's buttons, in its bottom zone. */
  controls?: ReactNode;
  /** Height of `controls` in design pixels (kept clear by the stage). */
  controlsHeight?: number;
  /** A line over everything: connecting, reconnecting, a link that stopped working. */
  notice?: { text: string; bad?: boolean } | null;
  /** Show TikTok's approximate UI zones (positioning). */
  guides?: boolean;
  /** The state version shown (`data-version`, for tests and the dashboard). */
  version?: number;
  /** How long the how-to-play card stays when a round opens (default 12 s; shorter in a replay). */
  howToPlayMs?: number;
  /** Optional game-owned playfield inside the shared safe area. */
  playfield?: ReactNode;
  /** Anything else on top (a replay's label). */
  children?: ReactNode;
}

/**
 * A scene in its 1080-wide design frame: the header, the feed, the scene's widgets, the teaching
 * cards, moments, and the gift guide or leaderboard with the commands. The same component draws
 * the stream overlay, Mobile LIVE, the player page and replays; `surface` decides what is kept
 * clear (TikTok's UI on stream, the buttons on the player page).
 */
export function SceneStage(props: SceneStageProps) {
  const { scene, state, status, engineNow, calm, surface } = props;
  const teams = teamsOf(scene);
  const round = roundOf(scene, state);
  const zones = zonesFor(surface, props.controlsHeight ?? 0, props.camera, props.height);
  const counts = scene.header?.players
    ? {
        red: num(state, scene.header.players.red),
        blue: num(state, scene.header.players.blue),
      }
    : { red: null, blue: null };
  const card = coachCard(status, round, engineNow, props.howToPlayMs);
  const need = card ? null : teamNeedingPlayers(status, round, counts);
  const stream = surface === 'overlay' || surface === 'mobile';
  const giftsOn = guideOn(scene, state, props.giftGuide);
  const gifts = giftsOn ? guideRows(scene, props.giftGuide) : null;
  const board = scene.leaderboard && props.board && props.board.length > 0 ? props.board : null;
  // Only before the start and between rounds: during play they would cover the game.
  const turn = bottomTurn({
    status,
    round,
    engineNow,
    now: props.now ?? 0,
    gifts: giftsOn,
    board: !!board,
  });

  const main = useRef<HTMLElement>(null);
  const widgets = useRef<HTMLDivElement>(null);
  useShrinkToFit(main, widgets);

  const style = {
    '--sk-h': `${props.height ?? DESIGN.height}px`,
    '--sk-top': `${zones.top}px`,
    '--sk-bottom': `${zones.bottom}px`,
    '--sk-x': `${zones.x}px`,
  } as CSSProperties;

  return (
    <SceneLangContext.Provider value={props.broadcastLanguage === 'ro' ? 'ro' : 'en'}>
      <div
        className="sk-stage"
        data-surface={surface}
        data-calm={calm ? '' : undefined}
        data-status={status ?? 'none'}
        data-version={props.version}
        style={style}
      >
        <Header
          ro={props.broadcastLanguage === 'ro'}
          scene={scene}
          teams={teams}
          state={state}
          status={status}
          round={round}
          engineNow={engineNow}
          gameName={props.gameName}
        />
        <div className="sk-middle">
          <div className="sk-feed-slot">
            {need && (
              <NeedsPlayers ro={props.broadcastLanguage === 'ro'} team={need} teams={teams} />
            )}
            {props.lines.length > 0 && !card && (
              <Feed
                ro={props.broadcastLanguage === 'ro'}
                lines={need ? props.lines.slice(0, 2) : props.lines}
                teams={teams}
              />
            )}
          </div>
          <main className="sk-main" ref={main}>
            {props.playfield ?? (
              <div className="sk-widgets" data-count={scene.stage.length} ref={widgets}>
                {scene.stage.map((w, i) => (
                  <SceneWidget
                    // biome-ignore lint/suspicious/noArrayIndexKey: a scene's stage is fixed
                    key={i}
                    widget={w}
                    state={state}
                    teams={teams}
                    calm={calm}
                    hits={props.hits ?? 0}
                  />
                ))}
              </div>
            )}
          </main>
          <Coach
            ro={props.broadcastLanguage === 'ro'}
            card={card}
            scene={scene}
            teams={teams}
            counts={counts}
          />
          <MomentBanner
            key={props.moment?.id ?? 0}
            moment={props.moment}
            teams={teams}
            calm={calm}
            ro={props.broadcastLanguage === 'ro'}
          />
        </div>
        {surface !== 'play' && (
          <footer
            className="sk-bottom"
            data-rotating={stream && scene.leaderboard && gifts?.length ? '' : undefined}
          >
            {turn === 'gifts' && gifts && gifts.length > 0 && (
              <GiftGuide
                guide={scene.giftGuide}
                rows={gifts}
                state={state}
                teams={teams}
                ro={props.broadcastLanguage === 'ro'}
              />
            )}
            {turn === 'board' && board && (
              <Leaderboard
                title={
                  scene.leaderboard?.title ??
                  (props.broadcastLanguage === 'ro' ? 'Cei mai buni' : 'Top players')
                }
                entries={board}
                ro={props.broadcastLanguage === 'ro'}
              />
            )}
            {stream && <Chips ro={props.broadcastLanguage === 'ro'} scene={scene} teams={teams} />}
          </footer>
        )}
        {props.controls && (
          <div className="sk-controls" style={{ height: zones.bottom }}>
            {props.controls}
          </div>
        )}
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

/** The smallest a stage's widgets are shrunk to; below that a scene has too much on it. */
const MIN_FIT = 0.6;

/**
 * Shrink the widgets (a CSS scale, so text keeps its proportions) when they are taller than the
 * room between the feed and the bottom parts, which depends on the surface and the screen.
 */
function useShrinkToFit(
  room: RefObject<HTMLElement | null>,
  content: RefObject<HTMLElement | null>,
) {
  useLayoutEffect(() => {
    const outer = room.current;
    const inner = content.current;
    if (!outer || !inner || typeof ResizeObserver === 'undefined') return;
    const fit = () => {
      const need = inner.offsetHeight;
      const have = outer.clientHeight;
      const k = need > 0 && have > 0 ? Math.max(MIN_FIT, Math.min(1, have / need)) : 1;
      inner.style.setProperty('--sk-fit', k.toFixed(3));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(outer);
    ro.observe(inner);
    return () => ro.disconnect();
  }, [room, content]);
}

/**
 * The design frame, scaled to the window (or to `target`, an element such as a catalog card):
 * `fit` as on the overlay page (`top`), a phone (`fill`) or a centred preview (`center`).
 */
export function SceneFrame({
  fit,
  target,
  transparent = false,
  children,
}: {
  fit: FitMode;
  target?: RefObject<HTMLElement | null>;
  transparent?: boolean;
  children: (frame: Frame) => ReactNode;
}) {
  const frame = useFrame(fit, target);
  return (
    <div className="sk-root" data-transparent={transparent ? '' : undefined} data-fit={fit}>
      <div
        className="sk-frame"
        style={{
          width: DESIGN.width,
          height: frame.height,
          transform: `translate(${frame.x}px, ${frame.y}px) scale(${frame.scale})`,
        }}
      >
        {children(frame)}
      </div>
    </div>
  );
}
