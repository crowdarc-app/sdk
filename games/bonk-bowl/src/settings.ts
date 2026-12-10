import type { SettingsSpec, SettingValues } from '@platform/event-contracts';
import { chatCommandsField } from '@platform/event-contracts';
import { competitionFormatOf, competitionSetting, giftRulesOf } from '@platform/game-sdk';
import { type BonkBowlConfig, DEFAULT_CONFIG } from './config.ts';
import { DEFAULT_GIFT_RULES, GIFT_ACTIONS } from './gifts.ts';

/**
 * What a creator can change, in plain words (ADR-020). The platform checks a creator's values
 * against this description, draws the settings form from it and adds its own settings (the pause
 * between rounds). Every default is `DEFAULT_CONFIG`.
 */
export const SETTINGS: SettingsSpec = {
  fields: [
    {
      key: 'roundSec',
      label: 'Round length',
      help: 'How long a round lasts at most. The ring starts to shrink a little after halfway.',
      group: 'Rounds',
      type: 'duration',
      min: 60,
      max: 120,
      step: 15,
      display: 'seconds',
      default: 90,
    },
    competitionSetting({
      group: 'Rules',
      soloHelp: 'The last fighter standing wins the round and a crown.',
      teamsHelp: 'Viewers type RED or BLUE to pick a side. The last team standing wins.',
    }),
    {
      key: 'bossEvery',
      label: 'Boss rounds',
      help: 'In a boss round everyone teams up against one big boss instead of each other.',
      group: 'Rules',
      type: 'choice',
      display: 'segmented',
      options: [
        { value: 'off', label: 'Never' },
        { value: '3', label: 'Every 3rd round' },
        { value: '5', label: 'Every 5th round' },
      ],
      default: '5',
    },
    {
      key: 'joinWord',
      label: 'Word to join',
      help: 'Viewers type this in the chat to drop into the ring. JOIN and BONK always work too.',
      group: 'Rules',
      type: 'text',
      placeholder: 'JOIN',
      default: 'JOIN',
    },
    {
      key: 'ringSize',
      label: 'Fighters in the ring at once',
      help: 'Everyone else waits for a spot and drops in when someone is bonked out.',
      group: 'Rules',
      type: 'choice',
      display: 'segmented',
      options: [
        { value: 'small', label: '24' },
        { value: 'normal', label: '40' },
        { value: 'big', label: '60' },
      ],
      default: 'normal',
    },
    {
      key: 'houseFighters',
      label: 'House fighters',
      help: 'Computer fighters fill the ring when few viewers play, so it is never empty. They never win a round.',
      group: 'Rules',
      type: 'toggle',
      default: true,
    },
    {
      key: 'rejoin',
      label: 'Back in after a bonk',
      help: 'Bonked-out viewers can type the word again to drop back in, until the ring starts to shrink.',
      group: 'Rules',
      type: 'toggle',
      default: true,
    },
    {
      key: 'giftPower',
      label: 'Gift powers',
      help: 'Off: gifts are still thanked on screen, but change nothing in the fight.',
      group: 'Gifts and likes',
      type: 'toggle',
      default: true,
    },
    {
      key: 'giftRules',
      label: 'What gifts do',
      help: 'Pick which gift does what, by its name or by the coins one gift is worth. A rule for one gift wins over a coin range.',
      group: 'Gifts and likes',
      type: 'gifts',
      actions: [...GIFT_ACTIONS],
      default: [...DEFAULT_GIFT_RULES],
    },
    {
      key: 'likeHeal',
      label: 'Like to join and heal',
      help: 'One like joins the ring. Once inside, likes restore a little health every few seconds.',
      group: 'Gifts and likes',
      type: 'toggle',
      default: true,
    },
    chatCommandsField([
      { id: 'join', label: 'Drop in', words: ['intra'], args: true },
      { id: 'bonk', label: 'Bonk a rival', args: true },
      { id: 'red', label: 'Join the Red crew', words: ['rosu'], args: true },
      { id: 'blue', label: 'Join the Blue crew', words: ['albastru'], args: true },
    ]),
  ],
  presets: [
    {
      id: 'arena-attacks',
      label: 'Arena attacks',
      help: 'Like to join. Gifts worth 1–99 coins trigger a power dash. Larger gifts trigger a shockwave.',
      values: {
        likeHeal: true,
        giftPower: true,
        giftRules: [
          { when: { coinsFrom: 1, coinsTo: 99 }, do: 'dash' },
          { when: { coinsFrom: 100 }, do: 'shockwave' },
        ],
      },
    },
    {
      id: 'quick',
      label: 'Quick rounds',
      help: 'One-minute rounds in a smaller ring.',
      values: { roundSec: 60, ringSize: 'small' },
    },
    {
      id: 'teams',
      label: 'Team battle',
      help: 'Red against Blue, with a boss every 3rd round.',
      values: { mode: 'teams', bossEvery: '3' },
    },
    {
      id: 'big-live',
      label: 'Big LIVE',
      help: 'The biggest ring, and bigger gifts for the strongest powers.',
      values: {
        ringSize: 'big',
        giftRules: [
          { when: { coinsFrom: 1, coinsTo: 99 }, do: 'shield' },
          { when: { coinsFrom: 100, coinsTo: 999 }, do: 'grow' },
          { when: { coinsFrom: 1_000 }, do: 'shockwave' },
        ],
      },
    },
  ],
};

const RING: Record<string, { ringCap: number; houseMin: number }> = {
  small: { ringCap: 24, houseMin: 8 },
  normal: { ringCap: 40, houseMin: 10 },
  big: { ringCap: 60, houseMin: 12 },
};

/**
 * The extra join word from a creator's text: its first word, upper case, letters and digits only,
 * 2 to 16 characters. Anything else (or a built-in word) is no extra word.
 */
export function joinWordOf(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  const first =
    text
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, ' ')
      .trim()
      .split(' ')[0] ?? '';
  if (first.length < 2 || first.length > 16) return null;
  return ['JOIN', 'BONK', 'RED', 'BLUE', 'TEAM'].includes(first) ? null : first;
}

/** The config of one match, from a creator's checked values (all present, as the platform passes them). */
export function configFromSettings(values: Readonly<SettingValues>): Partial<BonkBowlConfig> {
  const { roundSec } = values;
  const ring = RING[String(values.ringSize)] ?? RING.normal;
  const bossEvery = Number(values.bossEvery);
  return {
    roundMs: typeof roundSec === 'number' ? roundSec * 1_000 : DEFAULT_CONFIG.roundMs,
    bossEvery: Number.isInteger(bossEvery) && bossEvery > 0 ? bossEvery : 0,
    mode: competitionFormatOf(values),
    joinWord: joinWordOf(values.joinWord),
    ringCap: ring?.ringCap ?? DEFAULT_CONFIG.ringCap,
    houseMin: values.houseFighters === false ? 0 : (ring?.houseMin ?? DEFAULT_CONFIG.houseMin),
    rejoin: { ...DEFAULT_CONFIG.rejoin, enabled: values.rejoin !== false },
    likes: { ...DEFAULT_CONFIG.likes, enabled: values.likeHeal !== false },
    gifts: {
      ...DEFAULT_CONFIG.gifts,
      enabled: values.giftPower !== false,
      // Checked by the platform against `GIFT_ACTIONS`; the reducer checks each power again.
      rules: Array.isArray(values.giftRules) ? giftRulesOf(values.giftRules) : DEFAULT_GIFT_RULES,
    },
  };
}
