// #region chat-commands
import {
  activeCommands,
  chatCommandsField,
  matchCommand,
  type SettingsSpec,
} from '@platform/event-contracts';

const commands = chatCommandsField(
  [
    { id: 'join', label: 'Join the race', words: ['intra'] },
    { id: 'pump', label: 'Pump the sled', words: ['pompa'] },
    { id: 'attack', label: 'Attack a region', args: true },
  ],
  { pump: 'go' }, // the default word, when it is not the id
);

export const SETTINGS: SettingsSpec = {
  fields: [
    // …the game's own settings…
    commands,
  ],
};

// What the platform does with a comment before `mapEvent` sees it (`withCommand`):
const table = activeCommands(commands.commands, commands.default, { pump: 'zoom' });
matchCommand(table, 'Zoom!!')?.id; // 'pump': the creator's word
matchCommand(table, 'go')?.id; // 'pump': the default keeps working
matchCommand(table, 'Pompă')?.id; // 'pump': accents do not count
matchCommand(table, 'jion pls')?.id; // 'join': one typo, first word
// #endregion chat-commands
