import { afterEach, describe, expect, it, vi } from 'vitest';
import { AvatarStore, avatarPlan, PhotoRetry, safePhotoUrl } from './avatar.ts';
import { beatAt, looseWindowMs, windowAt } from './beat.ts';
import { Camera, Shake } from './camera.ts';
import { CardQueue } from './cards.ts';
import { budgetsFor, FpsGovernor, resolutionFor, TextureBudget } from './governor.ts';
import { allowedParticles, allowedZoom, CALM_MOTION, FULL_MOTION, motionFor } from './motion.ts';
import { Pool } from './pool.ts';
import {
  localHostFrame,
  predictedHost,
  provideHostPrediction,
  provideLocalHost,
} from './three/module.ts';
import { GIFT_REACTIONS, giftLevel, levelOfTier } from './tiers.ts';

const actor = (
  id: string,
  avatar?: { kind: 'url'; url: string } | { kind: 'generated'; seed: string },
) => ({ actorId: id, ...(avatar && { avatar }) }) as const;

describe('gift tiers', () => {
  it('maps the platform tiers (1, 10, 100+ coins) to small, medium and big', () => {
    expect([1, 2, 3, 4, 5].map(levelOfTier)).toEqual(['small', 'medium', 'big', 'big', 'big']);
  });

  it('reads an effect: its tier, else coins in its payload, else small', () => {
    expect(giftLevel({ via: 'gift', giftTier: 2 })).toBe('medium');
    expect(giftLevel({ via: 'gift', payload: { coins: 150 } })).toBe('big');
    expect(giftLevel({ via: 'gift', payload: { coinValue: 12 } })).toBe('medium');
    expect(giftLevel({ via: 'gift' })).toBe('small');
    expect(giftLevel({ via: 'comment', giftTier: 5 })).toBeNull();
  });

  it('grows with the level', () => {
    const { small, medium, big } = GIFT_REACTIONS;
    expect(small.particles < medium.particles && medium.particles < big.particles).toBe(true);
    expect(small.shake).toBe(0);
    expect(big.confetti && !medium.confetti).toBe(true);
  });
});

describe('calm mode', () => {
  it('has no shake, flash, zoom, slow motion, confetti, pulsing or gift cards', () => {
    const m = motionFor({ calm: true });
    expect(m).toBe(CALM_MOTION);
    expect([m.shake, m.flash, m.zoom]).toEqual([0, 0, 0]);
    expect([m.slowMo, m.confetti, m.pulse, m.bob, m.giftCards]).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(m.ease).toBeGreaterThan(1);
    expect(allowedZoom(1.3, m)).toBe(1);
    expect(allowedParticles(90, m)).toBeLessThan(20);
  });

  it('wins over reduced motion; reduced motion alone keeps the cards', () => {
    expect(motionFor({ calm: true, reducedMotion: true })).toBe(CALM_MOTION);
    const reduced = motionFor({ calm: false, reducedMotion: true });
    expect([reduced.shake, reduced.flash, reduced.giftCards]).toEqual([0, 0, true]);
    expect(motionFor({ calm: false })).toBe(FULL_MOTION);
  });

  it('the camera never punches in and the screen never shakes', () => {
    const camera = new Camera({ x: 540, y: 960 });
    camera.punch(300, 400, 1.3, 2_000, CALM_MOTION);
    const view = camera.update(500, CALM_MOTION);
    expect(view.zoom).toBe(1);
    const shake = new Shake();
    shake.add(1, CALM_MOTION);
    expect(shake.update(16, CALM_MOTION)).toEqual({ x: 0, y: 0, angle: 0 });
  });
});

describe('camera', () => {
  it('punches in on a point with easing, holds, then eases back home', () => {
    const camera = new Camera({ x: 540, y: 960 });
    camera.punch(300, 500, 1.2, 1_000, FULL_MOTION);
    const early = camera.update(50, FULL_MOTION);
    expect(early.zoom).toBeGreaterThan(1);
    expect(early.zoom).toBeLessThan(1.2);
    let v = early;
    for (let i = 0; i < 40; i++) v = camera.update(20, FULL_MOTION);
    expect(v.zoom).toBeCloseTo(1.2, 1);
    expect(v.x).toBeLessThan(320);
    for (let i = 0; i < 100; i++) v = camera.update(20, FULL_MOTION);
    expect(v.zoom).toBeCloseTo(1, 2);
    expect(v.x).toBeCloseTo(540, 0);
  });

  it('never shows past the edges of the world when it zooms in near one', () => {
    const camera = new Camera({ x: 540, y: 960 });
    camera.setBounds(1080, 1920);
    camera.punch(0, 0, 1.2, 1_000, FULL_MOTION);
    let v = camera.update(16, FULL_MOTION);
    for (let i = 0; i < 40; i++) v = camera.update(20, FULL_MOTION);
    const halfW = 1080 / (2 * v.zoom);
    const halfH = 1920 / (2 * v.zoom);
    expect(v.x - halfW).toBeGreaterThanOrEqual(0);
    expect(v.y - halfH).toBeGreaterThanOrEqual(0);
    expect(v.x).toBeCloseTo(halfW, 3);
  });

  it('scrolls through a world taller than the screen, and stops at its ends', () => {
    const camera = new Camera({ x: 540, y: 960 });
    camera.setView(1080, 1920);
    camera.setBounds(1080, 8_000);
    camera.follow(540, 5_000);
    let v = camera.update(16, FULL_MOTION);
    for (let i = 0; i < 200; i++) v = camera.update(20, FULL_MOTION);
    expect(v.y).toBeCloseTo(5_000, 0);
    camera.follow(540, 7_900);
    for (let i = 0; i < 200; i++) v = camera.update(20, FULL_MOTION);
    expect(v.y).toBeCloseTo(8_000 - 960, 0);
  });

  it('shake wears off', () => {
    const shake = new Shake();
    shake.add(0.8, FULL_MOTION);
    const first = shake.update(16, FULL_MOTION);
    expect(Math.abs(first.x) + Math.abs(first.y)).toBeGreaterThan(0);
    for (let i = 0; i < 120; i++) shake.update(16, FULL_MOTION);
    expect(shake.level).toBe(0);
  });
});

describe('pooling', () => {
  it('reuses released objects and caps how many are live', () => {
    let made = 0;
    const reset = vi.fn();
    const pool = new Pool(() => ({ n: ++made }), reset, 3);
    const a = pool.acquire();
    const b = pool.acquire();
    const c = pool.acquire();
    expect(pool.acquire()).toBeNull();
    if (!a || !b || !c) throw new Error('pool');
    pool.release(b);
    expect(reset).toHaveBeenCalledWith(b);
    expect(pool.acquire()).toBe(b);
    expect(pool.created).toBe(3);
    pool.release(b);
    pool.release(b);
    expect(pool.idle).toBe(1);
  });

  it('keeps only `keep` idle objects and disposes the rest', () => {
    const dispose = vi.fn();
    const pool = new Pool(() => ({}), undefined, 10, 1, dispose);
    const items = [pool.acquire(), pool.acquire(), pool.acquire()];
    for (const i of items) if (i) pool.release(i);
    expect(pool.idle).toBe(1);
    expect(dispose).toHaveBeenCalledTimes(2);
  });

  it('hundreds of tokens over a long match create only as many as were on screen at once', () => {
    const pool = new Pool(() => ({}), undefined, 400);
    const live: object[] = [];
    for (let frame = 0; frame < 2_000; frame++) {
      const t = pool.acquire();
      if (t) live.push(t);
      if (live.length > 300) pool.release(live.shift() as object);
    }
    expect(pool.created).toBeLessThanOrEqual(301);
    expect(pool.inUse).toBe(300);
  });
});

describe('frame-rate governor', () => {
  const run = (g: FpsGovernor, ms: number, interval: number, work: number, start: number) => {
    let t = start;
    while (t < start + ms) {
      t += interval;
      g.sample(interval, work, t);
    }
    return t;
  };

  it('stays at 60 while frames are cheap', () => {
    const g = new FpsGovernor();
    run(g, 10_000, 16.7, 4, 0);
    expect(g.target).toBe(60);
  });

  it('drops to 30 when frames take too long, and comes back once they are cheap', () => {
    const g = new FpsGovernor();
    let t = run(g, 3_000, 24, 18, 0);
    expect(g.target).toBe(30);
    // At 30 the interval is ~33 ms by design: that alone never counts as slow.
    t = run(g, 10_000, 33.3, 5, t);
    expect(g.target).toBe(30);
    // Once it goes up, frames come every 16.7 ms again.
    while (g.target === 30 && t < 60_000) {
      t += 33.3;
      g.sample(33.3, 4, t);
    }
    expect(g.target).toBe(60);
    run(g, 10_000, 16.7, 4, t);
    expect(g.target).toBe(60);
  });

  it('backs off when the source holds frames to 30 whatever the page does (OBS at 30 fps)', () => {
    const g = new FpsGovernor();
    const ups: number[] = [];
    let t = 0;
    let last = g.target;
    while (t < 300_000) {
      t += 33.3;
      g.sample(33.3, 3, t);
      if (g.target !== last && g.target === 60) ups.push(t);
      last = g.target;
    }
    // Tries at ~22 s, then 40 s, 80 s, 160 s later: a handful of tries in five minutes, not 13.
    expect(ups.length).toBeLessThanOrEqual(4);
  });

  it('does not go back up while the work still would not fit 60', () => {
    const g = new FpsGovernor();
    const t = run(g, 3_000, 30, 20, 0);
    run(g, 60_000, 33.3, 12, t);
    expect(g.target).toBe(30);
  });

  it('a capped page (fps=30) never runs faster, and a paused tab is not a slow frame', () => {
    const capped = new FpsGovernor({ max: 30 });
    run(capped, 30_000, 33.3, 2, 0);
    expect(capped.target).toBe(30);
    const g = new FpsGovernor();
    g.sample(5_000, 1, 5_000);
    run(g, 3_000, 16.7, 3, 5_000);
    expect(g.target).toBe(60);
  });

  it('draws only the device pixels the frame covers, capped', () => {
    // A 1080-wide frame on a 390 px phone at 3x: ~1.08, not 3.
    expect(resolutionFor(390 / 1080, 3)).toBeCloseTo(1.1, 1);
    expect(resolutionFor(1, 1)).toBe(1);
    expect(resolutionFor(1, 3)).toBe(2);
    expect(resolutionFor(1, 3, 1.5)).toBe(1.5);
    expect(resolutionFor(0.1, 1)).toBe(0.25);
  });

  it('keeps textures within the budget', () => {
    const budget = new TextureBudget(1_000);
    expect(budget.take('a', 600)).toBe(true);
    expect(budget.take('b', 600)).toBe(false);
    expect(budget.take('a', 700)).toBe(true);
    budget.give('a');
    expect(budget.take('b', 600)).toBe(true);
    expect(budget.used).toBe(600);
    expect(budgetsFor('phone').textureBytes).toBeLessThan(budgetsFor('desktop').textureBytes);
  });
});

describe('avatars', () => {
  afterEach(() => vi.useRealTimers());

  it('uses a photo only from our avatar proxy, and only when photos are on', () => {
    const url = '/api/v1/avatars/AbCdEfGhIjKlMnOpQrSt_-';
    expect(avatarPlan(actor('a', { kind: 'url', url }), true)).toEqual({
      kind: 'photo',
      url,
      seed: 'a',
    });
    expect(avatarPlan(actor('a', { kind: 'url', url }), false)).toEqual({
      kind: 'generated',
      seed: 'a',
    });
    expect(avatarPlan(actor('a', { kind: 'generated', seed: 's1' }), true)).toEqual({
      kind: 'generated',
      seed: 's1',
    });
    expect(avatarPlan(actor('a'), true)).toEqual({ kind: 'generated', seed: 'a' });
    // A provider's own link is never loaded by a page (the server replaces it with the proxy's).
    expect(
      avatarPlan(actor('a', { kind: 'url', url: 'https://p16.tiktokcdn.com/a.jpeg' }), true),
    ).toEqual({ kind: 'generated', seed: 'a' });
    expect(safePhotoUrl(url)).toBe(url);
    expect(safePhotoUrl('http://example.com/a.png')).toBeNull();
    expect(safePhotoUrl('https://user:pw@example.com/a.png')).toBeNull();
    expect(safePhotoUrl('javascript:alert(1)')).toBeNull();
    expect(safePhotoUrl('//evil.example/api/v1/avatars/AbCdEfGhIjKlMnOpQrSt_-')).toBeNull();
    expect(safePhotoUrl('/api/v1/avatars/AbCdEfGhIjKlMnOpQrSt_-/../../x')).toBeNull();
  });

  const store = (photo: (url: string, signal: AbortSignal) => Promise<string>, o = {}) =>
    new AvatarStore<string>({ generated: (seed) => `gen:${seed}`, photo, ...o });
  /** A proxy path with a key made from a name (22 characters). */
  const proxied = (name: string) => `/api/v1/avatars/${`${name}${'x'.repeat(22)}`.slice(0, 22)}`;

  it('asks a busy proxy again later, a few times, then keeps the generated avatar', async () => {
    vi.useFakeTimers();
    let busy = 2;
    const load = vi.fn(async () => {
      if (busy-- > 0) throw new PhotoRetry(2_000);
      return 'photo:a';
    });
    const s = store(load);
    const a = actor('a', { kind: 'url', url: proxied('a') });
    expect(s.get(a)).toBe('gen:a');
    await vi.advanceTimersByTimeAsync(10);
    // Tokens look their avatar up every second: that must not ask again before the wait is over.
    for (let i = 0; i < 5; i++) s.get(a);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_100);
    expect(load).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2_100);
    expect(s.get(a)).toBe('photo:a');

    const never = vi.fn(async () => {
      throw new PhotoRetry(1_000);
    });
    const t = store(never);
    const b = actor('b', { kind: 'url', url: proxied('b') });
    t.get(b);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(never).toHaveBeenCalledTimes(4);
    expect(t.stats.failed).toBe(1);
    expect(t.get(b)).toBe('gen:b');
  });

  it('shows the generated avatar until the photo arrives, then the photo', async () => {
    let resolve: (v: string) => void = () => {};
    const s = store(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const a = actor('a', { kind: 'url', url: proxied('a') });
    expect(s.get(a)).toBe('gen:a');
    expect(s.hasPhoto(a)).toBe(false);
    const before = s.version;
    resolve('photo:a');
    await Promise.resolve();
    await Promise.resolve();
    expect(s.get(a)).toBe('photo:a');
    expect(s.version).toBe(before + 1);
  });

  it('falls back to the generated avatar for good when a photo fails or times out', async () => {
    vi.useFakeTimers();
    const photo = vi.fn((url: string, signal: AbortSignal) =>
      url.includes('bad')
        ? Promise.reject(new Error('CORS'))
        : new Promise<string>((_, reject) =>
            signal.addEventListener('abort', () => reject(new Error('timeout'))),
          ),
    );
    const s = store(photo, { timeoutMs: 1_000 });
    const bad = actor('b', { kind: 'url', url: proxied('bad') });
    const slow = actor('c', { kind: 'url', url: proxied('slow') });
    expect(s.get(bad)).toBe('gen:b');
    expect(s.get(slow)).toBe('gen:c');
    await vi.advanceTimersByTimeAsync(1_500);
    expect(s.get(bad)).toBe('gen:b');
    expect(s.get(slow)).toBe('gen:c');
    expect(s.stats.failed).toBe(2);
    // Never asked again on this page.
    expect(photo).toHaveBeenCalledTimes(2);
  });

  it('loads a few photos at a time and keeps a fixed number of pictures', async () => {
    let inFlight = 0;
    let most = 0;
    const disposed: string[] = [];
    const s = new AvatarStore<string>({
      generated: (seed) => `gen:${seed}`,
      photo: async (url) => {
        inFlight += 1;
        most = Math.max(most, inFlight);
        await new Promise((r) => setTimeout(r, 1));
        inFlight -= 1;
        return `photo:${url}`;
      },
      dispose: (item) => disposed.push(item),
      max: 10,
      concurrency: 3,
    });
    for (let i = 0; i < 30; i++) s.get(actor(`p${i}`, { kind: 'url', url: proxied(`n${i}`) }));
    await new Promise((r) => setTimeout(r, 50));
    expect(most).toBeLessThanOrEqual(3);
    expect(s.stats.photos + s.stats.generated).toBeLessThanOrEqual(10);
    expect(disposed.length).toBeGreaterThan(0);
  });

  it('house players get generated avatars from a seed and never a photo', () => {
    const photo = vi.fn(async () => 'never');
    const s = store(photo);
    expect(s.get(null, 'house-3')).toBe('gen:house-3');
    expect(photo).not.toHaveBeenCalled();
  });
});

describe('gift name cards', () => {
  it('shows one card at a time, bigger gifts for longer', () => {
    const q = new CardQueue<string>();
    q.push('small', 'ana');
    q.push('big', 'ben');
    const first = q.current(0);
    expect(first?.data).toBe('ana');
    expect(q.current(GIFT_REACTIONS.small.cardMs - 1)?.data).toBe('ana');
    const second = q.current(GIFT_REACTIONS.small.cardMs);
    expect(second?.data).toBe('ben');
    expect((second?.endsAt ?? 0) - (second?.startedAt ?? 0)).toBe(GIFT_REACTIONS.big.cardMs);
  });

  it('drops the smallest waiting card when full, never a bigger one for a smaller one', () => {
    const q = new CardQueue<string>({ max: 3 });
    q.push('big', 'a');
    q.push('small', 'b');
    q.push('medium', 'c');
    expect(q.push('big', 'd')).toBe(true);
    expect(q.length).toBe(3);
    const q2 = new CardQueue<string>({ max: 2 });
    q2.push('big', 'a');
    q2.push('big', 'b');
    expect(q2.push('small', 'c')).toBe(false);
  });

  it('pins the on-camera sender, hands off to the victim and resumes interrupted gifts', () => {
    const q = new CardQueue<string>({ durations: { small: 2000 } });
    q.push('small', 'Ari');
    q.current(0);
    q.feature('big', 'Mika · Crown', 300, 2750);
    for (const actor of ['Pip', 'Kite', 'Iris']) q.push('big', actor);
    expect(q.current(1800)).toMatchObject({ data: 'Mika · Crown', featured: true, endsAt: 2750 });
    q.feature('big', 'Juno · knocked out by Mika', 1850, 3850);
    expect(q.current(3800)?.data).toBe('Juno · knocked out by Mika');
    expect(q.current(3850)).toMatchObject({ data: 'Ari', startedAt: 3550 });
    expect(q.current(5550)?.data).toBe('Pip');
  });

  it('ends a featured card early on a scene change and clears it on a mode reset', () => {
    const q = new CardQueue<string>();
    q.push('small', 'queued');
    q.feature('big', 'Mika', 100, 2500);
    q.endFeature(500);
    expect(q.current(500)?.data).toBe('queued');
    q.feature('big', 'victim', 600, 2600);
    q.clear();
    expect(q.current(601)).toBeNull();
  });

  it('a busy queue shortens the card on screen', () => {
    const q = new CardQueue<string>();
    q.push('big', 'a');
    q.current(0);
    for (const n of ['b', 'c', 'd']) q.push('small', n);
    const card = q.current(100);
    expect((card?.endsAt ?? 0) - (card?.startedAt ?? 0)).toBeLessThan(GIFT_REACTIONS.big.cardMs);
  });
});

describe('beat clock', () => {
  it('counts beats and bars and pulses on the beat', () => {
    const b = beatAt(1_250, 120);
    expect(b.index).toBe(2);
    expect(b.phase).toBeCloseTo(0.5);
    expect(beatAt(1_000, 120).pulse).toBe(1);
    expect(beatAt(2_000, 120, 0, 4)).toMatchObject({ bar: 1, inBar: 0 });
  });

  it('keeps rhythm windows loose: between 2 and 4 seconds', () => {
    expect(looseWindowMs(120, 4)).toBe(2_000);
    expect(looseWindowMs(240, 4)).toBe(2_000);
    expect(looseWindowMs(60, 8)).toBe(4_000);
    expect(windowAt(5_000, 2_000)).toEqual({ index: 2, phase: 0.5, leftMs: 1_000 });
  });
});

it('isolates host prediction by game and preview window and handles overlapping teardown', () => {
  const frame = {} as Window;
  const state = { yaw: 0 };
  const predicted = { yaw: 1 };
  const stop = provideHostPrediction('test', () => predicted, frame);
  expect(predictedHost('test', state, frame)).toBe(predicted);
  expect(predictedHost('test', state)).toBe(state);
  expect(predictedHost('other', state, frame)).toBe(state);
  const next = provideHostPrediction('test', () => ({ yaw: 2 }), frame);
  stop();
  expect(predictedHost('test', state, frame).yaw).toBe(2);
  next();
  expect(predictedHost('test', state, frame)).toBe(state);
});

describe('local camera exposures', () => {
  it('scopes frames to one matching surface and expires them on the owning clock', () => {
    let now = 100;
    const root = { parentElement: null } as unknown as HTMLElement;
    const child = { parentElement: root } as unknown as HTMLElement;
    const canvas = {
      parentElement: child,
      ownerDocument: { defaultView: { performance: { now: () => now } } },
    } as unknown as HTMLCanvasElement;
    const frame = {
      canvas: { width: 1080, height: 1920 } as HTMLCanvasElement,
      at: 100,
      points: [],
      trackingMs: 16,
      light: { warmth: 0, exposure: 1, side: 0 },
    };
    const read = vi.fn(() => frame);
    const off = provideLocalHost(root, 'rally', read);
    expect(localHostFrame(canvas, 'dance')).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(localHostFrame(canvas, 'rally')).toBe(frame);
    expect(
      localHostFrame({ ...canvas, parentElement: null } as HTMLCanvasElement, 'rally'),
    ).toBeNull();
    const removeInner = provideLocalHost(child, 'dance', () => null);
    expect(localHostFrame(canvas, 'rally')).toBeNull();
    removeInner();
    const offNew = provideLocalHost(root, 'rally', read);
    off();
    for (const time of [99, 350, NaN]) {
      now = time;
      expect(localHostFrame(canvas, 'rally')).toBeNull();
    }
    now = 349;
    expect(localHostFrame(canvas, 'rally')).toBe(frame);
    frame.canvas.width = 0;
    expect(localHostFrame(canvas, 'rally')).toBeNull();
    frame.canvas.width = 1080;
    offNew();
    expect(localHostFrame(canvas, 'rally')).toBeNull();
  });
});
