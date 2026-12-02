import type { AudienceScript } from '@platform/simulator';

// #region script
/**
 * What simulated viewers type in chat: the platform's `Audience` decides who speaks and when, and
 * adds likes, gifts and ordinary chatter on its own. The variety (case, punctuation, synonyms) is
 * what real chat looks like, so the command parser is tested against it.
 */
export function tugOfWarScript(options: { skipJoin?: number } = {}): AudienceScript {
  const skipJoin = options.skipJoin ?? 0.25;
  return {
    join(rng, viewer) {
      // Some viewers never pick a team and just start pulling (they are auto-joined).
      if (rng.next() < skipJoin) return null;
      return viewer.team === 'red'
        ? rng.pick(['RED', 'red', 'join red', 'Red!'])
        : rng.pick(['BLUE', 'blue', 'team blue', 'Blue!!']);
    },
    act(rng) {
      return rng.pick(['PULL', 'pull', 'Pull!', 'pull pull', 'HEAVE', 'tug']);
    },
  };
}
// #endregion script
