import { resolve } from './bind.ts';
import { DEFAULT_ROUND, placeholders, type SceneSpec } from './spec.ts';

/**
 * Checks of a scene against a game's real public state (for tests and the builder's checker): a
 * path that names nothing draws as empty, which is legal but almost always a mistake.
 */

export interface ScenePath {
  /** Where in the scene (`stage.0.value`). */
  at: string;
  path: string;
}

/** Every path into the state a scene reads (not paths inside list items, nor effect fields). */
export function statePaths(scene: SceneSpec): ScenePath[] {
  const out: ScenePath[] = [];
  const add = (at: string, path: string | number | undefined) => {
    if (typeof path === 'string') out.push({ at, path });
  };
  const text = (at: string, template: string | undefined) => {
    if (template) for (const p of placeholders(template)) out.push({ at, path: p.path });
  };
  const round = scene.round ?? DEFAULT_ROUND;
  for (const [k, v] of Object.entries(round)) add(`round.${k}`, v);
  if (scene.header?.score) {
    add('header.score.red', scene.header.score.red);
    add('header.score.blue', scene.header.score.blue);
  }
  if (scene.header?.players) {
    add('header.players.red', scene.header.players.red);
    add('header.players.blue', scene.header.players.blue);
  }
  scene.stage.forEach((w, i) => {
    const at = `stage.${i}`;
    text(`${at}.label`, w.label);
    switch (w.type) {
      case 'tug':
        add(`${at}.value`, w.value);
        add(`${at}.limit`, w.limit);
        break;
      case 'lanes':
        add(`${at}.max`, w.max);
        if (Array.isArray(w.lanes))
          w.lanes.forEach((l, j) => {
            add(`${at}.lanes.${j}.value`, l.value);
            text(`${at}.lanes.${j}.label`, l.label);
          });
        else add(`${at}.lanes.each`, w.lanes.each);
        break;
      case 'grid':
        add(`${at}.each`, w.each);
        add(`${at}.max`, w.max);
        break;
      case 'meter':
        add(`${at}.value`, w.value);
        add(`${at}.max`, w.max);
        break;
      case 'bars':
        if (Array.isArray(w.bars))
          w.bars.forEach((b, j) => {
            add(`${at}.bars.${j}.value`, b.value);
            text(`${at}.bars.${j}.label`, b.label);
          });
        else add(`${at}.bars.each`, w.bars.each);
        break;
      case 'boss':
        text(`${at}.name`, w.name);
        add(`${at}.hp`, w.hp);
        add(`${at}.maxHp`, w.maxHp);
        break;
      case 'counter':
        w.items.forEach((item, j) => {
          add(`${at}.items.${j}.value`, item.value);
        });
        break;
      case 'cards':
        if (Array.isArray(w.cards))
          w.cards.forEach((c, j) => {
            add(`${at}.cards.${j}.value`, c.value);
            text(`${at}.cards.${j}.label`, c.label);
          });
        else add(`${at}.cards.each`, w.cards.each);
        add(`${at}.highlight`, w.highlight);
        break;
    }
  });
  add('music.bpm', scene.music?.bpm);
  add('music.startedAt', scene.music?.startedAt);
  add('music.track', scene.music?.track);
  add('giftGuide.when', scene.giftGuide?.when);
  text('giftGuide.note', scene.giftGuide?.note);
  return out;
}

/**
 * The scene's paths that name nothing in any of these states. `startedAt` is optional in the round
 * contract, and a value may be `null` (a round with no winner yet): only `undefined` counts.
 */
export function unboundPaths(scene: SceneSpec, states: readonly unknown[]): ScenePath[] {
  return statePaths(scene).filter(
    (p) => p.at !== 'round.startedAt' && states.every((s) => resolve(s, p.path) === undefined),
  );
}
