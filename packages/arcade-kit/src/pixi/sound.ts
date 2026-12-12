import { type PackSound, soundCleared } from '../pack.ts';

/**
 * The sounds of a game's art packs (ADR-040): sound effects on game moments and one music loop,
 * through the page's own sound engine. Web Audio, no PixiJS.
 *
 * - **Only cleared sounds.** A pack sound plays only when its `rights` are `owned` or `licensed`;
 *   an `unconfirmed` one (the default) is never even downloaded.
 * - **Nothing until the page plays sound.** The page lends its engine (`SoundHost`); while it has
 *   no running audio (no `sound=1` on the stream link, Mobile LIVE before its sound button, muted)
 *   nothing is fetched or decoded. When sound turns on, the module's effects are fetched and
 *   decoded once per page (a new match on the same stream link reuses them); a loop is decoded the
 *   first time it is asked for.
 * - **The page's mix.** Everything goes through the engine's master: its volume, mute and calm-mode
 *   duck apply, and the creator's music dips under each effect as under the platform's sounds
 *   (not under `low` ones: a busy board's ticks would hold it down).
 * - **The creator's music first.** A loop plays only while the page knows the creator's own music
 *   is not playing (ADR-033's rule: a press of play in live control plays theirs, and the game's
 *   loop waits). Where the page cannot tell, loops wait too. Effects always play.
 * - **A cap.** At most a few effects at once (8 on a desktop, 5 on a phone, 3 in calm mode), each
 *   key at most every 45 ms; a more important one takes the place of the oldest less important.
 *   In calm mode a celebration (`fanfare`) is skipped; an overlay plays nothing in calm mode.
 */

/** What the page lends the kit: its Web Audio engine. */
export interface SoundHost {
  /**
   * The page's running audio and where the kit's sounds go (into its master, so its volume, mute
   * and calm duck apply); null while the page plays no sound.
   */
  audio(): { context: AudioContext; output: AudioNode } | null;
  /**
   * Whether the creator's own music plays now (YouTube on this page, Spotify, ADR-026): null when
   * this page cannot tell. A pack loop plays only on `false`.
   */
  readonly otherMusic: boolean | null;
  /** A kit sound started that lasts `seconds` (the creator's music dips under it). */
  played(seconds: number): void;
}

export interface PlayOptions {
  /** 0..1, times the pack's own `volume` (default 1). */
  volume?: number;
  /** -1 (left) .. 1 (right), default 0. */
  pan?: number;
  /** Playback rate, 0.5..2 (pitch with it), default 1. */
  rate?: number;
  /**
   * At the cap: `high` takes the place of a lower one; `low` is the first left out, and the
   * creator's music does not dip under it (a tick, a block landing).
   */
  priority?: 'low' | 'normal' | 'high';
  /** A celebration (a big gift's sting, a win): skipped in calm mode. */
  fanfare?: boolean;
  /** Start this much later (ms), in time with something drawn later. */
  delayMs?: number;
}

/** Why a sound did not play (counted in `stats().skipped`). */
export type SkipReason = 'off' | 'calm' | 'unknown' | 'refused' | 'loading' | 'busy' | 'full';

export interface SoundStats {
  /** The page plays sound now. */
  on: boolean;
  /** Decoded buffers this page holds for this game, and their memory. */
  decoded: number;
  decodedMb: number;
  /** Effects sounding now. */
  voices: number;
  /** Plays by key since mounting. */
  played: Record<string, number>;
  skipped: Partial<Record<SkipReason, number>>;
  /** The loop sounding now, and the one asked for. */
  loop: string | null;
  wantedLoop: string | null;
  /** Keys the module asked for that are never played: missing, or not cleared. */
  refused: string[];
}

export interface ArcadeSoundOptions {
  host: SoundHost | null;
  /** The pack sounds by key (the kit's `ArtBook.sound`); null: not in a loaded pack (yet). */
  lookup: (key: string) => { url: string; info: PackSound } | null;
  /** The keys the module plays (`ArcadeModule.sounds`). */
  keys: readonly string[];
  profile: 'phone' | 'desktop';
  calm?: boolean;
  /** False: never a sound (an overlay whose sounds the creator turned off). */
  enabled?: boolean;
  /** Nothing at all in calm mode (overlays, ADR-035). */
  silentWhenCalm?: boolean;
  /** How a file is fetched (default `fetch`); tests pass a fake. */
  fetchBytes?: (url: string) => Promise<ArrayBuffer>;
  /** Clock, ms (default `performance.now`). */
  now?: () => number;
}

/** Effects next to the platform's own sounds, and the loop under them (as the plain beat). */
export const SFX_GAIN = 0.7;
export const LOOP_GAIN = 0.5;
export const VOICE_CAP = { desktop: 8, phone: 5, calm: 3 } as const;
/** The same key again within this many ms is left out (a busy board ticks dozens of times). */
export const KEY_GAP_MS = 45;
const FADE_MS = 600;
const RANK = { low: 0, normal: 1, high: 2 } as const;

interface Voice {
  key: string;
  rank: number;
  started: number;
  ends: number;
  src: AudioBufferSourceNode;
  gain: GainNode;
}

interface LoopVoice {
  key: string;
  src: AudioBufferSourceNode;
  gain: GainNode;
}

/**
 * A sound file's bytes. A bundler inlines a very small file as a `data:` URL, which the page's
 * content policy does not let `fetch` read (`connect-src 'self'`): it is decoded here instead.
 */
export async function fetchSound(url: string): Promise<ArrayBuffer> {
  if (url.startsWith('data:')) return dataUrlBytes(url);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.arrayBuffer();
}

export function dataUrlBytes(url: string): ArrayBuffer {
  const comma = url.indexOf(',');
  if (comma < 0) throw new Error('not a data URL');
  const head = url.slice(5, comma);
  const body = url.slice(comma + 1);
  if (!head.endsWith(';base64')) return new TextEncoder().encode(decodeURIComponent(body)).buffer;
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

type Decoded = Promise<AudioBuffer | null>;
/** Decoded files per audio context (one per page): a new match on the same page decodes nothing. */
const DECODED = new WeakMap<object, Map<string, { buffer: AudioBuffer | null; job: Decoded }>>();

export class ArcadeSound {
  private readonly o: ArcadeSoundOptions;
  private readonly now: () => number;
  private readonly fetchBytes: (url: string) => Promise<ArrayBuffer>;
  private calm: boolean;
  private destroyed = false;
  /** The context the effects were asked from (they are fetched once per context). */
  private loadedFor: object | null = null;
  private voices: Voice[] = [];
  private loopVoice: LoopVoice | null = null;
  private wanted: string | null = null;
  private readonly lastAt = new Map<string, number>();
  private readonly playedBy: Record<string, number> = {};
  private readonly skippedBy: Partial<Record<SkipReason, number>> = {};
  /** The buffers this game asked for (for `stats`). */
  private readonly mine = new Set<string>();

  constructor(o: ArcadeSoundOptions) {
    this.o = o;
    this.calm = o.calm ?? false;
    this.now = o.now ?? (() => performance.now());
    this.fetchBytes = o.fetchBytes ?? fetchSound;
  }

  setCalm(calm: boolean): void {
    this.calm = calm;
  }

  /**
   * Where a module's own synthesised sound goes (Web Audio nodes it builds, an engine hum that
   * follows the game): the page's context and the kit's output, so the page's volume, mute, the
   * creator's effects level and the duck under a spoken thank-you apply. Null while the kit may
   * make no sound (off, calm on an overlay, no page audio yet): ask again each frame.
   */
  bus(): { context: AudioContext; output: AudioNode } | null {
    return this.audio();
  }

  /** A preloaded effect for a module that controls its own playback rate on the effects bus. */
  effectBuffer(key: string): AudioBuffer | null {
    const audio = this.audio();
    if (!audio || !this.o.keys.includes(key)) return null;
    const sound = this.cleared(key);
    if (typeof sound === 'string' || sound.info.loop) return null;
    return this.cache(audio.context).get(sound.url)?.buffer ?? null;
  }

  /** The page's audio, when the kit may make a sound at all. */
  private audio() {
    if (this.destroyed || this.o.enabled === false || !this.o.host) return null;
    if (this.calm && this.o.silentWhenCalm) return null;
    return this.o.host.audio();
  }

  /** A sound's info when the module may play it, else why not. */
  private cleared(key: string): { url: string; info: PackSound } | SkipReason {
    const s = this.o.lookup(key);
    if (!s) return 'unknown';
    if (!soundCleared(s.info.rights)) return 'refused';
    return s;
  }

  private cache(context: object) {
    let m = DECODED.get(context);
    if (!m) {
      m = new Map();
      DECODED.set(context, m);
    }
    return m;
  }

  /** Fetch and decode a file once for this page; null when it failed. */
  private decode(context: AudioContext, url: string): { buffer: AudioBuffer | null; job: Decoded } {
    const m = this.cache(context);
    const had = m.get(url);
    if (had) return had;
    const entry: { buffer: AudioBuffer | null; job: Decoded } = {
      buffer: null,
      job: Promise.resolve(null),
    };
    entry.job = this.fetchBytes(url)
      .then((bytes) => context.decodeAudioData(bytes))
      .then(
        (buffer) => {
          entry.buffer = buffer;
          return buffer;
        },
        (err: unknown) => {
          console.info('[arcade] sound not loaded:', url, err instanceof Error ? err.message : err);
          return null;
        },
      );
    m.set(url, entry);
    return entry;
  }

  /** Sound turned on (or the art arrived): fetch and decode the module's cleared effects. */
  private load(context: AudioContext) {
    if (this.loadedFor === context) return;
    let all = true;
    for (const key of this.o.keys) {
      const s = this.cleared(key);
      if (s === 'unknown') {
        all = false;
        continue;
      }
      if (typeof s === 'string' || s.info.loop) continue;
      this.mine.add(s.url);
      this.decode(context, s.url);
    }
    // Packs still loading: look again on the next frame.
    if (all) this.loadedFor = context;
  }

  private skip(why: SkipReason): false {
    this.skippedBy[why] = (this.skippedBy[why] ?? 0) + 1;
    return false;
  }

  /** Play a pack sound effect now. Returns whether it plays. */
  play(key: string, o: PlayOptions = {}): boolean {
    const audio = this.audio();
    if (!audio) return this.skip('off');
    if (o.fanfare && this.calm) return this.skip('calm');
    const s = this.cleared(key);
    if (typeof s === 'string') return this.skip(s);
    this.load(audio.context);
    const decoded = this.decode(audio.context, s.url);
    this.mine.add(s.url);
    const buffer = decoded.buffer;
    if (!buffer) return this.skip('loading');
    const now = this.now();
    const last = this.lastAt.get(key);
    if (last !== undefined && now - last < KEY_GAP_MS) return this.skip('busy');
    this.voices = this.voices.filter((v) => v.ends > now);
    const rank = RANK[o.priority ?? 'normal'];
    const cap = this.calm ? VOICE_CAP.calm : VOICE_CAP[this.o.profile];
    if (this.voices.length >= cap) {
      let victim: Voice | null = null;
      for (const v of this.voices)
        if (
          v.rank < rank &&
          (!victim ||
            v.rank < victim.rank ||
            (v.rank === victim.rank && v.started < victim.started))
        )
          victim = v;
      if (!victim) return this.skip('full');
      this.stopVoice(victim, audio.context);
      this.voices = this.voices.filter((v) => v !== victim);
    }

    const { context, output } = audio;
    const rate = Math.min(2, Math.max(0.5, o.rate ?? 1));
    const src = context.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    const gain = context.createGain();
    gain.gain.value = SFX_GAIN * s.info.volume * Math.min(1, Math.max(0, o.volume ?? 1));
    src.connect(gain);
    const pan = Math.min(1, Math.max(-1, o.pan ?? 0));
    if (pan !== 0) {
      const panner = context.createStereoPanner();
      panner.pan.value = pan;
      gain.connect(panner).connect(output);
    } else gain.connect(output);
    const delay = Math.max(0, o.delayMs ?? 0);
    src.start(context.currentTime + delay / 1000);
    const seconds = buffer.duration / rate;
    const voice: Voice = {
      key,
      rank,
      started: now,
      ends: now + delay + seconds * 1000,
      src,
      gain,
    };
    src.onended = () => {
      gain.disconnect();
      this.voices = this.voices.filter((v) => v !== voice);
    };
    this.voices.push(voice);
    this.lastAt.set(key, now);
    this.playedBy[key] = (this.playedBy[key] ?? 0) + 1;
    // The creator's music dips under a moment, not under every tick of a busy board.
    if (rank > RANK.low) this.o.host?.played(seconds);
    return true;
  }

  /** Fade out only the requested cue, including any scheduled starts. */
  stop(key: string): void {
    this.voices = this.voices.filter((v) => {
      if (v.key !== key) return true;
      this.stopVoice(v, v.src.context as AudioContext);
      return false;
    });
  }

  private stopVoice(v: Voice, context: AudioContext) {
    const t = context.currentTime;
    v.gain.gain.setTargetAtTime(0, t, 0.01);
    try {
      v.src.stop(t + 0.05);
    } catch {
      // Already stopped.
    }
  }

  /**
   * The music loop to play (one at a time; null: none). It starts when the page plays sound, the
   * key is cleared and the creator's own music is not playing; another key crossfades to it.
   */
  loop(key: string | null): void {
    this.wanted = key;
  }

  /** Each frame: sound turned on late, the loop to start, change or stop. */
  tick(): void {
    const audio = this.audio();
    if (audio) this.load(audio.context);
    this.voices = this.voices.filter((v) => v.ends > this.now());

    const key = this.wanted;
    let can: { url: string; info: PackSound } | null = null;
    if (audio && key && this.o.host?.otherMusic === false) {
      const s = this.cleared(key);
      if (typeof s !== 'string') can = s;
    }
    const current = this.loopVoice;
    if (current && (!can || !audio || current.key !== key)) {
      this.fadeOutLoop(current);
      this.loopVoice = null;
    }
    if (!can || !audio || this.loopVoice) return;
    const decoded = this.decode(audio.context, can.url);
    this.mine.add(can.url);
    if (!decoded.buffer) return;
    const { context, output } = audio;
    const src = context.createBufferSource();
    src.buffer = decoded.buffer;
    src.loop = true;
    src.loopStart = 0;
    // The files are whole bars with a gapless header; a decoder that ignores it gets the end.
    if (can.info.seconds !== null)
      src.loopEnd = Math.min(can.info.seconds, decoded.buffer.duration);
    const gain = context.createGain();
    const level = LOOP_GAIN * can.info.volume;
    const t = context.currentTime;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(level, t + FADE_MS / 1000);
    src.connect(gain).connect(output);
    src.start(t);
    this.loopVoice = { key: can.info.key, src, gain };
  }

  private fadeOutLoop(v: LoopVoice) {
    const context = v.src.context;
    const t = context.currentTime;
    v.gain.gain.cancelScheduledValues(t);
    v.gain.gain.setValueAtTime(v.gain.gain.value, t);
    v.gain.gain.linearRampToValueAtTime(0, t + FADE_MS / 1000);
    try {
      v.src.stop(t + FADE_MS / 1000 + 0.05);
    } catch {
      // Already stopped.
    }
    v.src.onended = () => v.gain.disconnect();
  }

  stats(): SoundStats {
    const now = this.now();
    let decoded = 0;
    let bytes = 0;
    const audio = this.o.host?.audio() ?? null;
    const m = audio ? DECODED.get(audio.context) : undefined;
    for (const url of this.mine) {
      const b = m?.get(url)?.buffer;
      if (!b) continue;
      decoded += 1;
      bytes += b.length * b.numberOfChannels * 4;
    }
    return {
      on: audio !== null && this.o.enabled !== false,
      decoded,
      decodedMb: Math.round((bytes / 2 ** 20) * 100) / 100,
      voices: this.voices.filter((v) => v.ends > now).length,
      played: { ...this.playedBy },
      skipped: { ...this.skippedBy },
      loop: this.loopVoice?.key ?? null,
      wantedLoop: this.wanted,
      refused: this.o.keys
        .filter((k) => {
          const s = this.o.lookup(k);
          return !s || !soundCleared(s.info.rights);
        })
        .sort(),
    };
  }

  /** Stop everything (the match left the page). Decoded files stay for the page's next match. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.loopVoice) this.fadeOutLoop(this.loopVoice);
    this.loopVoice = null;
    for (const v of this.voices) this.stopVoice(v, v.src.context as AudioContext);
    this.voices = [];
  }
}

/** A continuous, variable-speed effect. Update from the scene clock and stop on teardown.
 * Uses preloaded effects only, so the host mixer owns mute, voice ducking and levels. */
export class EffectLayer {
  private readonly key: string;
  constructor(key: string) {
    this.key = key;
  }

  private voice: { source: AudioBufferSourceNode; gain: GainNode; output: AudioNode } | null = null;
  private nextUpdate = 0;

  update(sound: ArcadeSound, rate: number, level: number) {
    const bus = level > 0 ? sound.bus() : null;
    if (this.voice && this.voice.output !== bus?.output) this.stop();
    if (!bus) return;
    const { context, output } = bus;
    const now = context.currentTime;
    if (!this.voice) {
      const buffer = sound.effectBuffer(this.key);
      if (!buffer) return;
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.playbackRate.value = rate;
      const gain = context.createGain();
      gain.gain.value = 0;
      source.connect(gain).connect(output);
      source.onended = () => gain.disconnect();
      source.start();
      this.voice = { source, gain, output };
    } else if (now < this.nextUpdate) return;
    this.nextUpdate = now + 0.05;
    this.voice.source.playbackRate.setTargetAtTime(rate, now, 0.14);
    // If rendering freezes (e.g. background tab), let the engine coast to silence.
    const volume = this.voice.gain.gain;
    volume.cancelScheduledValues(now);
    volume.setTargetAtTime(level, now, 0.09);
    volume.setTargetAtTime(0, now + 0.5, 0.08);
  }

  stop() {
    if (!this.voice) return;
    const { source, gain } = this.voice;
    const now = source.context.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setTargetAtTime(0, now, 0.025);
    source.stop(now + 0.14);
    this.voice = null;
  }
}
