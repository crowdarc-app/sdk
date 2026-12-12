import type {
  ActorProfile,
  LeaderboardEntry,
  SessionStatus,
  TeamId,
} from '@platform/event-contracts';
import { useEffect, useState } from 'react';
import { clock, fill, formatValue, num, resolve, type View } from '../bind.ts';
import type { GuideRow } from '../gifts.ts';
import {
  type CoachCard,
  type FeedLine,
  type Moment,
  type RoundView,
  roundRemainingMs,
} from '../moments.ts';
import type { SceneSpec } from '../spec.ts';

/**
 * The parts every scene shares: the header (teams, scores, the clock), the feed, the gift guide,
 * the leaderboard, how to play (the cards and the command chips), and moments. Their words are
 * the platform's or the scene's; their look and size are the kit's.
 */

type Teams = NonNullable<SceneSpec['teams']>;
const TEAMS: TeamId[] = ['red', 'blue'];

const players = (n: number | null, ro = false) =>
  n === null
    ? ''
    : ro
      ? `${n === 1 ? '1 jucător' : `${n} ${n % 100 === 0 || n % 100 >= 20 ? 'de ' : ''}jucători`}`
      : `${n} ${n === 1 ? 'player' : 'players'}`;

/** What the clock says, in a streamer's words. */
export function clockLine(
  status: SessionStatus | null,
  round: RoundView | null,
  engineNow: number | null,
  ro = false,
): { big: string; small: string } {
  if (status === null) return { big: '··', small: ro ? 'Conectare' : 'Connecting' };
  if (status === 'lobby')
    return { big: ro ? 'Curând' : 'Soon', small: ro ? 'Începem' : 'Starting' };
  if (status === 'paused') return { big: 'II', small: ro ? 'Pauză' : 'Paused' };
  if (status === 'ended')
    return { big: ro ? 'Final' : 'End', small: ro ? 'Meci încheiat' : 'Match over' };
  if (status === 'interrupted') return { big: '··', small: ro ? 'Oprit' : 'Stopped' };
  if (!round) return { big: 'Live', small: ro ? 'În joc' : 'Playing' };
  if (round.phase === 'waiting')
    return {
      big: ro ? 'Start!' : 'Go!',
      small: ro ? `Runda ${round.index}` : `Round ${round.index}`,
    };
  if (round.phase === 'ended')
    return {
      big: ro ? 'Final' : 'Next',
      small: ro ? `Runda ${round.index} încheiată` : `Round ${round.index} done`,
    };
  const left = roundRemainingMs(round, engineNow);
  return {
    big: left === null ? 'Live' : clock(left),
    small: ro ? `Runda ${round.index}` : `Round ${round.index}`,
  };
}

export function Header({
  winnerAnnouncement,
  scene,
  teams,
  state,
  status,
  round,
  engineNow,
  gameName,
  waitingLabel,
  ro = false,
}: {
  scene: SceneSpec;
  teams: Teams;
  state: View | null;
  status: SessionStatus | null;
  round: RoundView | null;
  engineNow: number | null;
  gameName: string;
  waitingLabel?: string;
  winnerAnnouncement?: string | undefined;
  ro?: boolean;
}) {
  const time = clockLine(status, round, engineNow, ro);
  if (waitingLabel && status === 'running' && round?.phase === 'waiting') time.big = waitingLabel;
  const score = scene.header?.score;
  const counts = scene.header?.players;
  const shown = Object.fromEntries(
    TEAMS.map((team) => [
      team,
      score
        ? formatValue(resolve(state, score[team]), score.format ?? null, teams, ro ? 'ro' : 'en') ||
          '0'
        : '',
    ]),
  ) as Record<(typeof TEAMS)[number], string>;
  // A score and its unit side by side fit up to three characters ("999 crew points"); longer, the
  // unit goes under the number on both cards (they stay alike), and very long numbers get smaller.
  const longest = Math.max(...TEAMS.map((team) => shown[team].length));
  const fit = !score
    ? undefined
    : longest >= 9
      ? 'tiny'
      : longest >= 7
        ? 'small'
        : longest >= 4
          ? 'stacked'
          : undefined;
  // A game without two crews (`solo`): the name and the clock, no team cards.
  const solo = !!scene.solo;
  return (
    <header className="sk-header" data-solo={solo ? '' : undefined}>
      {winnerAnnouncement ? (
        <p className="sk-winner-announcement" role="status">
          {winnerAnnouncement}
        </p>
      ) : (
        <p className="sk-game-name">{gameName}</p>
      )}
      <div className="sk-header-row" data-score-fit={fit}>
        {(solo ? [] : TEAMS).map((team, i) => (
          <div
            key={team}
            className={`sk-team sk-tone-${teams[team].tone}`}
            data-team={team}
            style={{ order: i * 2 }}
          >
            <span className="sk-team-name">{teams[team].label}</span>
            {score && (
              <span className="sk-team-score">
                <b className="sk-score-value">{shown[team]}</b>
                <small>{score.label}</small>
              </span>
            )}
            {counts && (
              <span className="sk-team-players">{players(num(state, counts[team]), ro)}</span>
            )}
          </div>
        ))}
        <div
          className="sk-clock"
          style={{ order: 1 }}
          data-status={status ?? 'none'}
          data-fit={clockFit(time.big)}
        >
          <b>{time.big}</b>
          <span>{time.small}</span>
        </div>
      </div>
    </header>
  );
}

/** How the clock's big line fits its card: a time as it is, a word smaller, a long word smaller still. */
function clockFit(big: string): 'word' | 'long' | undefined {
  const n = Array.from(big).length;
  return n >= 8 ? 'long' : n >= 6 ? 'word' : undefined;
}

/** A feed line longer than this many characters wraps (two lines at most, a little smaller). */
const LONG_LINE = 36;
/**
 * The room for lines in the feed slot (design px): three short lines (50 each, gaps 8) or two long
 * ones (82 each), as many as the stream always showed.
 */
const FEED_ROOM = 172;

export function Feed({
  lines,
  teams,
  ro = false,
}: {
  lines: readonly FeedLine[];
  teams: Teams;
  ro?: boolean;
}) {
  // As many of the newest lines as fit the slot: a long line takes the room of almost two.
  const shown: { line: FeedLine; text: string; long: boolean }[] = [];
  let used = 0;
  for (const line of lines) {
    const text = ro ? (line.textRo ?? line.text) : line.text;
    const long = Array.from(text).length > LONG_LINE;
    const height = (long ? 82 : 50) + (shown.length > 0 ? 8 : 0);
    if (shown.length > 0 && used + height > FEED_ROOM) break;
    used += height;
    shown.push({ line, text, long });
  }
  return (
    <ul className="sk-feed" aria-label={ro ? 'Ultimele acțiuni' : 'What just happened'}>
      {shown.map(({ line: l, text, long }) => (
        <li
          key={l.id}
          className={`${l.team ? `sk-dot-${teams[l.team].tone}` : ''}${l.hint ? ' hint' : ''}${l.gift ? ' gift' : ''}${long ? ' long' : ''}`}
        >
          {text}
        </li>
      ))}
    </ul>
  );
}

/**
 * The gift guide panel: the rows from `guideRows` (the match's gift rules, or the scene's own),
 * each a coin chip, what it is for and what it does. Information only: it never asks for gifts.
 */
export function GiftGuide({
  guide,
  rows,
  state,
  teams,
  ro = false,
}: {
  guide: SceneSpec['giftGuide'];
  rows: readonly GuideRow[];
  state: View | null;
  teams: Teams;
  /** Romanian: the coin ranges' word and digits (`1.000+ monede`); the rows' own words come translated. */
  ro?: boolean;
}) {
  return (
    <section className="sk-panel sk-gifts" aria-label={ro ? 'Ce fac cadourile' : 'What gifts do'}>
      <h3>
        {guide?.title ?? (ro ? 'Cadourile îți ajută echipa' : 'Gifts help your team')}
        {guide?.note && <small>{fill(guide.note, state, teams)}</small>}
      </h3>
      <ol>
        {rows.map((row) => (
          <li key={`${row.coins}-${row.label}-${row.does}`} data-size={row.size}>
            <span className="sk-gift-name">
              {row.coins !== null && (
                <span className="sk-coins">
                  {ro ? row.coins.replace(/(\d),(\d{3})/g, '$1.$2') : row.coins}
                </span>
              )}
              <span className="sk-gift-label">
                {ro && row.label === 'coins' ? 'monede' : row.label}
              </span>
            </span>
            <b>{row.does}</b>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Initial({ actor }: { actor: ActorProfile }) {
  const letter = [...actor.displayName.trim()][0]?.toUpperCase() ?? '?';
  return <span className="sk-initial">{letter}</span>;
}

export function Leaderboard({
  title,
  entries,
  ro = false,
}: {
  title: string;
  entries: LeaderboardEntry[];
  ro?: boolean;
}) {
  return (
    <section className="sk-panel sk-board" aria-label={ro ? 'Clasament' : 'Leaderboard'}>
      <h3>{title}</h3>
      <ol>
        {entries.slice(0, 3).map((e) => (
          <li key={e.actor.actorId}>
            <span className="sk-rank">{e.rank}</span>
            <Initial actor={e.actor} />
            <span className="sk-board-name">{e.actor.displayName}</span>
            <b>{formatValue(e.damage, null, undefined, ro ? 'ro' : 'en')}</b>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The card that teaches: pick a team in the lobby and learn the controls while waiting. */
export function Coach({
  card,
  scene,
  teams,
  counts,
  ro = false,
}: {
  ro?: boolean;
  card: CoachCard;
  scene: SceneSpec;
  teams: Teams;
  counts: Record<TeamId, number | null>;
}) {
  if (!card) return null;
  if (card.kind === 'lobby' && scene.solo) {
    // No team to pick: how to join, and the first thing to do.
    const first = scene.howToPlay.steps[0];
    return (
      <div className="sk-coach" data-kind="lobby" data-solo="" role="status">
        <span className="sk-kicker">{ro ? 'Începem în curând' : 'Starting soon'}</span>
        <span className="sk-coach-title">
          {ro ? (
            'Pregătește-te'
          ) : (
            <>
              Get <em>ready</em>
            </>
          )}
        </span>
        {first && (
          <span className="sk-coach-note">
            <b>{ro ? (first.sayRo ?? first.say) : first.say}</b>{' '}
            {ro ? (first.doesRo ?? first.does) : first.does}
          </span>
        )}
      </div>
    );
  }
  if (card.kind === 'lobby') {
    const first = scene.howToPlay.steps[0];
    return (
      <div className="sk-coach" data-kind="lobby" role="status">
        <span className="sk-kicker">{ro ? 'Începem în curând' : 'Starting soon'}</span>
        <span className="sk-coach-title">
          {ro ? (
            <>
              Alege <em>echipa</em>
            </>
          ) : (
            <>
              Pick your <em>team</em>
            </>
          )}
        </span>
        <div className="sk-coach-teams">
          {TEAMS.map((t) => (
            <span key={t} className={`sk-coach-team sk-tone-${teams[t].tone}`}>
              <b>{teams[t].label}</b>
              <small>{players(counts[t] ?? 0, ro)}</small>
            </span>
          ))}
        </div>
        {first && (
          <span className="sk-coach-note">
            <b>{ro ? (first.sayRo ?? first.say) : first.say}</b>{' '}
            {ro ? (first.doesRo ?? first.does) : first.does}
          </span>
        )}
      </div>
    );
  }
  return (
    <div className="sk-coach" data-kind="how" role="status">
      <span className="sk-kicker">
        {ro ? `Runda ${card.round} · Cum se joacă` : `Round ${card.round} · How to play`}
      </span>
      <ol className="sk-steps">
        {scene.howToPlay.steps.map((s) => (
          <li key={s.say}>
            <b>{ro ? (s.sayRo ?? s.say) : s.say}</b>
            <span>{ro ? (s.doesRo ?? s.does) : s.does}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The commands, always on screen at the bottom of the stream. */
export function Chips({
  scene,
  teams,
  ro = false,
}: {
  scene: SceneSpec;
  teams: Teams;
  ro?: boolean;
}) {
  const tone = (chip: string) => {
    const word = chip.trim().toLowerCase();
    if (word === teams.red.label.toLowerCase() || word === 'red') return teams.red.tone;
    if (word === teams.blue.label.toLowerCase() || word === 'blue') return teams.blue.tone;
    return null;
  };
  return (
    <div className="sk-chips">
      <span className="sk-chips-label">{ro ? 'Scrie' : 'Comment'}</span>
      {scene.howToPlay.chips.map((c) => {
        const t = tone(c);
        return (
          <span key={c} className={`sk-chip${t ? ` sk-tone-${t} team` : ''}`}>
            {c}
          </span>
        );
      })}
    </div>
  );
}

export function NeedsPlayers({
  team,
  teams,
  ro = false,
}: {
  team: TeamId;
  teams: Teams;
  ro?: boolean;
}) {
  const name = teams[team].label;
  return (
    <div className={`sk-needs sk-tone-${teams[team].tone}`} role="status">
      {ro
        ? `Echipa ${name} caută jucători · scrie ${name.toUpperCase()}`
        : `${name} needs players · type ${name.toUpperCase()}`}
    </div>
  );
}

/** A moment takes the stage for a few seconds. Remount it per moment (key = id). */
export function MomentBanner({
  moment,
  teams,
  calm,
  ro = false,
}: {
  moment: Moment | null;
  teams: Teams;
  calm: boolean;
  ro?: boolean;
}) {
  const [visible, setVisible] = useState(moment !== null);
  useEffect(() => {
    setVisible(moment !== null);
    if (!moment) return;
    const id = window.setTimeout(() => setVisible(false), moment.kind === 'round' ? 4_000 : 2_800);
    return () => window.clearTimeout(id);
  }, [moment]);
  if (!moment) return <div className="sk-moment" aria-hidden="true" />;
  const tone = moment.team ? teams[moment.team].tone : 'butter';
  const sub = ro && moment.subRo !== undefined ? moment.subRo : moment.sub;
  return (
    <div
      className={`sk-moment sk-tone-${tone}${visible ? ' show' : ''}${calm ? ' calm' : ''}`}
      data-kind={moment.kind}
      aria-live="polite"
    >
      {moment.kind === 'round' && !calm && (
        <span className="sk-confetti" aria-hidden="true">
          {Array.from({ length: 14 }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed decoration
            <i key={i} style={{ ['--i' as string]: i }} />
          ))}
        </span>
      )}
      <span className="sk-moment-kicker">
        {moment.kind === 'round'
          ? ro
            ? 'Runda s-a încheiat'
            : 'Round over'
          : ro
            ? 'Cadou'
            : 'Gift'}
      </span>
      <span className="sk-moment-title">
        {ro ? (moment.titleRo ?? moment.title) : moment.title}
      </span>
      {sub && <span className="sk-moment-sub">{sub}</span>}
    </div>
  );
}
