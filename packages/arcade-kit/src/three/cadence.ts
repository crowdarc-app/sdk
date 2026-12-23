/** Decide when to draw without changing the elapsed time reported to a game. */
export class StageCadence {
  private last = Number.NaN;
  private next = Number.NaN;
  private rate = 0;

  reset() {
    this.last = Number.NaN;
  }

  /** Return milliseconds since the last draw, or zero to skip an early callback. */
  interval(now: number, target: number, max: number): number {
    const step = 1000 / target;
    if (Number.isNaN(this.last)) {
      this.last = now - 1000 / 60;
      this.next = now;
    } else if (target !== this.rate) {
      this.next = this.last + step;
    }
    this.rate = target;
    const elapsed = now - this.last;
    if (elapsed <= 0) return 0;

    // A reduced target is a soft budget. Follow a nearby display rate (e.g. 32 Hz
    // for a 30 Hz budget) instead of discarding frames the stream could use.
    // Always respect the configured ceiling, including an explicit 30 fps cap.
    const nearBudget = target < max && elapsed >= step * 0.9 && elapsed >= 1000 / max;
    if (!nearBudget && now + 2 < this.next) return 0;

    // Carry fractional display ticks across draws. A long stall or an early
    // soft-budget draw starts a fresh period, never a burst of catch-up draws.
    const rebase = (nearBudget && now < this.next) || now - this.next >= step;
    this.next = (rebase ? now : this.next) + step;
    this.last = now;
    return elapsed;
  }
}
