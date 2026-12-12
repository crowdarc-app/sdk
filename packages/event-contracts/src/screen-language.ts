import type { ChoiceSetting, Setting } from './settings.ts';

/**
 * "Language on screen": a platform setting in every game's and every stream overlay's form. It
 * picks the language of everything the stream shows (how to play, the feed, banners, the board,
 * the gift guide), for the stream overlay, Mobile LIVE and the player page alike. "Same as my
 * account" (the default) follows the creator's account language, as every stage did before.
 *
 * The platform does the work: the host puts the chosen language in `session.settings.language`
 * (`SessionHost.screenLanguage`), which every screen already follows. It is not the gift
 * announcer's voice: that is the Audio group's "Voice language" (`language`).
 */
export const screenLanguageSetting: ChoiceSetting = {
  key: 'screenLanguage',
  group: 'Screen',
  label: 'Language on screen',
  help: 'The language of the words your viewers see on the stream: how to play, banners, the board and the gift guide.',
  type: 'choice',
  options: [
    { value: 'account', label: 'Same as my account' },
    { value: 'en', label: 'English' },
    { value: 'ro', label: 'Română' },
  ],
  display: 'cards',
  default: 'account',
};

/**
 * A form with "Language on screen" added in a "Screen" group of its own, right after the gift
 * guide switch when the form has one (both are about what the stream shows), else at the end. A
 * program that already owns the key keeps its field and value: the setting then goes under a free
 * key (`screenLanguage2`), as the gift guide switch does.
 */
export function withScreenLanguageSetting(
  fields: readonly Setting[],
  giftGuideKey?: string,
): Setting[] {
  const result = [...fields];
  let key = screenLanguageSetting.key;
  for (let n = 2; result.some((f) => f.key === key); n++) key = screenLanguageSetting.key + n;
  const field: Setting = { ...screenLanguageSetting, key };
  const guide = giftGuideKey === undefined ? -1 : result.findIndex((f) => f.key === giftGuideKey);
  result.splice(guide === -1 ? result.length : guide + 1, 0, field);
  return result;
}

/** The key the setting has in this form (a program may own `screenLanguage`), or undefined. */
export function screenLanguageFieldKey(fields: readonly Setting[]): string | undefined {
  return fields.findLast(
    (f) => f.type === 'choice' && f.label === screenLanguageSetting.label && f.group === 'Screen',
  )?.key;
}

/**
 * The language the creator chose for the stream with these settings: `en` or `ro`, or null for
 * "Same as my account" (and for a form without the setting).
 */
export function chosenScreenLanguage(
  values: Readonly<Record<string, unknown>>,
  fields: readonly Setting[] = [screenLanguageSetting],
): 'en' | 'ro' | null {
  const key = screenLanguageFieldKey(fields);
  const value = key === undefined ? undefined : values[key];
  return value === 'en' || value === 'ro' ? value : null;
}
