// #region replica
import { applyPatch, type ServerMessage } from '@platform/event-contracts';

/**
 * What every client (website, overlay, Mobile LIVE) does with the stream: start from a snapshot,
 * apply each delta whose `previousVersion` is the version it holds, and ask for a fresh snapshot
 * on any gap. `@platform/realtime-client` does exactly this in the browser.
 */
export function createReplica() {
  let state: Record<string, unknown> | null = null;
  let version = -1;
  let needsResync = false;

  return {
    receive(message: ServerMessage) {
      if (message.type === 'session.snapshot') {
        state = message.state as Record<string, unknown>;
        version = message.version;
        needsResync = false;
      } else if (message.type === 'state.delta') {
        if (state === null || message.previousVersion !== version) {
          needsResync = true; // a missed delta: never guess, ask for a snapshot
          return;
        }
        state = applyPatch(state, message.changes);
        version = message.version;
      }
    },
    get state() {
      return state;
    },
    get version() {
      return version;
    },
    get needsResync() {
      return needsResync;
    },
  };
}
// #endregion replica
