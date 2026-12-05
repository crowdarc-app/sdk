import type { Setting, ToggleSetting } from './settings.ts';

/**
 * "Show gift guide on screen" (ADR-034 addendum): a platform setting in every game's form. Off,
 * the stream draws no gift guide (the list of which gift does what) while every gift keeps working
 * exactly as its rules say: it still scores, still shows its moment and effects, and still counts
 * in the end-of-LIVE summary. Many creators show gift goals with TikTok's own LIVE tools instead.
 *
 * The platform does the work: with the setting off, `session.settings.giftGuide` is an empty list,
 * and an empty list means "draw no gift guide" on every screen (the scene kit's `guideOn`, the
 * arcade's `inputs.giftsOn` and `legendRows`). A game that draws its own legend only has to draw
 * none when the rows it gets are empty.
 */
export const giftGuideSetting: ToggleSetting = {
  key: 'showGiftGuide',
  group: 'Gifts',
  label: 'Show gift guide on screen',
  help: 'Shows the list of which gift does what on your stream. Turn it off if you show gift goals with TikTok LIVE tools: gifts still work the same.',
  type: 'toggle',
  default: true,
};

/**
 * A game's form with the gift guide switch added: after the game's gift rules (in their group)
 * when it has some, else at the end in a "Gifts" group. A game that already owns the key keeps its
 * field and value: the switch then goes under a free key (`showGiftGuide2`), as the host camera's do.
 */
export function withGiftGuideSetting(fields: readonly Setting[]): Setting[] {
  const result = [...fields];
  let key = giftGuideSetting.key;
  for (let n = 2; result.some((f) => f.key === key); n++) key = giftGuideSetting.key + n;
  const gifts = result.find((f) => f.type === 'gifts');
  const field: Setting = {
    ...giftGuideSetting,
    key,
    group: gifts?.group ?? giftGuideSetting.group,
  };
  const last = result.findLastIndex((f) => f.group === field.group);
  result.splice(last === -1 ? result.length : last + 1, 0, field);
  return result;
}

/** The key the switch has in this form (a game may own `showGiftGuide`), or undefined without one. */
export function giftGuideFieldKey(fields: readonly Setting[]): string | undefined {
  return fields.findLast((f) => f.type === 'toggle' && f.label === giftGuideSetting.label)?.key;
}

/** Whether the stream shows the gift guide with these settings: on unless the creator turned it off. */
export function showsGiftGuide(
  values: Readonly<Record<string, unknown>>,
  fields: readonly Setting[] = [giftGuideSetting],
): boolean {
  const key = giftGuideFieldKey(fields);
  return key === undefined || values[key] !== false;
}
