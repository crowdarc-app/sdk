import type { AudienceScript } from '@platform/simulator';

/**
 * What simulated viewers type at Gift Goal: nothing counts but gifts, so they chat like a real
 * LIVE (hello, cheering the creator on). The audience's gifts, likes and follows do the rest.
 */
const LINES = ['hi!', 'you got this', 'let’s go', '🔥🔥', 'push!', 'love this', 'go go go', 'wow'];

export function giftGoalScript(): AudienceScript {
  return {
    join: () => null,
    act: (rng) => rng.pick(LINES),
  };
}
