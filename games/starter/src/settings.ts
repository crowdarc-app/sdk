import {
  chatCommandsField,
  giftRulesOf,
  type SettingsSpec,
  type SettingValues,
} from '@platform/event-contracts';
import { DEFAULT_CONFIG, DEFAULT_GIFT_RULES, GIFT_ACTIONS, type TugOfWarConfig } from './config.ts';

// #region settings
/**
 * What a creator can change, in plain words (ADR-020). The platform checks a creator's values
 * against this description, draws the settings form from it, and adds its own settings (the pause
 * between rounds). Every default is `DEFAULT_CONFIG`, so default settings play as before.
 */
export const SETTINGS: SettingsSpec = {
  fields: [
    {
      key: 'roundSec',
      label: 'Round length',
      help: 'How long a round lasts if neither team reaches the win line first.',
      group: 'Rounds',
      type: 'duration',
      min: 30,
      max: 300,
      step: 15,
      display: 'seconds',
      default: 90,
    },
    {
      key: 'winLine',
      label: 'Win line',
      help: 'How far a team must pull the marker to win the round at once.',
      group: 'Rules',
      type: 'number',
      min: 50,
      max: 200,
      step: 10,
      display: 'slider',
      default: 100,
    },
    {
      key: 'pullStrength',
      label: 'Pull strength',
      help: 'How far one pull moves the marker.',
      group: 'Rules',
      type: 'choice',
      display: 'segmented',
      options: [
        { value: 'light', label: 'Light' },
        { value: 'normal', label: 'Normal' },
        { value: 'strong', label: 'Strong' },
      ],
      default: 'normal',
    },
    {
      key: 'helpSmallerTeam',
      label: 'Help the smaller team',
      help: 'Pulls from the smaller team count up to twice as much, so a bigger team does not win by size alone.',
      group: 'Rules',
      type: 'toggle',
      default: true,
    },
    {
      key: 'giftPower',
      label: 'Gifts pull harder',
      help: 'Off: gifts are still thanked on screen, but only chat and website pulls move the marker.',
      group: 'Gifts',
      type: 'toggle',
      default: true,
    },
    {
      key: 'giftRules',
      label: 'What gifts do',
      help: 'Pick which gift does what. A rule for one gift wins over a coin range. Each viewer’s gifts count once every 10 seconds.',
      group: 'Gifts',
      type: 'gifts',
      actions: [...GIFT_ACTIONS],
      default: [...DEFAULT_GIFT_RULES],
    },
    chatCommandsField([
      { id: 'red', label: 'Join the Red crew', words: ['rosu'], args: true },
      { id: 'blue', label: 'Join the Blue crew', words: ['albastru'], args: true },
      { id: 'pull', label: 'Pull the rope', words: ['heave', 'tug', 'trage'], args: true },
    ]),
  ],
};

const PULLS: Record<string, TugOfWarConfig['pull']> = {
  light: { ...DEFAULT_CONFIG.pull, min: 1, max: 2 },
  normal: DEFAULT_CONFIG.pull,
  strong: { ...DEFAULT_CONFIG.pull, min: 2, max: 5 },
};

/** The config of one match, from a creator's checked values (all present, as the platform passes them). */
export function configFromSettings(values: Readonly<SettingValues>): Partial<TugOfWarConfig> {
  const { roundSec, winLine } = values;
  return {
    roundMs: typeof roundSec === 'number' ? roundSec * 1_000 : DEFAULT_CONFIG.roundMs,
    winAt: typeof winLine === 'number' ? winLine : DEFAULT_CONFIG.winAt,
    pull: PULLS[String(values.pullStrength)] ?? DEFAULT_CONFIG.pull,
    underdogMaxBonus: values.helpSmallerTeam === false ? 1 : DEFAULT_CONFIG.underdogMaxBonus,
    gifts: {
      ...DEFAULT_CONFIG.gifts,
      enabled: values.giftPower !== false,
      // Always there when the platform calls; a caller that leaves it out gets the game's own.
      rules: Array.isArray(values.giftRules) ? giftRulesOf(values.giftRules) : DEFAULT_GIFT_RULES,
    },
  };
}
// #endregion settings
