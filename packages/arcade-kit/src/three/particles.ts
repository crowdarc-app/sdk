import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  NormalBlending,
  type PerspectiveCamera,
  Points,
  ShaderMaterial,
  Vector2,
  type WebGLRenderer,
} from 'three';
import { allowedParticles, type Motion } from '../motion.ts';
import type { Vec3 } from '../view3d.ts';

/** The particle looks every game shares (as in the 2D kit). */
export type Preset3D =
  | 'confetti'
  | 'sparks'
  | 'boost'
  | 'hearts'
  | 'notes'
  | 'smoke'
  | 'stars'
  | 'mud';

export interface Burst3DOptions {
  count?: number;
  /** Colours to pick from (0xrrggbb); default: the preset's. */
  colors?: readonly number[];
  /** Multiplies the preset's speed. */
  speed?: number;
  /** Multiplies the preset's size (world units). */
  scale?: number;
  /** Spread the starting points over a sphere of this radius (world units). */
  radius?: number;
}

/** Shapes the shader draws: a soft disc, a square (confetti), a star. */
const DISC = 0;
const SQUARE = 1;
const STAR = 2;

interface Look {
  shape: number;
  colors: readonly number[];
  count: number;
  speed: number;
  up: number;
  gravity: number;
  drag: number;
  size: number;
  lifeMs: number;
  /** Grows (smoke) or shrinks over its life. */
  grow: number;
}

const LOOKS: Readonly<Record<Preset3D, Look>> = {
  confetti: {
    shape: SQUARE,
    colors: [0xec6a4c, 0x254fda, 0x7ccaa6, 0xf4d96c, 0xffffff],
    count: 60,
    speed: 7,
    up: 6,
    gravity: -6,
    drag: 1.4,
    size: 0.22,
    lifeMs: 2_400,
    grow: 0,
  },
  sparks: {
    shape: DISC,
    colors: [0xfff0a0, 0xffd34d, 0xffffff],
    count: 18,
    speed: 9,
    up: 2,
    gravity: -9,
    drag: 2.2,
    size: 0.16,
    lifeMs: 650,
    grow: -0.8,
  },
  boost: {
    shape: DISC,
    colors: [0x6f93ff, 0xffffff],
    count: 14,
    speed: 3,
    up: 5,
    gravity: 0,
    drag: 1.8,
    size: 0.2,
    lifeMs: 900,
    grow: -0.5,
  },
  hearts: {
    shape: DISC,
    colors: [0xff7aa8, 0xff4d7d, 0xffc2d6],
    count: 12,
    speed: 2,
    up: 3,
    gravity: 0.5,
    drag: 1.2,
    size: 0.28,
    lifeMs: 1_600,
    grow: 0,
  },
  notes: {
    shape: STAR,
    colors: [0xb48cff, 0x7ccaa6, 0xfff0a0],
    count: 10,
    speed: 2,
    up: 3,
    gravity: 0.3,
    drag: 1.2,
    size: 0.3,
    lifeMs: 1_500,
    grow: 0,
  },
  smoke: {
    shape: DISC,
    colors: [0xdcdee3, 0xc9d2de],
    count: 10,
    speed: 1.2,
    up: 1.2,
    gravity: 0.2,
    drag: 1,
    size: 0.6,
    lifeMs: 1_400,
    grow: 1.4,
  },
  stars: {
    shape: STAR,
    colors: [0xf4c534, 0xfff0a0, 0xffffff],
    count: 24,
    speed: 6,
    up: 3,
    gravity: -4,
    drag: 1.6,
    size: 0.32,
    lifeMs: 1_100,
    grow: -0.4,
  },
  mud: {
    shape: DISC,
    colors: [0x7a5230, 0x5e3d22, 0x9a6b40],
    count: 16,
    speed: 5,
    up: 4,
    gravity: -12,
    drag: 1,
    size: 0.2,
    lifeMs: 800,
    grow: 0,
  },
};

const VERTEX = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute float aShape;
attribute vec3 aColor;
uniform float uScale;
varying float vAlpha;
varying float vShape;
varying vec3 vColor;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = max(1.0, aSize * uScale / max(0.1, -mv.z));
  vAlpha = aAlpha;
  vShape = aShape;
  vColor = aColor;
}`;

const FRAGMENT = /* glsl */ `
varying float vAlpha;
varying float vShape;
varying vec3 vColor;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float a = 1.0;
  if (vShape < 0.5) {
    a = 1.0 - smoothstep(0.55, 1.0, length(p));
  } else if (vShape < 1.5) {
    a = step(max(abs(p.x), abs(p.y) * 1.6), 0.85);
  } else {
    float r = length(p);
    float t = atan(p.y, p.x);
    float edge = 0.55 + 0.4 * cos(5.0 * t);
    a = 1.0 - smoothstep(edge - 0.08, edge + 0.04, r);
  }
  a *= vAlpha;
  if (a < 0.02) discard;
  gl_FragColor = vec4(vColor, a);
  #include <colorspace_fragment>
}`;

/**
 * Particle bursts in the world (ADR-041): one pooled `Points` object, so every burst on screen is
 * one draw call; soft discs, confetti squares and stars drawn in the shader (no textures). Calm
 * mode and the quality level cut how many there are; the pool never grows past its budget.
 */
export class Particles3D {
  readonly points: Points;
  private readonly max: number;
  private alive = 0;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly col: Float32Array;
  private readonly size: Float32Array;
  private readonly baseSize: Float32Array;
  private readonly alpha: Float32Array;
  private readonly shape: Float32Array;
  private readonly life: Float32Array;
  private readonly age: Float32Array;
  private readonly grav: Float32Array;
  private readonly drag: Float32Array;
  private readonly grow: Float32Array;
  private readonly geometry: BufferGeometry;
  private readonly material: ShaderMaterial;
  private readonly motion: () => Readonly<Motion>;
  private readonly share: () => number;
  private readonly color = new Color();

  constructor(o: { max: number; motion: () => Readonly<Motion>; quality: () => number }) {
    this.max = o.max;
    this.motion = o.motion;
    this.share = o.quality;
    const n = o.max;
    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.col = new Float32Array(n * 3);
    this.size = new Float32Array(n);
    this.baseSize = new Float32Array(n);
    this.alpha = new Float32Array(n);
    this.shape = new Float32Array(n);
    this.life = new Float32Array(n);
    this.age = new Float32Array(n);
    this.grav = new Float32Array(n);
    this.drag = new Float32Array(n);
    this.grow = new Float32Array(n);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.pos, 3));
    g.setAttribute('aColor', new BufferAttribute(this.col, 3));
    g.setAttribute('aSize', new BufferAttribute(this.size, 1));
    g.setAttribute('aAlpha', new BufferAttribute(this.alpha, 1));
    g.setAttribute('aShape', new BufferAttribute(this.shape, 1));
    g.setDrawRange(0, 0);
    this.geometry = g;
    this.material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { uScale: { value: 600 } },
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
    });
    this.points = new Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;
    this.points.name = 'kit:particles';
  }

  /** Particles alive now. */
  get count(): number {
    return this.alive;
  }

  /** Glow instead of paint (sparks over a dark arena). */
  set additive(on: boolean) {
    this.material.blending = on ? AdditiveBlending : NormalBlending;
  }

  /** A burst of `preset` at `at`; returns how many particles it got (0 in calm mode for some). */
  burst(preset: Preset3D, at: Vec3, o: Burst3DOptions = {}): number {
    const look = LOOKS[preset];
    const motion = this.motion();
    if (preset === 'confetti' && !motion.confetti) return 0;
    const want = allowedParticles(Math.round((o.count ?? look.count) * this.share()), motion);
    const n = Math.min(want, this.max - this.alive);
    const colors = o.colors && o.colors.length > 0 ? o.colors : look.colors;
    const speed = look.speed * (o.speed ?? 1);
    const scale = o.scale ?? 1;
    const r = o.radius ?? 0;
    for (let k = 0; k < n; k++) {
      const i = this.alive++;
      // A random direction on the sphere, lifted by the preset's `up`.
      const u = Math.random() * 2 - 1;
      const t = Math.random() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      const dx = s * Math.cos(t);
      const dy = u;
      const dz = s * Math.sin(t);
      const sp = speed * (0.45 + Math.random() * 0.55);
      this.pos[i * 3] = at.x + dx * r * Math.random();
      this.pos[i * 3 + 1] = at.y + dy * r * Math.random();
      this.pos[i * 3 + 2] = at.z + dz * r * Math.random();
      this.vel[i * 3] = dx * sp;
      this.vel[i * 3 + 1] = dy * sp + look.up * (0.5 + Math.random() * 0.5);
      this.vel[i * 3 + 2] = dz * sp;
      this.color.setHex(colors[Math.floor(Math.random() * colors.length)] ?? 0xffffff);
      this.col[i * 3] = this.color.r;
      this.col[i * 3 + 1] = this.color.g;
      this.col[i * 3 + 2] = this.color.b;
      const sz = look.size * scale * (0.7 + Math.random() * 0.6);
      this.baseSize[i] = sz;
      this.size[i] = sz;
      this.alpha[i] = 1;
      this.shape[i] = look.shape;
      this.life[i] = look.lifeMs * (0.75 + Math.random() * 0.5);
      this.age[i] = 0;
      this.grav[i] = look.gravity;
      this.drag[i] = look.drag;
      this.grow[i] = look.grow;
    }
    return n;
  }

  /** @internal Each frame: move, fade, and drop the dead (swapped with the last alive). */
  update(dtMs: number, renderer: WebGLRenderer, camera: PerspectiveCamera): void {
    const dt = dtMs / 1000;
    let i = 0;
    while (i < this.alive) {
      this.age[i] = (this.age[i] ?? 0) + dtMs;
      const life = this.life[i] ?? 1;
      const age = this.age[i] ?? 0;
      if (age >= life) {
        this.kill(i);
        continue;
      }
      const k = Math.exp(-(this.drag[i] ?? 0) * dt);
      const j = i * 3;
      this.vel[j] = (this.vel[j] ?? 0) * k;
      this.vel[j + 1] = ((this.vel[j + 1] ?? 0) + (this.grav[i] ?? 0) * dt) * k;
      this.vel[j + 2] = (this.vel[j + 2] ?? 0) * k;
      this.pos[j] = (this.pos[j] ?? 0) + (this.vel[j] ?? 0) * dt;
      this.pos[j + 1] = (this.pos[j + 1] ?? 0) + (this.vel[j + 1] ?? 0) * dt;
      this.pos[j + 2] = (this.pos[j + 2] ?? 0) + (this.vel[j + 2] ?? 0) * dt;
      const f = age / life;
      this.size[i] = (this.baseSize[i] ?? 0) * Math.max(0.05, 1 + (this.grow[i] ?? 0) * f);
      this.alpha[i] = f < 0.7 ? 1 : 1 - (f - 0.7) / 0.3;
      i += 1;
    }
    const g = this.geometry;
    g.setDrawRange(0, this.alive);
    for (const name of ['position', 'aColor', 'aSize', 'aAlpha', 'aShape']) {
      const attr = g.getAttribute(name) as BufferAttribute;
      const item = attr.itemSize;
      attr.clearUpdateRanges();
      if (this.alive > 0) attr.addUpdateRange(0, this.alive * item);
      attr.needsUpdate = this.alive > 0;
    }
    // Point sizes are in world units: pixels per world unit at distance 1.
    const h = renderer.getDrawingBufferSize(SIZE).y;
    const uScale = this.material.uniforms.uScale;
    if (uScale) uScale.value = h / (2 * Math.tan((camera.fov * Math.PI) / 360));
  }

  clear(): void {
    this.alive = 0;
    this.geometry.setDrawRange(0, 0);
  }

  dispose(): void {
    this.points.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }

  private kill(i: number) {
    const last = this.alive - 1;
    if (i !== last) {
      for (const [a, w] of [
        [this.pos, 3],
        [this.vel, 3],
        [this.col, 3],
      ] as const)
        for (let c = 0; c < w; c++) a[i * w + c] = a[last * w + c] ?? 0;
      for (const a of [
        this.size,
        this.baseSize,
        this.alpha,
        this.shape,
        this.life,
        this.age,
        this.grav,
        this.drag,
        this.grow,
      ])
        a[i] = a[last] ?? 0;
    }
    this.alive = last;
  }
}

const SIZE = new Vector2();
