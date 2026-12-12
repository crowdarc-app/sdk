import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  BackSide,
  Color,
  Fog,
  HalfFloatType,
  Mesh,
  NeutralToneMapping,
  NoToneMapping,
  type PerspectiveCamera,
  PMREMGenerator,
  type Scene,
  ShaderMaterial,
  SphereGeometry,
  type Texture,
  type ToneMapping,
  Vector2,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

/**
 * How the kit makes a 3D game look finished by default (ADR-041): soft image-based light from a
 * studio room (the `environment`), filmic tone mapping that keeps the brand's colours (`neutral`),
 * soft shadows, a gradient sky with fog, and, when a game asks, a glow on bright things on PCs
 * (`bloom`, high quality only, never on phones or over a camera). A game tunes it with `stage.look({ ... })`; the
 * look of the first version (flat light, no tone mapping) is `{ environment: 0, toneMapping:
 * 'none', bloom: 0 }`.
 */
export interface Look3D {
  /** Strength of the studio room's light on every PBR material; 0 turns it off. */
  environment: number;
  toneMapping: 'neutral' | 'aces' | 'agx' | 'none';
  /** Brightness after tone mapping (1 = as lit). */
  exposure: number;
  /**
   * Glow strength on bright pixels, high quality only (default 0: off). Opt in per game: on a
   * bright daytime scene everything near white glows and the picture turns hazy.
   */
  bloom: number;
  /**
   * How bright a pixel must be to glow, before tone mapping (default 2): sun-lit white surfaces
   * reach about 1.5–2, so only emissive accents (`emissiveIntensity` 4+) and what the game makes
   * brighter glow. Lower it only on a dark scene (a night arena, a dance floor).
   */
  bloomThreshold: number;
}

export const DEFAULT_LOOK: Readonly<Look3D> = {
  environment: 0.5,
  toneMapping: 'neutral',
  exposure: 1,
  bloom: 0,
  bloomThreshold: 2,
};

export const TONE_MAPPING: Readonly<Record<Look3D['toneMapping'], ToneMapping>> = {
  neutral: NeutralToneMapping,
  aces: ACESFilmicToneMapping,
  agx: AgXToneMapping,
  none: NoToneMapping,
};

/**
 * The studio room as an environment map (prefiltered once on the GPU, a few ms): soft light and
 * reflections on every `MeshStandardMaterial` without extra lights. Returns the texture and its
 * GPU bytes (half-float), to count against the budget.
 */
export function studioEnvironment(renderer: WebGLRenderer): { texture: Texture; bytes: number } {
  const pmrem = new PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const target = pmrem.fromScene(room, 0.04);
  room.dispose();
  pmrem.dispose();
  const img = target.texture.image as { width?: number; height?: number };
  return { texture: target.texture, bytes: (img.width ?? 768) * (img.height ?? 1024) * 8 };
}

/** The glow pipeline: the scene into a multisampled half-float target, bloom, then the output. */
export class Glow {
  readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly render: RenderPass;

  constructor(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, look: Look3D) {
    const size = renderer.getDrawingBufferSize(new Vector2());
    const target = new WebGLRenderTarget(size.x, size.y, { type: HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(renderer, target);
    this.render = new RenderPass(scene, camera);
    this.bloom = new UnrealBloomPass(
      new Vector2(size.x, size.y),
      look.bloom,
      0.45,
      look.bloomThreshold,
    );
    this.composer.addPass(this.render);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.resize(renderer);
  }

  set(look: Look3D): void {
    this.bloom.strength = look.bloom;
    this.bloom.threshold = look.bloomThreshold;
  }

  resize(renderer: WebGLRenderer): void {
    const css = renderer.getSize(new Vector2());
    this.composer.setPixelRatio(renderer.getPixelRatio());
    this.composer.setSize(css.x, css.y);
  }

  draw(dtMs: number): void {
    this.composer.render(dtMs / 1000);
  }

  dispose(): void {
    this.bloom.dispose();
    this.composer.dispose();
  }
}

export interface SkyOptions {
  /** Colour overhead, at the horizon, and below it (0xrrggbb). */
  top?: number;
  horizon?: number;
  bottom?: number;
  /** How quickly the top colour takes over above the horizon (default 0.6). */
  softness?: number;
  /** Fog in the horizon's colour, from `near` to `far` world units (null: none). */
  fog?: { near: number; far: number } | null;
}

const SKY_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

/**
 * The sky's uniforms, `uTop`, `uHorizon`, `uBottom` (colours) and `uSoft`: a game may change them
 * on the returned mesh's material (a sky that turns red in a boss's rage phase). Their names are
 * part of the kit's contract and stay.
 */
const SKY_FRAGMENT = /* glsl */ `
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uBottom;
uniform float uSoft;
varying vec3 vDir;
void main() {
  float h = vDir.y;
  vec3 c = h > 0.0
    ? mix(uHorizon, uTop, pow(clamp(h, 0.0, 1.0), uSoft))
    : mix(uHorizon, uBottom, clamp(-h * 3.0, 0.0, 1.0));
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;

/**
 * A gradient sky dome that follows the camera (never clipped, drawn behind everything), with
 * optional fog in the horizon's colour so the world fades into it. Colours are not tone-mapped:
 * the sky is the colour asked for.
 */
export function makeSky(o: SkyOptions = {}): { mesh: Mesh; fog: Fog | null } {
  const material = new ShaderMaterial({
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT,
    uniforms: {
      uTop: { value: new Color(o.top ?? 0x5fb4f0) },
      uHorizon: { value: new Color(o.horizon ?? 0xd8f0ff) },
      uBottom: { value: new Color(o.bottom ?? 0x9fcf8a) },
      uSoft: { value: o.softness ?? 0.6 },
    },
    side: BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    toneMapped: false,
  });
  const mesh = new Mesh(new SphereGeometry(100, 32, 16), material);
  mesh.name = 'kit:sky';
  mesh.renderOrder = -1000;
  mesh.frustumCulled = false;
  const fog = o.fog ? new Fog(o.horizon ?? 0xd8f0ff, o.fog.near, o.fog.far) : null;
  return { mesh, fog };
}
