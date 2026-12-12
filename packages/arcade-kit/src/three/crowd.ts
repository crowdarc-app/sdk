import type { ActorProfile, TeamId } from '@platform/event-contracts';
import {
  CapsuleGeometry,
  Color,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Vector3,
} from 'three';
import type { TeamLook } from '../tones.ts';
import type { FacePhotos } from './photos.ts';

type Actor = Pick<ActorProfile, 'actorId' | 'avatar'>;

/** One member of a crowd: where it stands and whose face it shows. */
export interface CrowdMember {
  x: number;
  y: number;
  z: number;
  /** A viewer (their photo or generated face); null with `seed` for a house player. */
  actor?: Actor | null;
  seed?: string;
  /** Multiplies the crowd's face size (a leader bigger). */
  scale?: number;
  /** A ring in the team's colour round the face (and the body's colour). */
  team?: TeamId | null;
  /** A ring and body colour of its own (0xrrggbb), instead of a team's. */
  color?: number;
  hidden?: boolean;
}

export interface CrowdOptions {
  /** Most members at once (the instance buffers are this big). */
  max: number;
  /** Face diameter, world units (default 0.6). */
  faceSize?: number;
  /** A simple body (a capsule) under every face, instanced too (default false). */
  bodies?: boolean;
  /** Body colour when a member has no team or colour (default the kit's ink). */
  bodyColor?: number;
}

const FACE_VERTEX = /* glsl */ `
attribute vec4 aCell;
attribute vec4 aRing;
varying vec2 vUv;
varying vec4 vCell;
varying vec4 vRing;
void main() {
  // A billboard: the quad faces the camera, centred where the instance stands.
  vec4 center = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  float scale = length(instanceMatrix[0].xyz);
  center.xy += position.xy * scale;
  gl_Position = projectionMatrix * center;
  vUv = uv;
  vCell = aCell;
  vRing = aRing;
}`;

const FACE_FRAGMENT = /* glsl */ `
uniform sampler2D uAtlas;
varying vec2 vUv;
varying vec4 vCell;
varying vec4 vRing;
void main() {
  float d = length(vUv - 0.5);
  if (d > 0.5) discard;
  bool ring = vRing.a > 0.5;
  vec4 c;
  if (ring && d > 0.43) {
    c = vec4(vRing.rgb, 1.0);
  } else {
    // The face, a little smaller inside its ring.
    vec2 face = ring ? (vUv - 0.5) * 1.16 + 0.5 : vUv;
    c = texture2D(uAtlas, face * vCell.zw + vCell.xy);
    if (c.a < 0.5) {
      if (ring) c = vec4(vRing.rgb, 1.0);
      else discard;
    }
  }
  gl_FragColor = vec4(c.rgb, 1.0);
  #include <colorspace_fragment>
}`;

const M = new Matrix4();
const Q = new Quaternion();
const P = new Vector3();
const S = new Vector3();
const C = new Color();
const HIDDEN = new Matrix4().makeScale(0, 0, 0);

/**
 * A crowd of viewers in 3D (ADR-041): every face is a camera-facing billboard reading the face
 * atlas, all of them one instanced draw call, with an optional ring in the team's colour; optional
 * bodies are a second instanced draw call. Members are set by index (`set(i, member)`), so a game
 * moves hundreds of players for the price of a few. Crowds never cast shadows.
 */
export class Crowd {
  readonly faces: InstancedMesh;
  readonly bodies: InstancedMesh | null;
  readonly max: number;
  private readonly cells: InstancedBufferAttribute;
  private readonly rings: InstancedBufferAttribute;
  private readonly who: ({ actor: Actor | null; seed?: string } | null)[];
  private readonly photos: FacePhotos;
  private readonly teams: Record<TeamId, TeamLook>;
  private readonly size: number;
  private readonly bodyColor: number;
  private seen = -1;
  private n = 0;

  constructor(photos: FacePhotos, teams: Record<TeamId, TeamLook>, o: CrowdOptions) {
    this.photos = photos;
    this.teams = teams;
    this.max = Math.max(1, Math.floor(o.max));
    this.size = o.faceSize ?? 0.6;
    this.bodyColor = o.bodyColor ?? 0x1d2433;
    this.who = new Array(this.max).fill(null);
    const quad = new PlaneGeometry(1, 1);
    this.cells = new InstancedBufferAttribute(new Float32Array(this.max * 4), 4);
    this.rings = new InstancedBufferAttribute(new Float32Array(this.max * 4), 4);
    this.cells.setUsage(DynamicDrawUsage);
    this.rings.setUsage(DynamicDrawUsage);
    quad.setAttribute('aCell', this.cells);
    quad.setAttribute('aRing', this.rings);
    const material = new ShaderMaterial({
      vertexShader: FACE_VERTEX,
      fragmentShader: FACE_FRAGMENT,
      uniforms: { uAtlas: { value: photos.atlas } },
    });
    this.faces = new InstancedMesh(quad, material, this.max);
    this.faces.instanceMatrix.setUsage(DynamicDrawUsage);
    this.faces.frustumCulled = false;
    this.faces.count = 0;
    this.faces.name = 'kit:crowd-faces';
    if (o.bodies) {
      const body = new CapsuleGeometry(0.22, 0.36, 3, 8);
      body.translate(0, 0.4, 0);
      const mat = new MeshStandardMaterial({ roughness: 0.7 });
      this.bodies = new InstancedMesh(body, mat, this.max);
      this.bodies.instanceMatrix.setUsage(DynamicDrawUsage);
      this.bodies.frustumCulled = false;
      this.bodies.count = 0;
      this.bodies.name = 'kit:crowd-bodies';
      for (let i = 0; i < this.max; i++) this.bodies.setColorAt(i, C.setHex(this.bodyColor));
    } else this.bodies = null;
  }

  /** Members drawn: indexes 0 .. count - 1. */
  get count(): number {
    return this.n;
  }

  set count(n: number) {
    this.n = Math.max(0, Math.min(this.max, Math.floor(n)));
    this.faces.count = this.n;
    if (this.bodies) this.bodies.count = this.n;
  }

  /** Place member `i` (raises `count` to include it). */
  set(i: number, m: CrowdMember): void {
    if (i < 0 || i >= this.max) return;
    if (i >= this.n) this.count = i + 1;
    if (m.hidden) {
      this.faces.setMatrixAt(i, HIDDEN);
      this.bodies?.setMatrixAt(i, HIDDEN);
      this.who[i] = null;
      this.faces.instanceMatrix.needsUpdate = true;
      if (this.bodies) this.bodies.instanceMatrix.needsUpdate = true;
      return;
    }
    const s = this.size * (m.scale ?? 1);
    const bodyH = this.bodies ? 0.8 * (m.scale ?? 1) : 0;
    P.set(m.x, m.y + bodyH + s / 2, m.z);
    S.set(s, s, s);
    M.compose(P, Q, S);
    this.faces.setMatrixAt(i, M);
    this.faces.instanceMatrix.needsUpdate = true;
    const who = { actor: m.actor ?? null, ...(m.seed !== undefined && { seed: m.seed }) };
    this.who[i] = who;
    this.writeCell(i, who.actor, who.seed);
    const ring = m.color ?? (m.team ? this.teams[m.team].colors.main : null);
    if (ring !== null) C.setHex(ring);
    this.rings.setXYZW(i, C.r, C.g, C.b, ring === null ? 0 : 1);
    this.rings.needsUpdate = true;
    if (this.bodies) {
      P.set(m.x, m.y, m.z);
      S.setScalar(m.scale ?? 1);
      M.compose(P, Q, S);
      this.bodies.setMatrixAt(i, M);
      this.bodies.instanceMatrix.needsUpdate = true;
      this.bodies.setColorAt(i, C.setHex(ring ?? this.bodyColor));
      if (this.bodies.instanceColor) this.bodies.instanceColor.needsUpdate = true;
    }
  }

  /** Move member `i` only (its face stays). Cheaper than `set` for a crowd that walks. */
  move(i: number, x: number, y: number, z: number, scale = 1): void {
    if (i < 0 || i >= this.n || !this.who[i]) return;
    const s = this.size * scale;
    const bodyH = this.bodies ? 0.8 * scale : 0;
    P.set(x, y + bodyH + s / 2, z);
    S.set(s, s, s);
    this.faces.setMatrixAt(i, M.compose(P, Q, S));
    this.faces.instanceMatrix.needsUpdate = true;
    if (this.bodies) {
      P.set(x, y, z);
      S.setScalar(scale);
      this.bodies.setMatrixAt(i, M.compose(P, Q, S));
      this.bodies.instanceMatrix.needsUpdate = true;
    }
  }

  /** @internal Each frame: faces whose photo arrived are looked up again. */
  tick(): void {
    const v = this.photos.version;
    if (v === this.seen) return;
    this.seen = v;
    for (let i = 0; i < this.n; i++) {
      const w = this.who[i];
      if (w) this.writeCell(i, w.actor, w.seed);
    }
  }

  dispose(): void {
    this.faces.removeFromParent();
    this.faces.geometry.dispose();
    (this.faces.material as ShaderMaterial).dispose();
    this.faces.dispose();
    if (this.bodies) {
      this.bodies.removeFromParent();
      this.bodies.geometry.dispose();
      (this.bodies.material as MeshStandardMaterial).dispose();
      this.bodies.dispose();
    }
  }

  private writeCell(i: number, actor: Actor | null, seed?: string) {
    const c = this.photos.cell(actor, seed);
    this.cells.setXYZW(i, c.u, c.v, c.su, c.sv);
    this.cells.needsUpdate = true;
  }
}
