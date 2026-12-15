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

  const saves = module.viewerProgress;
  if (saves !== undefined) {
    if (
      typeof saves?.world !== 'string' ||
      saves.world.length > 48 ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(saves.world) ||
      typeof saves.entries !== 'function'
    )
      throw new Error('viewerProgress requires a world slug (1–48 characters) and entries(state)');
    if (!module.publicState) throw new Error('viewerProgress requires a publicState projection');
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

  if (manifest.data.capabilities.includes('viewer-race')) {
    const { hasRaceEntry, tick, round } = module;
    if (typeof hasRaceEntry !== 'function' || !round || !tick)
      throw new Error('A viewer-race requires hasRaceEntry, round and tick');
    // Keep an empty lobby inert, even if a game tries to launch from a timer.
    return Object.freeze({
      ...module,
      manifest: manifest.data,
      tick: (ctx: Parameters<typeof tick>[0]) =>
        round(ctx.state).phase === 'waiting' && !hasRaceEntry(ctx.state)
          ? { state: ctx.state }
          : tick(ctx),
    });
  }
  return Object.freeze({ ...module, manifest: manifest.data });
}
