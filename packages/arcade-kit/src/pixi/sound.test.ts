import { describe, expect, it } from 'vitest';
import type { PackSound, SoundRights } from '../pack.ts';
import { ArcadeSound, dataUrlBytes, EffectLayer, type SoundHost, VOICE_CAP } from './sound.ts';

/** A fake Web Audio graph: enough of AudioContext for the kit, recording what it starts. */
class FakeParam {
  value = 1;
  events: string[] = [];
  setValueAtTime(v: number) {
    this.value = v;
    this.events.push(`set ${v}`);
  }
  linearRampToValueAtTime(v: number) {
    this.value = v;
    this.events.push(`ramp ${v}`);
  }
  setTargetAtTime(v: number) {
    this.value = v;
    this.events.push(`target ${v}`);
  }
  cancelScheduledValues() {}
}

class FakeNode {
  connected: unknown[] = [];
  connect<T>(n: T): T {
    this.connected.push(n);
    return n;
  }
  disconnect() {
    this.connected = [];
  }
}

class FakeSource extends FakeNode {
  buffer: FakeBuffer | null = null;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  playbackRate = new FakeParam();
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  onended: (() => void) | null = null;
  readonly context: FakeContext;
  constructor(context: FakeContext) {
    super();
    this.context = context;
  }
  start(at: number) {
    this.startedAt = at;
  }
  stop(at: number) {
    this.stoppedAt = at;
  }
}

class FakeBuffer {
  numberOfChannels = 2;
  readonly duration: number;
  readonly length: number;
  constructor(duration: number) {
    this.duration = duration;
    this.length = Math.round(duration * 44_100);
  }
}

class FakeContext {
  currentTime = 10;
  sources: FakeSource[] = [];
  decoded: string[] = [];
  createBufferSource() {
    const s = new FakeSource(this);
    this.sources.push(s);
    return s;
  }
  createGain() {
    const g = new FakeNode() as FakeNode & { gain: FakeParam };
    g.gain = new FakeParam();
    return g;
  }
  createStereoPanner() {
    const p = new FakeNode() as FakeNode & { pan: FakeParam };
    p.pan = new FakeParam();
    return p;
  }
  async decodeAudioData(bytes: ArrayBuffer) {
    const name = new TextDecoder().decode(bytes);
    this.decoded.push(name);
    return new FakeBuffer(name.startsWith('loop') ? 30 : 0.5);
  }
}

const sound = (key: string, o: Partial<PackSound> = {}): PackSound => ({
  key,
  file: `${key}.mp3`,
  bpm: null,
  loop: false,
  seconds: null,
  beatOffset: 0,
  volume: 1,
  rights: 'owned',
  ...o,
});

const PACK: Record<string, PackSound> = {
  'sfx-clang': sound('sfx-clang'),
  'sfx-place': sound('sfx-place'),
  'sfx-crash': sound('sfx-crash'),
  'sting-win': sound('sting-win', { rights: 'unconfirmed' }),
  'loop-build': sound('loop-build', { loop: true, seconds: 30, rights: 'licensed' }),
  'loop-final': sound('loop-final', { loop: true, seconds: 30 }),
  'loop-pending': sound('loop-pending', { loop: true, seconds: 30, rights: 'unconfirmed' }),
};

function setup(
  o: {
    keys?: string[];
    on?: boolean;
    otherMusic?: boolean | null;
    profile?: 'phone' | 'desktop';
    calm?: boolean;
    enabled?: boolean;
    silentWhenCalm?: boolean;
    rights?: Record<string, SoundRights>;
  } = {},
) {
  const context = new FakeContext();
  const output = new FakeNode();
  const fetched: string[] = [];
  const dips: number[] = [];
  let clock = 1_000;
  const host = {
    on: o.on ?? true,
    otherMusic: o.otherMusic === undefined ? false : o.otherMusic,
    audio() {
      return this.on
        ? { context: context as unknown as AudioContext, output: output as unknown as AudioNode }
        : null;
    },
    played: (s: number) => dips.push(s),
  } satisfies SoundHost & { on: boolean };
  const s = new ArcadeSound({
    host,
    lookup: (key) => {
      const info = PACK[key];
      if (!info) return null;
      const rights = o.rights?.[key] ?? info.rights;
      return { url: `/packs/${key}.mp3`, info: { ...info, rights } };
    },
    keys: o.keys ?? Object.keys(PACK),
    profile: o.profile ?? 'desktop',
    ...(o.calm !== undefined && { calm: o.calm }),
    ...(o.enabled !== undefined && { enabled: o.enabled }),
    ...(o.silentWhenCalm !== undefined && { silentWhenCalm: o.silentWhenCalm }),
    fetchBytes: async (url) => {
      fetched.push(url);
      const name = url.replace('/packs/', '').replace('.mp3', '');
      return new TextEncoder().encode(name).buffer as ArrayBuffer;
    },
    now: () => clock,
  });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const later = (ms: number) => {
    clock += ms;
  };
  return { s, host, context, output, fetched, dips, settle, later };
}

describe('ArcadeSound', () => {
  it('fetches nothing while the page plays no sound, then decodes the cleared effects once', async () => {
    const t = setup({ on: false });
    t.s.tick();
    expect(t.s.play('sfx-clang')).toBe(false);
    expect(t.fetched).toEqual([]);
    expect(t.s.stats().skipped.off).toBe(1);

    t.host.on = true;
    t.s.tick();
    await t.settle();
    // Effects only: loops wait until asked; unconfirmed sounds are never fetched.
    expect(t.fetched.sort()).toEqual([
      '/packs/sfx-clang.mp3',
      '/packs/sfx-crash.mp3',
      '/packs/sfx-place.mp3',
    ]);
    t.s.tick();
    expect(t.fetched).toHaveLength(3);
    expect(t.s.stats().decoded).toBe(3);
  });

  it('plays a decoded effect through the page output, and the creator music dips', async () => {
    const t = setup();
    t.s.tick();
    await t.settle();
    expect(t.s.play('sfx-clang', { volume: 0.5, pan: -0.4 })).toBe(true);
    const src = t.context.sources.at(-1) as FakeSource;
    expect(src.buffer?.duration).toBe(0.5);
    expect(src.startedAt).toBe(10);
    expect(t.dips).toEqual([0.5]);
    expect(t.s.stats().played).toEqual({ 'sfx-clang': 1 });
    expect(t.s.stats().voices).toBe(1);
    // gain -> panner -> output.
    const gain = src.connected[0] as FakeNode & { gain: FakeParam };
    expect(gain.gain.value).toBeCloseTo(0.35);
    const panner = gain.connected[0] as FakeNode & { pan: FakeParam };
    expect(panner.pan.value).toBe(-0.4);
    expect(panner.connected[0]).toBe(t.output);
  });

  it('never plays a sound whose rights are not cleared, nor an unknown key', async () => {
    const t = setup();
    t.s.tick();
    await t.settle();
    expect(t.s.play('sting-win')).toBe(false);
    expect(t.s.play('no-such-sound')).toBe(false);
    expect(t.s.stats().skipped).toEqual({ refused: 1, unknown: 1 });
    expect(t.fetched).not.toContain('/packs/sting-win.mp3');
    expect(t.s.stats().refused).toEqual(['loop-pending', 'sting-win']);
  });

  it('caps the effects at once; a high one takes the oldest low one', async () => {
    const t = setup({ profile: 'phone' });
    t.s.tick();
    await t.settle();
    const keys = ['sfx-place', 'sfx-clang', 'sfx-crash'];
    for (let i = 0; i < VOICE_CAP.phone; i++) {
      expect(t.s.play(keys[i % 3] as string, { priority: 'low' })).toBe(true);
      t.later(50);
    }
    expect(t.s.play('sfx-clang', { priority: 'low' })).toBe(false);
    expect(t.s.stats().skipped.full).toBe(1);
    // Low ones never dip the creator's music.
    expect(t.dips).toEqual([]);
    const oldest = t.context.sources[0] as FakeSource;
    expect(t.s.play('sfx-crash', { priority: 'high' })).toBe(true);
    expect(oldest.stoppedAt).not.toBeNull();
    expect(t.s.stats().voices).toBe(VOICE_CAP.phone);
    // Voices end with their sound: room again.
    t.later(600);
    expect(t.s.stats().voices).toBe(0);
    expect(t.s.play('sfx-clang', { priority: 'low' })).toBe(true);
  });

  it('leaves out the same key again within a few ms', async () => {
    const t = setup();
    t.s.tick();
    await t.settle();
    expect(t.s.play('sfx-place')).toBe(true);
    t.later(10);
    expect(t.s.play('sfx-place')).toBe(false);
    t.later(50);
    expect(t.s.play('sfx-place')).toBe(true);
    expect(t.s.stats().skipped.busy).toBe(1);
  });

  it('in calm mode: fewer at once and no fanfare; an overlay plays nothing then', async () => {
    const t = setup({ calm: true });
    t.s.tick();
    await t.settle();
    expect(t.s.play('sfx-crash', { fanfare: true })).toBe(false);
    for (let i = 0; i < VOICE_CAP.calm; i++) {
      expect(t.s.play(['sfx-place', 'sfx-clang', 'sfx-crash'][i] as string)).toBe(true);
    }
    t.later(50);
    expect(t.s.play('sfx-place')).toBe(false);
    expect(t.s.stats().skipped).toEqual({ calm: 1, full: 1 });
    t.s.setCalm(false);
    expect(t.s.play('sfx-place')).toBe(true);

    const o = setup({ calm: true, silentWhenCalm: true });
    o.s.tick();
    await o.settle();
    expect(o.fetched).toEqual([]);
    expect(o.s.play('sfx-place')).toBe(false);
    const off = setup({ enabled: false });
    off.s.tick();
    expect(off.s.play('sfx-place')).toBe(false);
    expect(off.s.stats().on).toBe(false);
  });

  it('plays a cleared loop only while the creator music is known to be off', async () => {
    const t = setup({ otherMusic: null });
    t.s.loop('loop-build');
    t.s.tick();
    await t.settle();
    // The page cannot tell: the loop waits, and is not even fetched.
    expect(t.fetched).not.toContain('/packs/loop-build.mp3');
    t.host.otherMusic = false;
    t.s.tick();
    await t.settle();
    t.s.tick();
    const loop = t.context.sources.find((x) => x.loop) as FakeSource;
    expect(loop.buffer?.duration).toBe(30);
    expect(loop.loopEnd).toBe(30);
    expect(t.s.stats().loop).toBe('loop-build');
    // Live control plays the creator's music: the loop fades out.
    t.host.otherMusic = true;
    t.s.tick();
    expect(loop.stoppedAt).not.toBeNull();
    expect(t.s.stats().loop).toBeNull();
    expect(t.s.stats().wantedLoop).toBe('loop-build');
    t.host.otherMusic = false;
    t.s.tick();
    expect(t.s.stats().loop).toBe('loop-build');
  });

  it('never starts an unconfirmed loop, and switches loops with a fade', async () => {
    const t = setup({ rights: { 'loop-final': 'owned' } });
    t.s.loop('loop-pending');
    t.s.tick();
    await t.settle();
    expect(t.s.stats().loop).toBeNull();
    expect(t.fetched).not.toContain('/packs/loop-pending.mp3');

    t.s.loop('loop-build');
    t.s.tick();
    await t.settle();
    t.s.tick();
    const first = t.context.sources.find((x) => x.loop) as FakeSource;
    t.s.loop('loop-final');
    t.s.tick();
    expect(first.stoppedAt).not.toBeNull();
    await t.settle();
    t.s.tick();
    expect(t.s.stats().loop).toBe('loop-final');
    t.s.loop(null);
    t.s.tick();
    expect(t.s.stats().loop).toBeNull();
  });

  it('exposes only loaded, cleared effects while the effects bus is available', async () => {
    const t = setup();
    expect(t.s.effectBuffer('sfx-place')).toBeNull();
    t.s.tick();
    await t.settle();
    expect(t.s.effectBuffer('sfx-place')).toBeTruthy();
    expect(t.s.effectBuffer('sting-win')).toBeNull();
    expect(t.s.effectBuffer('loop-build')).toBeNull();
    t.host.on = false;
    expect(t.s.effectBuffer('sfx-place')).toBeNull();
  });

  it('drives one continuous effect per layer and releases it on mute, pause and disposal', async () => {
    const t = setup();
    const layer = new EffectLayer('sfx-place');
    layer.update(t.s, 1, 0.3);
    expect(t.context.sources).toHaveLength(0);
    t.s.tick();
    await t.settle();
    layer.update(t.s, 1, 0.3);
    t.context.currentTime++;
    layer.update(t.s, 1.3, 0.3);
    expect(t.context.sources).toHaveLength(1);
    expect(t.context.sources[0]?.loop).toBe(true);
    expect(t.context.sources[0]?.playbackRate.value).toBe(1.3);
    t.host.on = false;
    layer.update(t.s, 1, 0.3);
    expect(t.context.sources[0]?.stoppedAt).toBeCloseTo(11.14);
    t.host.on = true;
    layer.update(t.s, 1, 0.3);
    layer.update(t.s, 1, 0);
    expect(t.context.sources[1]?.stoppedAt).toBeCloseTo(11.14);
    layer.update(t.s, 1, 0.3);
    layer.stop();
    layer.stop();
    expect(t.context.sources[2]?.stoppedAt).toBeCloseTo(11.14);
  });

  it('decodes once per page: a new match on the same audio context fetches nothing', async () => {
    const t = setup({ keys: ['sfx-clang'] });
    t.s.tick();
    await t.settle();
    expect(t.fetched).toEqual(['/packs/sfx-clang.mp3']);
    t.s.destroy();
    expect(t.s.play('sfx-clang')).toBe(false);

    const again = new ArcadeSound({
      host: t.host,
      lookup: (key) => (PACK[key] ? { url: `/packs/${key}.mp3`, info: PACK[key] } : null),
      keys: ['sfx-clang'],
      profile: 'desktop',
      fetchBytes: async () => {
        throw new Error('fetched again');
      },
    });
    again.tick();
    expect(again.play('sfx-clang')).toBe(true);
    expect(t.context.decoded).toEqual(['sfx-clang']);
  });

  it('a file that fails to load is left out, quietly', async () => {
    const context = new FakeContext();
    const s = new ArcadeSound({
      host: {
        audio: () => ({
          context: context as unknown as AudioContext,
          output: new FakeNode() as unknown as AudioNode,
        }),
        otherMusic: false,
        played: () => {},
      },
      lookup: (key) => (PACK[key] ? { url: `/broken/${key}.mp3`, info: PACK[key] } : null),
      keys: ['sfx-clang'],
      profile: 'desktop',
      fetchBytes: async () => {
        throw new Error('404');
      },
    });
    s.tick();
    await new Promise((r) => setTimeout(r, 0));
    expect(s.play('sfx-clang')).toBe(false);
    expect(s.stats().skipped.loading).toBe(1);
  });

  it('reads an inlined data: URL without fetch (the page policy blocks fetching it)', () => {
    const bytes = new Uint8Array(dataUrlBytes('data:audio/mpeg;base64,SUQzBA=='));
    expect([...bytes]).toEqual([0x49, 0x44, 0x33, 0x04]);
    expect(new TextDecoder().decode(dataUrlBytes('data:text/plain,a%20b'))).toBe('a b');
  });
});
