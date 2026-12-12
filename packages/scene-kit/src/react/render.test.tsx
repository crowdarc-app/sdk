import { DEFAULT_OVERLAY_LOOK, type GiftGuideRow } from '@platform/event-contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import tugScene from '../../../../games/starter/scene/scene.json' with { type: 'json' };
import {
  BOSS_SCENE,
  BOSS_STATE,
  RACE_SCENE,
  RACE_STATE,
  VOTE_SCENE,
  VOTE_STATE,
} from '../fixtures.ts';
import type { Moment } from '../moments.ts';
import { type OverlaySceneSpec, overlaySceneOrThrow } from '../overlay-spec.ts';
import { DEFAULT_TEAMS, type SceneSpec, sceneOrThrow } from '../spec.ts';
import { OverlaySceneStage } from './overlay.tsx';
import { Header } from './parts.tsx';
import { SceneStage, type SceneStageProps } from './SceneStage.tsx';

const TUG = sceneOrThrow(tugScene);
const TUG_STATE = {
  round: { index: 2, phase: 'active', startedAt: 0, endsAt: 90_000, winner: null },
  rope: 40,
  winAt: 100,
  gifts: true,
  teams: { red: { players: 12, pulls: 80 }, blue: { players: 9, pulls: 61 } },
};

const WAITING = {
  ...TUG_STATE,
  round: { ...TUG_STATE.round, phase: 'waiting', startedAt: null, endsAt: null },
};

const draw = (scene: SceneSpec, state: unknown, over: Partial<SceneStageProps> = {}) =>
  renderToStaticMarkup(
    <SceneStage
      scene={scene}
      state={state as Record<string, unknown>}
      status="running"
      engineNow={30_000}
      calm={false}
      gameName="Test"
      surface="overlay"
      lines={[]}
      moment={null}
      {...over}
    />,
  );

describe('SceneStage', () => {
  it('draws Tug of War: teams, scores, the clock, the rope and how to play', () => {
    const html = draw(TUG, TUG_STATE);
    expect(html).toContain('data-widget="tug"');
    expect(html).toContain('First to the line wins');
    expect(html).toContain('>80<');
    expect(html).toContain('12 players');
    expect(html).toContain('01:00');
    expect(html).toContain('Round 2');
    expect(html).toContain('<b class="sk-ink-coral">Red</b> leads by 40');
    expect(html).toContain('class="sk-chips"');
    // Mid-round the gift guide would cover the play: only the commands stay.
    expect(html).not.toContain('Gifts pull harder');
  });

  it('shows the gift guide and the leaderboard only before the start and between rounds', () => {
    const actor = { actorId: 'tiktok:ana', provider: 'tiktok' as const, displayName: 'Ana' };
    const board = [{ rank: 1, actor, damage: 12, hits: 4, giftDamage: 0, captures: 0 }];
    const waiting = { ...TUG_STATE, round: { ...TUG_STATE.round, phase: 'waiting' } };
    const ended = { ...TUG_STATE, round: { ...TUG_STATE.round, phase: 'ended' } };
    expect(draw(TUG, WAITING, { status: 'lobby' })).toContain('Gifts pull harder');
    expect(draw(TUG, waiting)).toContain('Gifts pull harder');
    expect(draw(TUG, ended)).toContain('Gifts pull harder');
    const boardScene = { ...TUG, leaderboard: { title: 'Top pullers' } };
    expect(draw(boardScene, ended, { board })).toContain('Top pullers');
    expect(draw(boardScene, TUG_STATE, { board })).not.toContain('Top pullers');
    expect(draw(boardScene, TUG_STATE, { board })).not.toContain('Gifts pull harder');
  });

  it('draws a game without two crews (`solo`): the clock alone, no team pick before the start', () => {
    const { header: _header, ...rest } = tugScene as Record<string, unknown>;
    const solo = sceneOrThrow({ ...rest, solo: {} });
    const html = draw(solo, TUG_STATE);
    expect(html).toContain('<header class="sk-header" data-solo="">');
    expect(html).not.toContain('class="sk-team ');
    expect(html).toContain('01:00');
    const lobby = draw(solo, WAITING, { status: 'lobby' });
    expect(lobby).toContain('Get <em>ready</em>');
    expect(lobby).not.toContain('Pick your');
    // Two crews (the default) keep their cards and the team pick.
    expect(draw(TUG, TUG_STATE)).toContain('class="sk-team ');
    expect(draw(TUG, WAITING, { status: 'lobby' })).toContain('Pick your');
  });

  it('keeps long team scores inside their cards: the unit under the number on both', () => {
    const scored = (red: number, blue: number) =>
      draw(TUG, {
        ...TUG_STATE,
        teams: { red: { players: 12, pulls: red }, blue: { players: 9, pulls: blue } },
      });
    // Up to three characters, the number and its unit stand side by side.
    expect(scored(80, 61)).not.toContain('data-score-fit');
    // "2,635": the unit goes under the number, on both cards alike.
    expect(scored(2_635, 61)).toContain('data-score-fit="stacked"');
    // Longer numbers get smaller too.
    expect(scored(123_456, 61)).toContain('data-score-fit="small"');
    expect(scored(12_345_678, 61)).toContain('data-score-fit="tiny"');
  });

  it('puts the marker where the state says', () => {
    // rope 40 of 100 towards red, drawn left: 30% across the inner track (7% + 30 * 0.86).
    expect(draw(TUG, TUG_STATE)).toContain('data-at="30"');
    expect(draw(TUG, { ...TUG_STATE, rope: -100 })).toContain('data-at="100"');
    expect(draw(TUG, { ...TUG_STATE, rope: 0 })).toContain('Dead even');
  });

  it('hides the gift guide when gifts are off', () => {
    expect(draw(TUG, WAITING, { status: 'lobby' })).toContain('Gifts pull harder');
    expect(draw(TUG, { ...TUG_STATE, gifts: false }, { status: 'lobby' })).not.toContain(
      'Gifts pull harder',
    );
  });

  it('shows joining and waiting instructions, then clears them on the first active frame', () => {
    expect(draw(TUG, WAITING, { status: 'lobby' })).toContain('Pick your <em>team</em>');
    expect(draw(TUG, WAITING)).toContain('How to play');
    expect(draw(TUG, TUG_STATE, { engineNow: 0 })).not.toContain('How to play');
    expect(draw(TUG, TUG_STATE, { engineNow: 30_000 })).not.toContain('How to play');
  });

  it('asks for players when one side is empty', () => {
    const state = {
      ...TUG_STATE,
      teams: { red: { players: 0, pulls: 0 }, blue: { players: 3, pulls: 5 } },
    };
    expect(draw(TUG, state)).toContain('Red needs players · type RED');
  });

  it('keeps a word in the clock card: smaller for a word than for the time', () => {
    expect(draw(TUG, TUG_STATE)).not.toContain('data-fit="');
    // A race waiting for its crews (an arcade stage's label): the longest word.
    const waiting = renderToStaticMarkup(
      <Header
        scene={TUG}
        teams={TUG.teams ?? DEFAULT_TEAMS}
        state={TUG_STATE}
        status="running"
        round={{ index: 1, phase: 'waiting', endsAt: null, startedAt: null, winner: null }}
        engineNow={0}
        gameName="Rift Rail"
        waitingLabel="Așteptăm"
        ro
      />,
    );
    expect(waiting).toContain('<b>Așteptăm</b>');
    expect(waiting).toContain('data-fit="long"');
    expect(draw(TUG, null, { status: 'lobby', broadcastLanguage: 'ro' })).toContain(
      'data-fit="word"',
    );
  });

  it('wraps a long feed line and shows only the newest lines that fit the slot', () => {
    const line = (id: number, text: string) => ({
      id,
      text,
      team: null,
      gift: false,
      hint: false,
      actorId: null,
    });
    const long = 'ana sent Donut: more time on the next question for everyone';
    const html = draw(TUG, TUG_STATE, {
      lines: [line(1, long), line(2, 'bo pulled'), line(3, 'cy pulled')],
    });
    expect(html).toContain('class=" long"');
    expect(html).toContain('bo pulled');
    // A long line and a short one fill the slot: the oldest waits.
    expect(html).not.toContain('cy pulled');
    const short = draw(TUG, TUG_STATE, {
      lines: [line(1, 'ana pulled'), line(2, 'bo pulled'), line(3, 'cy pulled')],
    });
    expect(short).toContain('cy pulled');
    expect(short).not.toContain(' long');
  });

  it('draws every example scene without a gap', () => {
    const race = draw(RACE_SCENE as SceneSpec, RACE_STATE);
    expect(race).toContain('First to 500 wins');
    expect(race).toContain('Comet');
    expect(race).toContain('42%');
    expect(race).toContain('01:01');
    const vote = draw(VOTE_SCENE as SceneSpec, VOTE_STATE);
    expect(vote).toContain('data-key="b"');
    expect(vote).toMatch(/class="sk-card sk-tone-mint lead"/);
    expect(vote).toContain('60%');
    expect(vote).toContain('Cats');
    const boss = draw(BOSS_SCENE as SceneSpec, BOSS_STATE);
    expect(boss).toContain('Big Ember');
    expect(boss).toContain('1,250 / 5,000');
    expect(boss).toContain('data-owner="red"');
    expect(boss).toContain('2,100');
  });

  it('draws a state that does not match the scene as empty, never a crash', () => {
    for (const scene of [TUG, RACE_SCENE, VOTE_SCENE, BOSS_SCENE] as SceneSpec[]) {
      for (const state of [null, {}, { round: 'x', teams: 3, racers: 'no', walls: [1, 2] }]) {
        expect(() => draw(scene, state)).not.toThrow();
      }
    }
  });

  it('shows the feed, moments and notices it is given', () => {
    const moment: Moment = {
      id: 1,
      kind: 'round',
      title: 'Red wins!',
      sub: 'Round 2',
      team: 'red',
      actor: null,
    };
    const html = draw(TUG, TUG_STATE, {
      lines: [
        { id: 1, text: 'ana pulled for Red', team: 'red', gift: false, hint: false, actorId: null },
      ],
      moment,
      notice: { text: 'RECONNECTING…' },
    });
    expect(html).toContain('ana pulled for Red');
    expect(html).toContain('Red wins!');
    expect(html).toContain('sk-confetti');
    expect(html).toContain('RECONNECTING…');
  });

  it('cuts the confetti in calm mode', () => {
    const moment: Moment = {
      id: 1,
      kind: 'round',
      title: 'Red wins!',
      sub: null,
      team: 'red',
      actor: null,
    };
    const html = draw(TUG, TUG_STATE, { moment, calm: true });
    expect(html).toContain('data-calm=""');
    expect(html).not.toContain('sk-confetti');
  });

  it('keeps the commands to the stream, and the buttons to the player page', () => {
    const play = draw(TUG, TUG_STATE, {
      surface: 'play',
      controls: <button type="button">PULL</button>,
    });
    expect(play).not.toContain('class="sk-chips"');
    expect(play).toContain('sk-controls');
    expect(draw(TUG, TUG_STATE, { surface: 'mobile' })).toContain('class="sk-chips"');
    expect(draw(TUG, TUG_STATE, { surface: 'replay' })).not.toContain('class="sk-chips"');
  });

  it('keeps clear of TikTok on stream, and of nothing on a replay', () => {
    expect(draw(TUG, TUG_STATE)).toMatch(/--sk-top:240px;--sk-bottom:640px;--sk-x:140px/);
    expect(draw(TUG, TUG_STATE, { surface: 'mobile' })).toContain('--sk-x:48px');
    expect(draw(TUG, TUG_STATE, { surface: 'replay' })).toContain(
      '--sk-top:110px;--sk-bottom:150px',
    );
  });

  it('writes names as text, never markup', () => {
    const html = draw(TUG, TUG_STATE, {
      lines: [
        {
          id: 1,
          text: '<script>alert(1)</script>',
          team: null,
          gift: false,
          hint: false,
          actorId: null,
        },
      ],
    });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });
});

describe('OverlaySceneStage', () => {
  const scene = overlaySceneOrThrow({
    schemaVersion: 1,
    kind: 'overlay',
    stage: [{ type: 'goal', title: 'Push-ups', value: 'count', max: 'target' }],
    giftGuide: { title: 'Gifts here', rows: [{ gift: 'Rose', coins: 1, does: 'Adds 1' }] },
  });
  const drawOverlay = (s: OverlaySceneSpec, giftGuide?: GiftGuideRow[] | null) =>
    renderToStaticMarkup(
      <OverlaySceneStage
        scene={s}
        look={DEFAULT_OVERLAY_LOOK}
        state={{ count: 120, target: 500 }}
        status="running"
        engineNow={1_000}
        calm={false}
        surface="overlay"
        alert={null}
        celebration={null}
        lines={[]}
        {...(giftGuide !== undefined && { giftGuide })}
      />,
    );
  const rose: GiftGuideRow = {
    when: 'Rose',
    gift: 'Rose',
    coins: 1,
    does: 'Counts 5',
    action: 'points',
    amount: 5,
    size: 'small',
  };

  it('draws the goal on a plate in the creator colour', () => {
    const html = drawOverlay(scene);
    expect(html).toContain('ov-goal');
    expect(html).toContain('Push-ups');
    expect(html).toContain('sk-tone-coral');
  });

  it("shows what gifts do from the match's gift rules, else the scene's rows", () => {
    expect(drawOverlay(scene, [rose])).toContain('Counts 5');
    expect(drawOverlay(scene, [rose])).not.toContain('Adds 1');
    expect(drawOverlay(scene)).toContain('Adds 1');
    expect(drawOverlay(scene)).toContain('Gifts here');
  });

  it('shows no guide when the creator has no rules, or the scene has no guide', () => {
    expect(drawOverlay(scene, [])).not.toContain('ov-guide');
    const { giftGuide: _, ...bare } = scene;
    expect(drawOverlay(bare, [rose])).not.toContain('ov-guide');
  });
});
