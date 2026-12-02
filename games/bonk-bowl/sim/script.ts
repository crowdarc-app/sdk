import type { AudienceScript } from '@platform/simulator';

/**
 * What simulated viewers type in chat: the platform's `Audience` decides who speaks and when, and
 * adds likes, gifts and ordinary chatter on its own. The variety (case, punctuation, a side named)
 * is what real chat looks like, so the command parser is tested against it.
 */
export function bonkBowlScript(options: { teams?: boolean } = {}): AudienceScript {
  return {
    join(rng, viewer) {
      if (options.teams)
        return viewer.team === 'red'
          ? rng.pick(['RED', 'red', 'join red', 'Red!'])
          : rng.pick(['BLUE', 'blue', 'team blue', 'Blue!!']);
      return rng.pick(['JOIN', 'join', 'Join!', 'BONK', 'bonk']);
    },
    act(rng) {
      return rng.pick(['BONK', 'bonk', 'Bonk!', 'bonk bonk', 'JOIN', 'bonk!!!']);
    },
  };
}
