// #region audience
import { Audience, type AudienceScript, withDuplicates, withReordering } from '@platform/simulator';

// Your script says what viewers type; the Audience decides who speaks, when, and adds likes,
// gifts (with streaks) and ordinary chatter on its own.
const script: AudienceScript = {
  join: (rng, viewer) => (rng.next() < 0.2 ? null : viewer.team.toUpperCase()),
  act: (rng) => rng.pick(['pull', 'PULL!', 'heave']),
};
const audience = new Audience({
  seed: 7,
  sessionId: 's1',
  viewers: 200,
  script,
  eventsPerSecond: 20,
});

const start = Date.UTC(2026, 10, 17, 18, 0, 0);
const firstSecond = audience.between(start, start + 1_000); // about 20 events, in time order
const spike = audience.burst(300, start + 1_000); // 300 events at once
const streak = audience.gift(start + 2_000, 1, 5); // a 1-coin gift sent 5 times: 5 updates,
//                                                     only the last has streakEnd: true
const big = audience.gift(start + 3_000, 15_000); // one 15,000-coin gift: a single event

// Chaos, as real providers deliver: 5% sent twice, neighbours swapped within 3 places.
const noisy = withReordering(withDuplicates(firstSecond, 0.05, 1), 3, 2);
// #endregion audience

export const audienceExample = { firstSecond, spike, streak, big, noisy, audience };
