// #region sample-host
import { FirstPersonInput, type SteerBatch, SteerStream } from '@platform/game-sdk';

export function controller(send: (batch: SteerBatch) => Promise<unknown>) {
  const input = new FirstPersonInput();
  const stream = new SteerStream({ send, maxQueuedSamples: 24 });

  return {
    input,
    frame(dtMs: number) {
      stream.sample(dtMs, input.read());
    },
    pending(seq: number) {
      return stream.pending(seq);
    },
    reconnect(seq: number, yaw: number, pitch: number) {
      stream.reset(seq);
      input.reset(yaw, pitch);
    },
  };
}
// #endregion sample-host
