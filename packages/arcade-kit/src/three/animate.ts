import {
  type AnimationAction,
  type AnimationClip,
  AnimationMixer,
  LoopOnce,
  LoopRepeat,
  type Object3D,
} from 'three';

/** How a clip plays. */
export interface PlayOptions3D {
  /** Seconds to blend from what played before (default 0.25; 0 cuts). */
  fade?: number;
  /** Play once and hold the last frame (default: loop). */
  once?: boolean;
  /** After a `once` clip, go on to this clip (an idle after a hit or a win). */
  next?: string;
  /** Speed (default 1). */
  speed?: number;
}

/**
 * The clips of one model instance (ADR-041): `play('win', { once: true, next: 'idle' })` blends
 * from what played before. Made by an `Animator`; its mixer is ticked by the kit every frame.
 */
export class Animated {
  readonly root: Object3D;
  readonly clips: readonly AnimationClip[];
  private readonly mixer: AnimationMixer;
  private current: AnimationAction | null = null;
  private next: string | null = null;

  constructor(mixer: AnimationMixer, root: Object3D, clips: readonly AnimationClip[]) {
    this.mixer = mixer;
    this.root = root;
    this.clips = clips;
  }

  /** The clip names this model has (`idle`, `hit`, `win`… as exported). */
  get names(): string[] {
    return this.clips.map((c) => c.name);
  }

  /** The clip playing now, or null. */
  get playing(): string | null {
    return this.current?.getClip().name ?? null;
  }

  /** Play a clip by name; false when the model has no such clip (nothing changes). */
  play(name: string, o: PlayOptions3D = {}): boolean {
    const clip = this.clips.find((c) => c.name === name);
    if (!clip) return false;
    const action = this.mixer.clipAction(clip, this.root);
    const fade = o.fade ?? 0.25;
    action.reset();
    action.setLoop(o.once ? LoopOnce : LoopRepeat, o.once ? 1 : Number.POSITIVE_INFINITY);
    action.clampWhenFinished = !!o.once;
    action.timeScale = o.speed ?? 1;
    action.enabled = true;
    action.setEffectiveWeight(1);
    if (this.current && this.current !== action && fade > 0)
      action.crossFadeFrom(this.current, fade, false);
    else if (this.current && this.current !== action) this.current.stop();
    action.play();
    this.current = action;
    this.next = o.once ? (o.next ?? null) : null;
    return true;
  }

  stop(): void {
    this.current?.stop();
    this.current = null;
    this.next = null;
  }

  /** @internal A `once` clip finished: go on to `next`. */
  finished(action: AnimationAction): void {
    if (action !== this.current || !this.next) return;
    const next = this.next;
    this.next = null;
    this.play(next, { fade: 0.2 });
  }

  /** @internal */
  owns(action: AnimationAction): boolean {
    return action.getRoot() === this.root;
  }
}

/**
 * One animation mixer for many model instances (ADR-041): a crowd of animated characters is ticked
 * once a frame, each instance with its own clips and timing (`add(instance, clips)`). A single
 * character gets its own through `kit.models.animate`. Skinned characters cost a draw call per
 * mesh and their bones each frame: keep a phone to about ten at once, crowds beyond that as
 * instanced shapes (`kit.crowd`).
 */
export class Animator {
  readonly mixer: AnimationMixer;
  private readonly members: Animated[] = [];

  constructor(root: Object3D) {
    this.mixer = new AnimationMixer(root);
    this.mixer.addEventListener('finished', (e) => {
      const action = (e as unknown as { action: AnimationAction }).action;
      for (const m of this.members) if (m.owns(action)) m.finished(action);
    });
  }

  /** Animate `instance` with these clips (from `kit.models.animations(key)`). */
  add(instance: Object3D, clips: readonly AnimationClip[]): Animated {
    const a = new Animated(this.mixer, instance, clips);
    this.members.push(a);
    return a;
  }

  /** Stop animating an instance (it left the scene). */
  remove(a: Animated): void {
    a.stop();
    this.mixer.uncacheRoot(a.root);
    const i = this.members.indexOf(a);
    if (i >= 0) this.members.splice(i, 1);
  }

  get count(): number {
    return this.members.length;
  }

  /** @internal Each frame. */
  update(dtMs: number): void {
    if (this.members.length > 0) this.mixer.update(dtMs / 1000);
  }

  dispose(): void {
    this.mixer.stopAllAction();
    for (const m of this.members) this.mixer.uncacheRoot(m.root);
    this.members.length = 0;
  }
}
