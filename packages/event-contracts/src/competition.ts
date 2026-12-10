import type { ChoiceSetting, SettingValues } from './settings.ts';

export type CompetitionFormat = 'solo' | 'teams';

export interface CompetitionOptions {
  group: string;
  soloHelp: string;
  teamsHelp: string;
  default?: CompetitionFormat;
}

/** Add this field only when both formats have working game rules. */
export function competitionSetting(options: CompetitionOptions): ChoiceSetting {
  return {
    key: 'mode',
    type: 'choice',
    role: 'competition',
    group: options.group,
    label: 'Competition format',
    display: 'cards',
    default: options.default ?? 'solo',
    options: [
      { value: 'solo', label: 'Individual', help: options.soloHelp },
      { value: 'teams', label: 'Teams', help: options.teamsHelp },
    ],
  };
}

export function competitionFormatOf(
  values: Readonly<SettingValues>,
  fallback: CompetitionFormat = 'solo',
): CompetitionFormat {
  return values.mode === 'teams' || values.mode === 'solo' ? values.mode : fallback;
}
