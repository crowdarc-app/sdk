import { type CommandWord, renameCommandWords } from '@platform/event-contracts';
import type { SceneSpec } from './spec.ts';

type HowToPlay = SceneSpec['howToPlay'];

const howToPlay = (h: HowToPlay, words: readonly CommandWord[]): HowToPlay => ({
  steps: h.steps.map((s) => ({
    ...s,
    say: renameCommandWords(s.say, words),
    ...(s.sayRo !== undefined && { sayRo: renameCommandWords(s.sayRo, words) }),
  })),
  chips: h.chips.map((c) => renameCommandWords(c, words)),
});

const memo = new WeakMap<SceneSpec, { words: string; scene: SceneSpec }>();

/**
 * A scene with the match's command words (`session.settings.commands`): the chips at the bottom
 * of the stream, the how-to-play lines and the player page's buttons name the creator's words
 * instead of the game's defaults. The same object when nothing is renamed (and the same result
 * for the same words, so a stage does not redraw).
 */
export function sceneWithCommands(
  scene: SceneSpec,
  words: readonly CommandWord[] | null | undefined,
): SceneSpec {
  if (!words || words.length === 0) return scene;
  const key = JSON.stringify(words);
  const seen = memo.get(scene);
  if (seen?.words === key) return seen.scene;
  const result: SceneSpec = {
    ...scene,
    howToPlay: howToPlay(scene.howToPlay, words),
    ...(scene.teamPlay && {
      teamPlay: { ...scene.teamPlay, howToPlay: howToPlay(scene.teamPlay.howToPlay, words) },
    }),
    ...(scene.controls?.buttons && {
      controls: {
        ...scene.controls,
        buttons: scene.controls.buttons.map((b) => ({
          ...b,
          label: renameCommandWords(b.label, words),
        })),
      },
    }),
  };
  memo.set(scene, { words: key, scene: result });
  return result;
}
