/** Retry a transient transport failure once. Validation, rights and budgets stay outside. */
export async function fetchVisual<T>(read: () => Promise<T>, disposed: () => boolean): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (disposed()) throw error;
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (disposed()) throw error;
    return read();
  }
}

/**
 * Constructors often bind textures just once. Give the requested art time to arrive before
 * building the scene. If a stalled request forces a provisional mount, refresh the view once
 * after the remaining visuals arrive. The match and its connection keep running throughout.
 */
export async function waitForVisuals(
  jobs: Promise<void>[],
  version: () => number,
  options: { timeoutMs?: number; onLateArt?: () => void },
): Promise<void> {
  const finished = Promise.all(jobs);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const ready = await Promise.race([
      finished.then(() => true),
      new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), options.timeoutMs ?? 10_000);
      }),
    ]);
    if (!ready && options.onLateArt) {
      const initial = version();
      void finished.then(() => {
        if (version() > initial) options.onLateArt?.();
      });
    }
  } finally {
    clearTimeout(timer);
  }
}
