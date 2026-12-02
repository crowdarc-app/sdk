// #region rng
import { createRng, deriveSeed } from '@platform/game-sdk';

// Inside a game, use ctx.rng: the runtime seeds it per action. Outside (tools, tests,
// simulators), make one from a seed. The same seed always gives the same sequence.
const rng = createRng(2026);
const roll = rng.int(1, 6); // 1..6, both included
const side = rng.pick(['red', 'blue'] as const);
const chance = rng.next(); // [0, 1)

// An independent seed per key: the same (seed, key) is the same seed on every machine.
const perAction = deriveSeed(2026, 'simulator:ext-7-4');
// #endregion rng

export const rngExample = { roll, side, chance, perAction };
