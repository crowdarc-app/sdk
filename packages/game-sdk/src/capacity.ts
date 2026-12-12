import type { NumberSetting, SettingValues } from '@platform/event-contracts';

type Range = Pick<NumberSetting, 'min' | 'max' | 'default'>;

/**
 * Two independent creator settings. Pass the first value to admission only and the
 * second to the public view only. Keep actual scores and winner selection over all players.
 * Neither setting depends on a device or graphics profile.
 */
export function playerCapacity(simulation: Range, visible: Range) {
  function field(key: string, range: Range, label: string, help: string): NumberSetting {
    const { min, max, default: value } = range;
    if (![min, max, value].every(Number.isSafeInteger) || min < 1 || min > value || value > max)
      throw new RangeError(`Invalid ${key} range`);
    return {
      key,
      min,
      max,
      default: value,
      step: 1,
      display: 'slider',
      type: 'number',
      label,
      help,
      group: 'Players',
    };
  }
  const admission = field(
    'simulationCapacity',
    simulation,
    'Player limit',
    'How many viewers can join a round. Once full, new players can try again next round.',
  );
  const screen = field(
    'visibleCapacity',
    visible,
    'Players on screen',
    'How many players appear in the action at once. Everyone who joins can score and win.',
  );
  function read(setting: NumberSetting, values: Readonly<SettingValues>) {
    const n = values[setting.key];
    return typeof n === 'number' && Number.isSafeInteger(n) && n >= setting.min && n <= setting.max
      ? n
      : setting.default;
  }
  return {
    fields: [admission, screen],
    resolve(values: Readonly<SettingValues> = {}) {
      return { simulation: read(admission, values), visible: read(screen, values) };
    },
  };
}
