import { GameManifestSchema, programKind } from '@platform/event-contracts';
import type { GameModule } from './types.ts';

/**
 * Validate a game module once, at registration time, and return it frozen.
 * Fails fast with a readable message instead of letting a bad manifest reach a live session:
 * that includes the settings description (`manifest.settings`), every setting named by its key.
 */
export function defineGame<TState>(module: GameModule<TState>): Readonly<GameModule<TState>> {
  const manifest = GameManifestSchema.safeParse(module.manifest);
  if (!manifest.success) {
    const problems = manifest.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid game manifest: ${problems}`);
  }

  for (const fn of ['createInitialState', 'validateAction', 'reduceAction', 'score'] as const) {
    if (typeof module[fn] !== 'function') {
      throw new Error(`Invalid game module "${manifest.data.gameId}": "${fn}" must be a function`);
    }
  }
  for (const fn of ['tick', 'mapEvent', 'publicState', 'round'] as const) {
    if (module[fn] !== undefined && typeof module[fn] !== 'function') {
      throw new Error(`Invalid game module "${manifest.data.gameId}": "${fn}" must be a function`);
    }
  }

  const lobby = module.lobbyActions;
  if (
    lobby !== undefined &&
    (!Array.isArray(lobby) || lobby.some((t) => typeof t !== 'string' || t.length === 0))
  ) {
    throw new Error(
      `Invalid game module "${manifest.data.gameId}": "lobbyActions" must be a list of action types`,
    );
  }

  // An overlay (ADR-035) has no rounds and no lobby: it runs for the whole LIVE.
  if (programKind(manifest.data) === 'overlay') {
    if (module.round !== undefined)
      throw new Error(
        `Invalid overlay "${manifest.data.gameId}": an overlay has no rounds, so it has no "round"`,
      );
    if (lobby !== undefined)
      throw new Error(
        `Invalid overlay "${manifest.data.gameId}": an overlay has no lobby, so it has no "lobbyActions"`,
      );
  }

  return Object.freeze({ ...module, manifest: manifest.data });
}
