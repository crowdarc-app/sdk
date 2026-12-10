import type { TeamId } from '@platform/event-contracts';
import type { CSSProperties, ReactNode } from 'react';
import {
  fill,
  formatValue,
  type ItemView,
  isTeam,
  itemsOf,
  num,
  resolve,
  type SceneLang,
  share,
  str,
  type View,
} from '../bind.ts';
import type { SceneSpec, Tone, Widget, WidgetOf } from '../spec.ts';
import { useSceneLang } from './lang.ts';

/**
 * The widgets a scene can place on its stage. Each reads the state only through the scene's paths
 * (bind.ts) and draws nothing it was not given: a missing value shows as empty, never as a crash.
 * Sizes are fixed by the kit for a 1080-wide frame, so text stays readable on a phone-sized stream.
 */

type Teams = NonNullable<SceneSpec['teams']>;

export interface WidgetProps<T extends Widget['type']> {
  widget: WidgetOf<T>;
  state: View | null;
  teams: Teams;
  calm: boolean;
  /** Bumped on each effect a boss listens to (`hitOn`). */
  hits?: number;
}

const fmt = (n: number | null, lang: SceneLang) =>
  n === null ? '–' : formatValue(n, null, undefined, lang);

/** The tone a team, an explicit tone, or nothing gives. */
function toneOf(teams: Teams, team: TeamId | null | undefined, tone?: Tone): Tone {
  if (tone) return tone;
  if (team) return teams[team].tone;
  return 'mint';
}

function Frame({
  kind,
  label,
  state,
  teams,
  children,
}: {
  kind: string;
  label: string | undefined;
  state: View | null;
  teams: Teams;
  children: ReactNode;
}) {
  const lang = useSceneLang();
  const title = label ? fill(label, state, teams, lang) : '';
  return (
    <section className={`sk-widget sk-${kind}`} data-widget={kind}>
      {title && <h2 className="sk-widget-label">{title}</h2>}
      {children}
    </section>
  );
}

// ---- tug -------------------------------------------------------------------------------------

/** The knot runs between the two end caps (the win lines): 17%..83% of the track. */
const KNOT_FROM = 17;
const KNOT_SPAN = 0.66;

export function Tug({ widget, state, teams }: WidgetProps<'tug'>) {
  const lang = useSceneLang();
  const value = num(state, widget.value) ?? 0;
  const limit = Math.max(1e-9, Math.abs(num(state, widget.limit) ?? 1));
  // Red is drawn left. A positive value favours `positive`: towards its side.
  const towardsRed = widget.positive === 'red' ? value : -value;
  const lean = Math.max(-1, Math.min(1, towardsRed / limit));
  const at = 50 - lean * 50;
  const leader: TeamId | null = lean > 0.004 ? 'red' : lean < -0.004 ? 'blue' : null;
  const gap = Math.abs(value);
  return (
    <Frame kind="tug" label={widget.label} state={state} teams={teams}>
      <div className="sk-tug-track" aria-hidden="true">
        <i className="sk-tug-rope" />
        <i className="sk-tug-centre" />
        <span className={`sk-tug-end left sk-tone-${teams.red.tone}`}>{teams.red.label}</span>
        <span className={`sk-tug-end right sk-tone-${teams.blue.tone}`}>{teams.blue.label}</span>
        <b
          className={`sk-tug-knot${leader ? ` lead sk-tone-${teams[leader].tone}` : ''}`}
          style={{ left: `${KNOT_FROM + at * KNOT_SPAN}%` } as CSSProperties}
          data-at={Math.round(at)}
        />
      </div>
      <p className="sk-tug-lead" data-leader={leader ?? 'none'}>
        {leader ? (
          <>
            <b className={`sk-ink-${teams[leader].tone}`}>{teams[leader].label}</b>{' '}
            {lang === 'ro' ? 'conduce cu' : 'leads by'} {formatValue(gap, null, teams, lang)}
          </>
        ) : lang === 'ro' ? (
          'La egalitate'
        ) : (
          'Dead even'
        )}
      </p>
    </Frame>
  );
}

// ---- lanes -----------------------------------------------------------------------------------

export function Lanes({ widget, state, teams }: WidgetProps<'lanes'>) {
  const lang = useSceneLang();
  const items = itemsOf(widget.lanes, state, teams);
  const max = num(state, widget.max);
  return (
    <Frame kind="lanes" label={widget.label} state={state} teams={teams}>
      <ol className="sk-lanes-list" data-count={items.length}>
        {items.map((item, i) => {
          const tone = toneOf(
            teams,
            item.team,
            Array.isArray(widget.lanes) ? widget.lanes[i]?.tone : undefined,
          );
          return (
            <li key={item.key} className={`sk-lane sk-tone-${tone}`}>
              <span className="sk-lane-label">{item.label}</span>
              <span className="sk-lane-track">
                <i style={{ width: `${share(item.value, max) * 100}%` }} />
              </span>
              <span className="sk-lane-value">{fmt(item.value, lang)}</span>
            </li>
          );
        })}
      </ol>
    </Frame>
  );
}

// ---- grid ------------------------------------------------------------------------------------

export function Grid({ widget, state, teams }: WidgetProps<'grid'>) {
  const lang = useSceneLang();
  const list = resolve(state, widget.each);
  const entries: [string, unknown][] = Array.isArray(list)
    ? list.map((v, i) => [String(i), v])
    : list !== null && typeof list === 'object'
      ? Object.entries(list)
      : [];
  const max = widget.max === undefined ? null : num(state, widget.max);
  const field = (key: string, item: unknown, f: string | undefined) =>
    f === undefined ? undefined : f === '$key' ? key : resolve(item, f);
  return (
    <Frame kind="grid" label={widget.label} state={state} teams={teams}>
      <ol
        className="sk-grid-cells"
        style={{ gridTemplateColumns: `repeat(${widget.columns}, 1fr)` }}
      >
        {entries.slice(0, widget.limit ?? 12).map(([key, item]) => {
          const owner = field(key, item, widget.owner);
          const name = field(key, item, widget.name);
          const value = field(key, item, widget.value);
          const tone = isTeam(owner) ? teams[owner].tone : null;
          const v = typeof value === 'number' && Number.isFinite(value) ? value : null;
          return (
            <li
              key={key}
              className={`sk-cell${tone ? ` sk-tone-${tone} owned` : ''}`}
              data-owner={isTeam(owner) ? owner : 'none'}
            >
              {max !== null && v !== null && (
                <i className="sk-cell-fill" style={{ height: `${share(v, max) * 100}%` }} />
              )}
              <span className="sk-cell-name">
                {typeof name === 'string' || typeof name === 'number' ? String(name) : key}
              </span>
              {v !== null && <span className="sk-cell-value">{fmt(v, lang)}</span>}
            </li>
          );
        })}
      </ol>
    </Frame>
  );
}

// ---- meter -----------------------------------------------------------------------------------

export function Meter({ widget, state, teams }: WidgetProps<'meter'>) {
  const lang = useSceneLang();
  const value = num(state, widget.value);
  const max = num(state, widget.max);
  const part = share(value, max);
  const tone = toneOf(teams, widget.team, widget.tone);
  const show = widget.show ?? 'value';
  return (
    <section className={`sk-widget sk-meter sk-tone-${tone}`} data-widget="meter">
      <header className="sk-meter-head">
        <h2 className="sk-widget-label">{fill(widget.label, state, teams, lang)}</h2>
        {show !== 'none' && (
          <span className="sk-meter-value">
            {show === 'percent'
              ? `${Math.round(part * 100)}%`
              : `${fmt(value, lang)} / ${fmt(max, lang)}`}
          </span>
        )}
      </header>
      <span className="sk-meter-track">
        <i style={{ width: `${part * 100}%` }} />
      </span>
    </section>
  );
}

// ---- bars ------------------------------------------------------------------------------------

export function Bars({ widget, state, teams }: WidgetProps<'bars'>) {
  const lang = useSceneLang();
  const items = itemsOf(widget.bars, state, teams);
  const top = Math.max(0, ...items.map((i) => i.value ?? 0));
  return (
    <Frame kind="bars" label={widget.label} state={state} teams={teams}>
      <ol className="sk-bars-list" data-count={items.length}>
        {items.map((item, i) => {
          const tone = toneOf(
            teams,
            item.team,
            Array.isArray(widget.bars) ? widget.bars[i]?.tone : undefined,
          );
          return (
            <li key={item.key} className={`sk-bar sk-tone-${tone}`}>
              <span className="sk-bar-value">{fmt(item.value, lang)}</span>
              <span className="sk-bar-track">
                <i style={{ height: `${top > 0 ? share(item.value, top) * 100 : 0}%` }} />
              </span>
              <span className="sk-bar-label">{item.label}</span>
            </li>
          );
        })}
      </ol>
    </Frame>
  );
}

// ---- boss ------------------------------------------------------------------------------------

export function Boss({ widget, state, teams, calm, hits = 0 }: WidgetProps<'boss'>) {
  const lang = useSceneLang();
  const hp = num(state, widget.hp);
  const max = num(state, widget.maxHp);
  const part = share(hp, max);
  return (
    <Frame kind="boss" label={widget.label} state={state} teams={teams}>
      <div className="sk-boss-body">
        <span
          key={calm ? 0 : hits}
          className={`sk-boss-art${!calm && hits > 0 ? ' hit' : ''}${hp === 0 ? ' down' : ''}`}
          data-look={widget.look}
        >
          <BossArt look={widget.look} />
        </span>
        <div className="sk-boss-info">
          <span className="sk-boss-name">{fill(widget.name, state, teams, lang)}</span>
          <span className="sk-boss-hp">
            <i style={{ width: `${part * 100}%` }} data-low={part < 0.25 ? '' : undefined} />
          </span>
          <span className="sk-boss-numbers">
            {fmt(hp, lang)} / {fmt(max, lang)}
          </span>
        </div>
      </div>
    </Frame>
  );
}

/** The kit's own creatures: simple matte shapes, no images from a scene. */
function BossArt({ look }: { look: WidgetOf<'boss'>['look'] }) {
  const eyes = (
    <>
      <circle cx="80" cy="96" r="13" fill="#fff" />
      <circle cx="120" cy="96" r="13" fill="#fff" />
      <circle cx="83" cy="99" r="6" fill="#1d2433" />
      <circle cx="123" cy="99" r="6" fill="#1d2433" />
    </>
  );
  return (
    <svg viewBox="0 0 200 200" aria-hidden="true">
      <ellipse cx="100" cy="184" rx="66" ry="10" fill="rgb(29 36 51 / 14%)" />
      {look === 'blob' && (
        <>
          <path d="M36 170c-14-62 18-122 64-122s78 60 64 122c-20 6-108 6-128 0z" fill="#7ccaa6" />
          <path d="M60 70c10-12 26-18 40-18" stroke="#fff" strokeWidth="8" opacity=".55" />
          {eyes}
          <path d="M84 132c10 8 22 8 32 0" stroke="#1d2433" strokeWidth="6" fill="none" />
        </>
      )}
      {look === 'robot' && (
        <>
          <rect x="94" y="18" width="12" height="26" rx="6" fill="#555b66" />
          <circle cx="100" cy="18" r="10" fill="#ec6a4c" />
          <rect x="38" y="44" width="124" height="128" rx="30" fill="#254fda" />
          <rect x="54" y="70" width="92" height="56" rx="18" fill="#fef6ec" />
          <circle cx="80" cy="98" r="10" fill="#1d2433" />
          <circle cx="120" cy="98" r="10" fill="#1d2433" />
          <rect x="70" y="140" width="60" height="12" rx="6" fill="#f4d96c" />
        </>
      )}
      {look === 'ghost' && (
        <>
          <path
            d="M44 176V96c0-34 25-60 56-60s56 26 56 60v80l-18-14-19 14-19-14-19 14-19-14z"
            fill="#fef6ec"
            stroke="#1d2433"
            strokeWidth="5"
          />
          {eyes}
          <ellipse cx="100" cy="132" rx="12" ry="14" fill="#1d2433" />
        </>
      )}
      {look === 'dragon' && (
        <>
          <path d="M40 66l26 18-8-34zM160 66l-26 18 8-34z" fill="#f4d96c" />
          <path d="M34 172c0-70 26-112 66-112s66 42 66 112z" fill="#ec6a4c" />
          <path d="M70 150h60l-8 22H78z" fill="#f8e7a4" />
          {eyes}
          <path d="M80 128h40" stroke="#1d2433" strokeWidth="6" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}

// ---- counter ---------------------------------------------------------------------------------

export function Counter({ widget, state, teams }: WidgetProps<'counter'>) {
  const lang = useSceneLang();
  return (
    <Frame kind="counter" label={widget.label} state={state} teams={teams}>
      <ul className="sk-counter-row" data-count={widget.items.length}>
        {widget.items.map((item) => {
          const v = resolve(state, item.value);
          const tone = toneOf(teams, item.team, item.tone);
          return (
            <li key={item.label} className={`sk-count sk-tone-${tone}`}>
              <b>{formatValue(v, item.format ?? null, teams, lang) || '–'}</b>
              <span>{item.label}</span>
            </li>
          );
        })}
      </ul>
    </Frame>
  );
}

// ---- cards -----------------------------------------------------------------------------------

export function Cards({ widget, state, teams }: WidgetProps<'cards'>) {
  const lang = useSceneLang();
  const items: (ItemView & { tone?: Tone })[] = Array.isArray(widget.cards)
    ? widget.cards.map((c) => ({
        key: c.key,
        label: fill(c.label, state, teams, lang),
        value: c.value === undefined ? null : num(state, c.value),
        team: c.team ?? null,
        ...(c.tone && { tone: c.tone }),
      }))
    : itemsOf(widget.cards, state, teams);
  const total = items.reduce((sum, i) => sum + Math.max(0, i.value ?? 0), 0);
  const lead = widget.highlight ? str(state, widget.highlight) : null;
  const show = widget.show ?? 'value';
  return (
    <Frame kind="cards" label={widget.label} state={state} teams={teams}>
      <ol className="sk-cards-row" data-count={items.length}>
        {items.map((item) => {
          const tone = toneOf(teams, item.team, item.tone);
          const part = total > 0 ? share(item.value, total) : 0;
          return (
            <li
              key={item.key}
              className={`sk-card sk-tone-${tone}${lead === item.key ? ' lead' : ''}`}
              data-key={item.key}
            >
              <span className="sk-card-label">{item.label}</span>
              {show !== 'none' && (
                <b className="sk-card-value">
                  {show === 'percent' ? `${Math.round(part * 100)}%` : fmt(item.value, lang)}
                </b>
              )}
              <span className="sk-card-track">
                <i style={{ width: `${part * 100}%` }} />
              </span>
            </li>
          );
        })}
      </ol>
    </Frame>
  );
}

/** One widget of a scene's stage. */
export function SceneWidget(props: {
  widget: Widget;
  state: View | null;
  teams: Teams;
  calm: boolean;
  hits?: number;
}) {
  const { widget, ...rest } = props;
  switch (widget.type) {
    case 'tug':
      return <Tug widget={widget} {...rest} />;
    case 'lanes':
      return <Lanes widget={widget} {...rest} />;
    case 'grid':
      return <Grid widget={widget} {...rest} />;
    case 'meter':
      return <Meter widget={widget} {...rest} />;
    case 'bars':
      return <Bars widget={widget} {...rest} />;
    case 'boss':
      return <Boss widget={widget} {...rest} />;
    case 'counter':
      return <Counter widget={widget} {...rest} />;
    case 'cards':
      return <Cards widget={widget} {...rest} />;
  }
}
