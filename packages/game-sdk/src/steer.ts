import { z } from 'zod';

/**
 * Host steering (ADR-053): continuous input from the creator who plays a game in
 * real time (walk, look, hold a button), as ordinary creator actions.
 *
 * The creator's page samples its controls every frame and sends them in small batches through the
 * control endpoint (`POST /api/v1/sessions/:id/control`). The game's reducer applies the samples to
 * its state in order, so the match stays server-authoritative and a replay of the same actions
 * gives the same result. The page draws its own view ahead of the server by applying the samples
 * it has not seen acknowledged yet to the last state it received (prediction), so walking feels
 * immediate even with network latency.
 *
 * A sample is compact on purpose (it travels ten times a second): `[dtMs, moveX, moveY, yaw,
 * pitch, buttons]`. `moveX` is strafe right, `moveY` forward, both in -1..1; `yaw` and `pitch` are
 * radians in absolute terms (the view direction at the end of the sample); `buttons` is a bit
 * mask the game defines.
 */
export type SteerSample = readonly [
  dtMs: number,
  moveX: number,
  moveY: number,
  yaw: number,
  pitch: number,
  buttons: number,
];

export interface SteerBatch {
  /** Increases by one per batch, from 1. A reducer ignores a batch at or below the last applied. */
  seq: number;
  samples: readonly SteerSample[];
}

/** Bounds on a batch. Every one is checked by {@link steerBatchSchema}. */
export const STEER_LIMITS = Object.freeze({
  /** Samples per batch. */
  maxSamples: 24,
  /** One sample covers at most this long. */
  maxSampleMs: 100,
  /** A batch covers at most this long (the reducer may clamp further to engine time). */
  maxBatchMs: 800,
  /** Yaw is wrapped by the sender to -π..π; a little slack for rounding. */
  maxYaw: 3.2,
  maxPitch: 1.4,
  maxButtons: 0xff,
});

const sample = z.tuple([
  z.int().min(1).max(STEER_LIMITS.maxSampleMs),
  z.number().min(-1).max(1),
  z.number().min(-1).max(1),
  z.number().min(-STEER_LIMITS.maxYaw).max(STEER_LIMITS.maxYaw),
  z.number().min(-STEER_LIMITS.maxPitch).max(STEER_LIMITS.maxPitch),
  z.int().min(0).max(STEER_LIMITS.maxButtons),
]);

/** The parameters of a steering action: validate them in `validateAction` and in `creatorActions`. */
export const steerBatchSchema = z
  .strictObject({
    seq: z.int().min(1).max(Number.MAX_SAFE_INTEGER),
    samples: z.array(sample).min(1).max(STEER_LIMITS.maxSamples),
  })
  .refine((b) => b.samples.reduce((t, s) => t + s[0], 0) <= STEER_LIMITS.maxBatchMs, {
    message: `a batch covers at most ${STEER_LIMITS.maxBatchMs} ms`,
  });

/** Round a number to 3 decimals, as {@link SteerStream} does before sending. */
export const steerRound = (n: number) => Math.round(n * 1000) / 1000;

/** Wrap an angle to -π..π. */
export function wrapAngle(a: number): number {
  const t = Math.PI * 2;
  let r = (a + Math.PI) % t;
  if (r < 0) r += t;
  return r - Math.PI;
}

/** What a page reads from its controls at one moment. */
export interface SteerInput {
  moveX: number;
  moveY: number;
  yaw: number;
  pitch: number;
  buttons: number;
}

export interface SteerStreamOptions {
  /**
   * Send one batch; resolve when the server accepted it, reject when it was refused. The stream
   * keeps at most one batch in flight and merges what accumulates meanwhile into the next one.
   */
  send(batch: SteerBatch): Promise<unknown>;
  /** How often to send while input keeps changing (default 120 ms). */
  intervalMs?: number;
  /** Keep only the newest unsent samples during a stall. Omit for the original unbounded queue. */
  maxQueuedSamples?: number;
  /** Clock in ms (default `performance.now`). */
  now?: () => number;
}

/**
 * The creator page's side of host steering: call {@link sample} every frame with the controls'
 * state, and {@link flush} on a timer (or let `sample` do it). It numbers batches, coalesces idle
 * time (a host standing still sends nothing but one closing sample), and keeps every sample that
 * the state has not acknowledged yet, for prediction: `pending(lastAppliedSeq)`.
 */
export class SteerStream {
  private readonly o: Required<Omit<SteerStreamOptions, 'now'>> & { now: () => number };
  private queue: SteerSample[] = [];
  private sent: { seq: number; samples: readonly SteerSample[] }[] = [];
  private seq = 0;
  private inFlight = false;
  private lastSentAt = -Infinity;
  private last: SteerInput | null = null;
  private failures = 0;

  constructor(o: SteerStreamOptions) {
    if (
      o.maxQueuedSamples !== undefined &&
      (!Number.isSafeInteger(o.maxQueuedSamples) || o.maxQueuedSamples < 1)
    )
      throw new RangeError('Expected a positive sample limit');
    this.o = {
      maxQueuedSamples: o.maxQueuedSamples ?? Infinity,
      send: o.send,
      intervalMs: o.intervalMs ?? 120,
      now:
        o.now ??
        (() =>
          (globalThis as { performance?: { now(): number } }).performance?.now() ?? Date.now()),
    };
  }

  /** The last sequence number handed to `send` (0 before the first). */
  get lastSeq(): number {
    return this.seq;
  }

  /** Batches refused or lost in a row (the page can show a connection warning). */
  get failing(): number {
    return this.failures;
  }

  /**
   * Record `dtMs` of input. Idle time (nothing pressed, view unchanged) is not queued, so a host
   * who stands still costs no requests. Long frames are split into samples of at most 100 ms.
   */
  sample(dtMs: number, input: SteerInput): void {
    const yaw = steerRound(wrapAngle(input.yaw));
    const pitch = steerRound(
      Math.max(-STEER_LIMITS.maxPitch, Math.min(STEER_LIMITS.maxPitch, input.pitch)),
    );
    const mx = steerRound(Math.max(-1, Math.min(1, input.moveX)));
    const my = steerRound(Math.max(-1, Math.min(1, input.moveY)));
    const buttons = input.buttons & STEER_LIMITS.maxButtons;
    const idle =
      mx === 0 &&
      my === 0 &&
      buttons === 0 &&
      this.last !== null &&
      this.last.moveX === 0 &&
      this.last.moveY === 0 &&
      this.last.yaw === yaw &&
      this.last.pitch === pitch &&
      this.last.buttons === 0;
    this.last = { moveX: mx, moveY: my, yaw, pitch, buttons };
    // A quick tap can end before the next send interval. Continue draining the tail
    // while standing still, without queuing synthetic frames or starting a timer.
    if (idle) {
      if (this.queue.length && this.o.now() - this.lastSentAt >= this.o.intervalMs) this.flush();
      return;
    }
    let left = Math.min(
      this.o.maxQueuedSamples * STEER_LIMITS.maxSampleMs,
      Number.isFinite(dtMs) ? Math.max(0, Math.round(dtMs)) : 0,
    );
    while (left > 0) {
      const dt = Math.min(STEER_LIMITS.maxSampleMs, left);
      left -= dt;
      const prev = this.queue.at(-1);
      // Merge with an identical previous sample while it has room: fewer, longer samples.
      if (
        prev &&
        prev[0] + dt <= STEER_LIMITS.maxSampleMs &&
        prev[1] === mx &&
        prev[2] === my &&
        prev[3] === yaw &&
        prev[4] === pitch &&
        prev[5] === buttons
      ) {
        this.queue[this.queue.length - 1] = [prev[0] + dt, mx, my, yaw, pitch, buttons];
      } else this.queue.push([dt, mx, my, yaw, pitch, buttons]);
    }
    if (this.queue.length > this.o.maxQueuedSamples)
      this.queue.splice(0, this.queue.length - this.o.maxQueuedSamples);
    if (this.o.now() - this.lastSentAt >= this.o.intervalMs) this.flush();
  }

  /** Send what is queued now (when nothing is in flight). */
  flush(): void {
    if (this.inFlight || this.queue.length === 0) return;
    const samples: SteerSample[] = [];
    let total = 0;
    while (
      this.queue.length > 0 &&
      samples.length < STEER_LIMITS.maxSamples &&
      total + (this.queue[0] as SteerSample)[0] <= STEER_LIMITS.maxBatchMs
    ) {
      const s = this.queue.shift() as SteerSample;
      total += s[0];
      samples.push(s);
    }
    const batch: SteerBatch = { seq: ++this.seq, samples };
    this.sent.push(batch);
    if (this.sent.length > 64) this.sent.shift();
    this.inFlight = true;
    this.lastSentAt = this.o.now();
    this.o.send(batch).then(
      () => {
        this.failures = 0;
        this.inFlight = false;
        if (this.queue.length > 0 && this.o.now() - this.lastSentAt >= this.o.intervalMs)
          this.flush();
      },
      () => {
        this.failures += 1;
        this.inFlight = false;
        // A refused batch is gone: the server never applied it, so prediction drops it too.
        this.sent = this.sent.filter((b) => b.seq !== batch.seq);
      },
    );
  }

  /**
   * The samples the state has not applied yet, oldest first: batches after `appliedSeq` (the
   * state's own record of the last batch it applied) and what is still queued. Apply them to the
   * received state to draw the predicted view.
   */
  pending(appliedSeq: number): SteerSample[] {
    this.sent = this.sent.filter((b) => b.seq > appliedSeq);
    return [...this.sent.flatMap((b) => b.samples), ...this.queue];
  }

  /** Forget everything (a new round, a new match). Pass the last acknowledged sequence on reconnect. Sequence numbers keep increasing. */
  reset(appliedSeq = 0): void {
    if (
      !Number.isSafeInteger(appliedSeq) ||
      appliedSeq < 0 ||
      appliedSeq >= Number.MAX_SAFE_INTEGER
    )
      throw new RangeError('Expected a valid acknowledged steering sequence');
    this.seq = Math.max(this.seq, appliedSeq);
    this.queue = [];
    this.sent = [];
    this.last = null;
  }
}

/** Standard controls for first-person games. Other steering games keep their own button layout. */
export const FirstPersonButton = Object.freeze({
  primary: 1,
  jump: 2,
  sprint: 4,
  crouch: 8,
  dash: 16,
  ability: 32,
  interact: 64,
  cycle: 128,
});

const bindings = new Map<string, number>([
  ['Mouse0', FirstPersonButton.primary],
  ['Space', FirstPersonButton.jump],
  ['ShiftLeft', FirstPersonButton.sprint],
  ['ShiftRight', FirstPersonButton.sprint],
  ['ControlLeft', FirstPersonButton.crouch],
  ['KeyC', FirstPersonButton.crouch],
  ['KeyQ', FirstPersonButton.dash],
  ['KeyF', FirstPersonButton.ability],
  ['KeyE', FirstPersonButton.interact],
  ['KeyR', FirstPersonButton.cycle],
  ['KeyW', 0],
  ['KeyS', 0],
  ['KeyA', 0],
  ['KeyD', 0],
]);

/**
 * DOM-independent input for a host looking down negative Z at yaw 0. Call key() on
 * transitions, look() with relative mouse motion, and read() once per animation frame.
 * Short button taps survive until the next read even if released between frames.
 */
export class FirstPersonInput {
  private readonly held = new Set<string>();
  private taps = 0;
  private yaw = 0;
  private pitch = 0;

  /** Drop held controls on blur or pointer unlock. Pass authoritative angles on respawn. */
  reset(yaw = this.yaw, pitch = this.pitch): void {
    this.held.clear();
    this.taps = 0;
    this.yaw = wrapAngle(yaw);
    this.pitch = Math.max(-STEER_LIMITS.maxPitch, Math.min(STEER_LIMITS.maxPitch, pitch));
  }

  /** KeyboardEvent.code or Mouse0. Returns false for unbound inputs. */
  key(code: string, down: boolean): boolean {
    const bit = bindings.get(code);
    if (bit === undefined) return false;
    if (down) {
      if (!this.held.has(code)) this.taps |= bit;
      this.held.add(code);
    } else this.held.delete(code);
    return true;
  }

  /** Right turns toward positive X. Up increases pitch. */
  look(dx: number, dy: number, radiansPerPixel = 0.0024): void {
    this.yaw = wrapAngle(this.yaw + dx * radiansPerPixel);
    this.pitch = Math.max(
      -STEER_LIMITS.maxPitch,
      Math.min(STEER_LIMITS.maxPitch, this.pitch - dy * radiansPerPixel),
    );
  }

  read(): SteerInput {
    let buttons = this.taps;
    this.taps = 0;
    for (const code of this.held) buttons |= bindings.get(code) ?? 0;
    const axis = (pos: string, neg: string) =>
      Number(this.held.has(pos)) - Number(this.held.has(neg));
    const x = axis('KeyD', 'KeyA');
    const y = axis('KeyW', 'KeyS');
    const length = Math.max(1, Math.hypot(x, y));
    return { moveX: x / length, moveY: y / length, yaw: this.yaw, pitch: this.pitch, buttons };
  }
}
