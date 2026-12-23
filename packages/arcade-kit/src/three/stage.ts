import type { GameHardware } from '@platform/event-contracts';
import { DESIGN, type Zones } from '@platform/scene-kit';
import {
  type Color,
  DirectionalLight,
  HemisphereLight,
  type Material,
  type Mesh,
  type Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  type Texture,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { FpsGovernor, percentile, resolutionFor, TextureBudget } from '../governor.ts';
import { checkGpu, gpuIssue } from '../gpu.ts';
import { type GpuRequirement, gpuProfile, requiresGpu } from '../hardware.ts';
import { type Motion, motionFor } from '../motion.ts';
import {
  type RenderPreference,
  type RenderProfile,
  rendererClass,
  renderPlan,
  renderPreference,
} from '../render-profile.ts';
import {
  type Budgets3D,
  budgets3dFor,
  CameraRig,
  QUALITY,
  type Quality,
  QualityGovernor,
  type QualityLevel,
  type Rect,
  viewOffsetFor,
} from '../view3d.ts';
import {
  DEFAULT_LOOK,
  Glow,
  type Look3D,
  makeSky,
  type SkyOptions,
  studioEnvironment,
  TONE_MAPPING,
} from './look.ts';

export interface Stage3DOptions {
  /** The element the canvas goes in: 1080 × `height` design px, scaled by the page's frame. */
  host: HTMLElement;
  height: number;
  /** The frame's CSS scale (design px → CSS px), for the drawing resolution. */
  scale: number;
  zones: Zones;
  calm: boolean;
  /** A frame-rate cap from the link (`fps=30`). */
  maxFps?: number;
  profile?: 'phone' | 'desktop';
  /** No background: the game over a camera (OBS `transparent=1`). */
  transparent?: boolean;
  /** Defaults to auto. Named profiles take precedence over the legacy quality option. */
  renderProfile?: RenderPreference;
  hardware?: GameHardware;
  /** Legacy starting quality. */
  quality?: QualityLevel;
  /** What to give up on a CPU renderer (`Arcade3DModule.software`). */
  software?: SoftwareDraw;
}

/**
 * How a game draws when the browser has no GPU and draws WebGL on the CPU (SwiftShader, llvmpipe:
 * the cloud render worker, OBS on a PC without a GPU). Every pixel costs there: a 1080×1920 frame
 * of a full 3D scene takes ~130 ms; at half the size and low quality, ~33 ms.
 */
export interface SoftwareDraw {
  /**
   * Draw the 3D at this share of the frame's size (0.25–1; 0.5 is a quarter of the pixels), scaled
   * up by the page. The HTML on top (HUD, names, receipts) stays sharp. Multisampling is off, and
   * the quality is `low` (no shadows, no glow) unless the link asks for another.
   */
  scale: number;
}

export interface Stage3DStats {
  fps: number;
  target: number;
  workMs: number;
  workP95Ms: number;
  frames: number;
  resolution: number;
  /** The requested setting, resolved ceiling and actual level after adaptation. */
  preference: RenderPreference;
  gpu?: { requirement: GpuRequirement['requirement']; recommended: RenderProfile; frameMs: number };
  renderProfile: RenderProfile;
  maxFps: number;
  quality: QualityLevel;
  qualitySwitches: number;
  governorSwitches: number;
  /** Draw calls and triangles of the last frame drawn. */
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  /** Texture memory the kit counted (pack art, model textures, the face atlas), MB. */
  textureMb: number;
  paused: boolean;
  /** The look in use: environment light, tone mapping, and whether the glow draws now. */
  look: { environment: boolean; toneMapping: Look3D['toneMapping']; glow: boolean; sky: boolean };
  /** Estimated GPU memory for postprocessing in MiB, separate from `textureMb`. */
  glowMb: number;
  /** WebGL is drawn on the CPU (no GPU), and the share of the frame's size the 3D is drawn at. */
  software: { renderer: boolean; scale: number };
}

type RendererClass = ReturnType<typeof rendererClass>;
let detected: RendererClass | undefined;

/** Probe once, including for games without a custom software resolution scale. */
function detectRenderer(): RendererClass {
  if (detected) return detected;
  if (typeof document === 'undefined') return 'unknown';
  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = document
      .createElement('canvas')
      .getContext('webgl2', { powerPreference: 'high-performance' });
    if (gl) {
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      detected = rendererClass(
        String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)),
      );
    }
  } catch {
    // Renderer details can be withheld by the browser.
  } finally {
    try {
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {}
  }
  return detected ?? 'unknown';
}

export function softwareRenderer(): boolean {
  return detectRenderer() === 'software';
}

/** The share of the frame's size to draw at: `software.scale` on a CPU renderer, else 1. */
export function softwareScale(software: SoftwareDraw | undefined, cpu: boolean): number {
  if (!software || !cpu) return 1;
  return Math.max(0.25, Math.min(1, software.scale || 1));
}

/** WebGL2 is not available, or three.js could not start on it. The page draws the scene. */
export class Arcade3DUnavailable extends Error {}

/** Whether this browser can draw the 3D kit at all (WebGL2), without making a renderer. */
export function canDraw3D(): boolean {
  try {
    if (typeof document === 'undefined') return false;
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
}

type FrameFn = (dtMs: number, nowMs: number) => void;

/**
 * The 1080-wide design frame drawn by three.js: a scene, a perspective camera driven by the rig,
 * and a loop that keeps itself cheap. 60 fps dropping to 30 when frames take too long (judged on
 * work per frame), quality stepping down from `high` (shadows, antialiasing, 2×) to `low` (no
 * shadows or post, 1.25×) when even 30 is too much, paused while the page is hidden, drawn at the
 * device pixels the frame covers. Calm mode (`motion`) removes shake, flashes, punches and drift.
 */
export class Stage3D {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly rig = new CameraRig();
  readonly width = DESIGN.width;
  height: number;
  zones: Zones;
  readonly profile: 'phone' | 'desktop';
  readonly budgets: Budgets3D;
  /** Every texture the kit loads is counted here (the face atlas keeps its 8 MB). */
  readonly budget: TextureBudget;
  readonly canvas: HTMLCanvasElement;
  private readonly flashEl: HTMLDivElement;
  private flashLevel = 0;
  private scale: number;
  private readonly cpu: boolean;
  private readonly drawScale: number;
  private calm: boolean;
  private reduced: boolean;
  private motionNow: Readonly<Motion>;
  private qualityNow: Readonly<Quality>;
  private readonly hardware: RendererClass;
  private readonly gpu?: {
    requirement: GpuRequirement;
    recommended: RenderProfile;
    frameMs: number;
  };
  private readonly fpsCap: number | undefined;
  private preference: RenderPreference;
  private plan: ReturnType<typeof renderPlan>;
  private fpsGov: FpsGovernor;
  private qualityGov: QualityGovernor;
  private readonly frames = new Set<FrameFn>();
  private readonly qualityListeners = new Set<(q: QualityLevel) => void>();
  private readonly lostListeners = new Set<() => void>();
  private rect: Rect;
  private raf = 0;
  private last = Number.NaN;
  private clock = 0;
  private drawn = 0;
  private recent: [number, number][] = [];
  private lastCalls = 0;
  private lastTriangles = 0;
  private destroyed = false;
  private lost = false;
  private readonly transparent: boolean;
  private lookNow: Look3D = { ...DEFAULT_LOOK };
  private env: { texture: Texture; bytes: number } | null = null;
  private glow: Glow | null = null;
  private glowOn = false;
  private skyMesh: Mesh | null = null;
  private readonly onVisibility = () => this.wake();
  private dprQuery: MediaQueryList | null = null;
  /** The window moved to a screen with another pixel ratio: draw at the new one. */
  private readonly onDpr = () => {
    this.watchDpr();
    this.renderer.setPixelRatio(this.resolution());
    this.renderer.setSize(this.width, this.height, true);
    this.resizeGlow();
  };
  private readonly onLost = (e: Event) => {
    e.preventDefault();
    this.lost = true;
    for (const fn of this.lostListeners) fn();
  };

  constructor(o: Stage3DOptions) {
    this.height = o.height;
    this.zones = o.zones;
    this.scale = o.scale;
    this.calm = o.calm;
    this.profile = o.profile ?? 'desktop';
    this.budgets = budgets3dFor(this.profile);
    this.budget = new TextureBudget(this.budgets.textureBytes);
    this.reduced =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.motionNow = motionFor({ calm: this.calm, reducedMotion: this.reduced });
    if (requiresGpu(o.hardware)) {
      const decision = checkGpu(o.hardware);
      if (!decision.ok) throw new Arcade3DUnavailable(decision.reason);
      this.gpu = {
        requirement: o.hardware,
        recommended: decision.recommended,
        frameMs: decision.frameMs,
      };
    }
    this.hardware = detectRenderer();
    this.cpu = this.hardware === 'software';
    this.drawScale = softwareScale(o.software, this.cpu);
    this.fpsCap = o.maxFps;
    this.preference = o.renderProfile ?? renderPreference(o.quality);
    this.plan = this.renderingPlan(this.preference);
    this.qualityNow = QUALITY[this.plan.quality];
    this.qualityGov = new QualityGovernor(this.plan.quality);
    this.fpsGov = new FpsGovernor({ max: this.plan.maxFps });
    this.rect = { x: 0, y: o.zones.top, w: this.width, h: o.height - o.zones.top - o.zones.bottom };
    this.transparent = o.transparent ?? false;

    if (!canDraw3D()) throw new Arcade3DUnavailable('WebGL2 is not available');
    this.canvas = document.createElement('canvas');
    try {
      this.renderer = new WebGLRenderer({
        canvas: this.canvas,
        // WebGL fixes multisampling at context creation. Keep software drawing single-sampled.
        antialias: this.profile === 'desktop' && !this.cpu && this.plan.profile === 'ultra',
        alpha: o.transparent ?? false,
        powerPreference: this.gpu || this.profile === 'desktop' ? 'high-performance' : 'default',
        failIfMajorPerformanceCaveat: !!this.gpu,
        preserveDrawingBuffer: false,
        stencil: false,
      });
    } catch (err) {
      throw new Arcade3DUnavailable(
        `three.js could not start: ${err instanceof Error ? err.message : 'failed'}`,
      );
    }
    if (this.gpu) {
      const issue = gpuIssue(
        this.renderer.getContext() as WebGL2RenderingContext,
        this.gpu.requirement,
      );
      if (issue) {
        this.renderer.dispose();
        this.renderer.forceContextLoss();
        throw new Arcade3DUnavailable(issue);
      }
    }
    this.renderer.setClearColor(0x000000, o.transparent ? 0 : 1);
    this.renderer.shadowMap.type = PCFShadowMap;
    // Counted per frame by the stage (the glow draws in several passes).
    this.renderer.info.autoReset = false;
    try {
      this.env = studioEnvironment(this.renderer);
      this.budget.take('kit:environment', this.env.bytes);
    } catch {
      this.env = null;
    }
    this.applyLook();
    this.camera = new PerspectiveCamera(40, this.width / this.height, 0.1, 400);
    this.canvas.addEventListener('webglcontextlost', this.onLost);
    o.host.appendChild(this.canvas);
    this.flashEl = document.createElement('div');
    this.flashEl.style.cssText =
      'position:absolute;inset:0;pointer-events:none;background:#fff;opacity:0;';
    o.host.appendChild(this.flashEl);
    this.applyQuality();
    this.resize(o.height, o.scale, o.zones);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.watchDpr();
    this.raf = requestAnimationFrame(this.tick);
  }

  private watchDpr() {
    this.dprQuery?.removeEventListener('change', this.onDpr);
    if (typeof matchMedia !== 'function' || typeof devicePixelRatio !== 'number') return;
    this.dprQuery = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
    this.dprQuery.addEventListener('change', this.onDpr, { once: true });
  }

  /**
   * Where a world point is drawn, in design px of the frame (1080 wide), with the camera of the
   * last frame drawn: check that what matters sits inside `play` (QA, tests), or place a DOM hint.
   */
  toDesign(p: { x: number; y: number; z: number }): { x: number; y: number; behind: boolean } {
    const v = TMP.set(p.x, p.y, p.z).project(this.camera);
    return {
      x: ((v.x + 1) / 2) * this.width,
      y: ((1 - v.y) / 2) * this.height,
      behind: v.z > 1,
    };
  }

  /** What may move now (calm mode, reduced motion). */
  get motion(): Readonly<Motion> {
    return this.motionNow;
  }

  private renderingPlan(request: RenderPreference) {
    const preference = this.gpu
      ? gpuProfile(this.gpu.requirement, this.gpu.recommended, request)
      : request;
    return renderPlan(preference, this.profile, this.hardware, this.fpsCap);
  }

  /** Change rendering in place. Keep the scene, match, clocks and viewer selection intact. */
  setRenderProfile(preference: RenderPreference) {
    if (preference === this.preference) return;
    this.preference = preference;
    this.plan = this.renderingPlan(preference);
    this.fpsGov = new FpsGovernor({ max: this.plan.maxFps });
    this.qualityGov = new QualityGovernor(this.plan.quality);
    this.setLevel(this.plan.quality);
  }

  get quality(): Readonly<Quality> {
    return this.qualityNow;
  }

  /** The kit's clock, ms (pauses with the page). */
  get now(): number {
    return this.clock;
  }

  /** The play area the camera centres on (design px), set by the kit from the room. */
  get play(): Rect {
    return this.rect;
  }

  setPlay(rect: Rect): void {
    this.rect = rect;
  }

  /** Called every frame before drawing; returns a function that stops it. */
  onFrame(fn: FrameFn): () => void {
    this.frames.add(fn);
    return () => this.frames.delete(fn);
  }

  onQuality(fn: (q: QualityLevel) => void): () => void {
    this.qualityListeners.add(fn);
    return () => this.qualityListeners.delete(fn);
  }

  /** The WebGL context was lost: the page draws the scene instead. */
  onContextLost(fn: () => void): () => void {
    this.lostListeners.add(fn);
    return () => this.lostListeners.delete(fn);
  }

  resize(height: number, scale: number, zones: Zones): void {
    this.height = height;
    this.scale = scale;
    this.zones = zones;
    this.camera.aspect = this.width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(this.resolution());
    // The canvas is design px in CSS; the page's frame scales it.
    this.renderer.setSize(this.width, height, true);
    this.resizeGlow();
  }

  setCalm(calm: boolean): void {
    this.calm = calm;
    this.motionNow = motionFor({ calm, reducedMotion: this.reduced });
    if (calm) this.flashLevel = 0;
  }

  /** A white (or coloured) flash over the frame; none in calm mode or with reduced motion. */
  flash(strength = 0.5, color = '#ffffff'): void {
    const s = strength * this.motionNow.flash;
    if (s <= 0) return;
    this.flashEl.style.background = color;
    this.flashLevel = Math.min(0.85, Math.max(this.flashLevel, s));
  }

  /**
   * The kit's default lights: a sky-to-ground fill and one sun that casts shadows when the quality
   * allows. `shadowSize`: the world size the sun's shadows cover around `target`.
   */
  lights(
    o: {
      sky?: number;
      ground?: number;
      sun?: number;
      fill?: number;
      intensity?: number;
      shadowSize?: number;
      from?: { x: number; y: number; z: number };
    } = {},
  ): { hemi: HemisphereLight; sun: DirectionalLight } {
    // With the studio room's light on, the fill is lower (the room already lights every side).
    // Strong values of a game's own on top of it wash the scene out: pass colours, keep the levels.
    const room = this.scene.environment !== null;
    const hemi = new HemisphereLight(
      o.sky ?? 0xdff1ff,
      o.ground ?? 0x6b5a48,
      o.fill ?? (room ? 0.55 : 1.4),
    );
    const sun = new DirectionalLight(o.sun ?? 0xfff2dc, o.intensity ?? (room ? 2.4 : 2.2));
    const from = o.from ?? { x: 6, y: 12, z: 8 };
    sun.position.set(from.x, from.y, from.z);
    const size = o.shadowSize ?? 24;
    const cam = sun.shadow.camera;
    cam.left = -size / 2;
    cam.right = size / 2;
    cam.top = size / 2;
    cam.bottom = -size / 2;
    cam.near = 0.5;
    cam.far = 80;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
    sun.castShadow = this.qualityNow.shadows;
    sun.userData.kitSun = true;
    this.scene.add(hemi, sun, sun.target);
    this.applyQuality();
    return { hemi, sun };
  }

  /**
   * Tune the look (ADR-041): the studio room's light (`environment`, 0 off), tone mapping,
   * exposure, and the glow on bright things (`bloom`, 0 off; drawn on high quality only, never on
   * phones or over a camera). Only the fields given change.
   */
  look(o: Partial<Look3D>): Readonly<Look3D> {
    // Only creating/removing a focus pass changes the attachment layout.
    // Racking focus during play reuses the allocated buffers.
    if ('focus' in o && !!o.focus !== !!this.lookNow.focus) {
      this.releaseGlow();
    }
    this.lookNow = { ...this.lookNow, ...o };
    this.applyLook();
    if (this.glow && !this.canUseGlow()) this.releaseGlow();
    this.glow?.set(this.lookNow);
    return this.lookNow;
  }

  /**
   * A gradient sky dome behind everything, following the camera, with optional fog in the
   * horizon's colour. A second call replaces the first. Over a camera (transparent page) there is
   * no sky and no fog: the mesh is returned hidden.
   */
  sky(o: SkyOptions = {}): Mesh {
    if (this.skyMesh) {
      this.skyMesh.removeFromParent();
      this.skyMesh.geometry.dispose();
      (this.skyMesh.material as Material).dispose();
    }
    const { mesh, fog } = makeSky(o);
    this.skyMesh = mesh;
    if (this.transparent) {
      mesh.visible = false;
      return mesh;
    }
    this.scene.add(mesh);
    this.scene.fog = fog;
    if (o.horizon !== undefined) this.renderer.setClearColor(o.horizon, 1);
    return mesh;
  }

  /** Set the scene's background colour (none when the page is transparent). */
  background(color: number | Color): void {
    if (this.renderer.getClearAlpha() === 0) return;
    this.renderer.setClearColor(color, 1);
  }

  stats(): Stage3DStats {
    const now = performance.now();
    const second = this.recent.filter(([t]) => t >= now - 1000);
    const work = second.map(([, w]) => w);
    const info = this.renderer.info;
    return {
      fps: second.length,
      target: this.fpsGov.target,
      workMs: round2(work.reduce((a, b) => a + b, 0) / Math.max(1, work.length)),
      workP95Ms: round2(percentile(work, 0.95)),
      frames: this.drawn,
      resolution: this.renderer.getPixelRatio(),
      preference: this.preference,
      ...(this.gpu && {
        gpu: {
          requirement: this.gpu.requirement.requirement,
          recommended: this.gpu.recommended,
          frameMs: round2(this.gpu.frameMs),
        },
      }),
      renderProfile: this.plan.profile,
      maxFps: this.fpsGov.max,
      quality: this.qualityNow.level,
      qualitySwitches: this.qualityGov.switches,
      governorSwitches: this.fpsGov.switches,
      drawCalls: this.lastCalls,
      triangles: this.lastTriangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      textureMb: round2(this.budget.used / 2 ** 20),
      paused: typeof document !== 'undefined' && document.hidden,
      software: { renderer: this.cpu, scale: this.drawScale },
      glowMb: this.glow
        ? round2(
            glowBytes(
              this.renderer.getDrawingBufferSize(PX).x * PX.y,
              !!this.lookNow.focus,
              this.glow.drewBloom,
            ) /
              2 ** 20,
          )
        : 0,
      look: {
        environment: this.scene.environment !== null,
        toneMapping: this.lookNow.toneMapping,
        glow: this.glowOn,
        sky: this.skyMesh?.visible === true,
      },
    };
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.dprQuery?.removeEventListener('change', this.onDpr);
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.frames.clear();
    this.glow?.dispose();
    this.env?.texture.dispose();
    disposeTree(this.scene);
    this.renderer.dispose();
    // Give the GPU memory back now (a stream link page swaps games without reloading).
    if (!this.lost) this.renderer.forceContextLoss();
    this.canvas.remove();
    this.flashEl.remove();
  }

  private applyLook(): void {
    const look = this.lookNow;
    const tone = TONE_MAPPING[look.toneMapping];
    if (this.renderer.toneMapping !== tone) {
      this.renderer.toneMapping = tone;
      // Tone mapping is compiled into each material: recompile once.
      this.scene.traverse((o) => {
        const m = (o as Mesh).material as Material | Material[] | undefined;
        if (!m) return;
        for (const x of Array.isArray(m) ? m : [m]) x.needsUpdate = true;
      });
    }
    this.renderer.toneMappingExposure = look.exposure;
    this.scene.environment = this.env && look.environment > 0 ? this.env.texture : null;
    this.scene.environmentIntensity = look.environment;
  }

  private resolution(): number {
    const r = resolutionFor(
      this.scale,
      typeof devicePixelRatio === 'number' ? devicePixelRatio : 1,
      this.qualityNow.resolution,
    );
    return this.drawScale === 1 ? r : Math.max(0.2, Math.round(r * this.drawScale * 20) / 20);
  }

  private applyQuality(): void {
    const q = this.qualityNow;
    const shadows = q.shadows;
    if (this.renderer.shadowMap.enabled !== shadows) {
      this.renderer.shadowMap.enabled = shadows;
      // Materials compile differently with shadows on: recompile once.
      this.scene.traverse((o) => {
        const m = (o as Mesh).material as Material | Material[] | undefined;
        if (!m) return;
        for (const x of Array.isArray(m) ? m : [m]) x.needsUpdate = true;
      });
    }
    this.scene.traverse((o) => {
      if (o.userData.kitSun && 'shadow' in o) {
        const sun = o as DirectionalLight;
        sun.castShadow = shadows;
        // Soft edges: wider on high quality (PCF filtering over the shadow map).
        sun.shadow.radius = q.level === 'high' ? 4 : 2;
        if (shadows && sun.shadow.mapSize.x !== q.shadowMapPx) {
          sun.shadow.mapSize.set(q.shadowMapPx, q.shadowMapPx);
          sun.shadow.map?.dispose();
          sun.shadow.map = null;
        }
      }
    });
  }

  private wake() {
    if (typeof document !== 'undefined' && !document.hidden && !this.destroyed) {
      // Back from hidden: the pause is not a slow frame.
      this.last = Number.NaN;
    }
  }

  private readonly tick = (t: number) => {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this.tick);
    if (this.lost || (typeof document !== 'undefined' && document.hidden)) return;
    if (Number.isNaN(this.last)) this.last = t - 1000 / 60;
    const interval = t - this.last;
    // Draw at the governor's rate: skip a display frame that comes too early (a 2 ms slack).
    if (interval < 1000 / this.fpsGov.target - 2) return;
    this.last = t;
    const dt = Math.min(100, interval);
    this.clock += dt;
    const started = performance.now();
    for (const fn of this.frames) fn(dt, this.clock);
    this.draw(dt);
    const work = performance.now() - started;
    this.drawn += 1;
    this.recent.push([started, work]);
    if (this.recent.length > 240) this.recent.splice(0, this.recent.length - 240);
    this.fpsGov.sample(interval, work, started);
    this.setLevel(this.qualityGov.sample(work, this.fpsGov.target, started, interval));
  };

  private setLevel(level: QualityLevel) {
    if (level !== this.qualityNow.level) {
      this.qualityNow = QUALITY[level];
      this.applyQuality();
      this.renderer.setPixelRatio(this.resolution());
      this.renderer.setSize(this.width, this.height, true);
      this.resizeGlow();
      for (const fn of this.qualityListeners) fn(level);
    }
  }

  private canUseGlow() {
    // Compositing over a camera needs canvas alpha. Large previews
    // can otherwise allocate four times the targets of an OBS stream.
    const { x, y } = this.renderer.getDrawingBufferSize(PX);
    return (
      this.qualityNow.post &&
      (this.lookNow.bloom > 0 || !!this.lookNow.focus) &&
      !this.transparent &&
      x * y <= GLOW_MAX_PIXELS
    );
  }

  private releaseGlow() {
    this.glow?.dispose();
    this.glow = null;
    this.glowOn = false;
  }

  private resizeGlow() {
    if (!this.glow) return;
    if (this.canUseGlow()) this.glow.resize(this.renderer);
    else this.releaseGlow();
  }

  private draw(dt: number) {
    const view = this.rig.update(dt, this.motionNow);
    const cam = this.camera;
    cam.position.set(view.position.x, view.position.y, view.position.z);
    cam.lookAt(view.target.x, view.target.y, view.target.z);
    if (view.roll !== 0) cam.rotateZ(view.roll);
    if (cam.fov !== view.fov) cam.fov = view.fov;
    const off = viewOffsetFor({ w: this.width, h: this.height }, this.rect);
    cam.setViewOffset(
      this.width,
      this.height,
      off.x + view.shakeX,
      off.y + view.shakeY,
      this.width,
      this.height,
    );
    this.skyMesh?.position.copy(cam.position);
    this.renderer.info.reset();
    this.glowOn = this.canUseGlow();
    if (this.glowOn) {
      this.glow ??= new Glow(this.renderer, this.scene, cam, this.lookNow);
      this.glow.draw(dt);
    } else this.renderer.render(this.scene, cam);
    this.lastCalls = this.renderer.info.render.calls;
    this.lastTriangles = this.renderer.info.render.triangles;
    if (this.flashLevel > 0) {
      this.flashLevel = Math.max(0, this.flashLevel - dt / 260);
      this.flashEl.style.opacity = String(this.flashLevel);
    } else if (this.flashEl.style.opacity !== '0') this.flashEl.style.opacity = '0';
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const PX = new Vector2();
/** The largest picture the glow is drawn for: 1080 × 1920 and a little more. */
export const GLOW_MAX_PIXELS = 2_600_000;
/**
 * Estimate a 4× MSAA RGBA16F scene with depth plus a single-sample
 * resolve, including its depth renderbuffer even without a depth texture.
 * Focus writes a second color target. Bloom adds half-size and smaller
 * textures only after it has drawn. The driver can vary.
 */
export const glowBytes = (pixels: number, focus = false, bloom = true) =>
  Math.round(pixels * ((8 + 4) * 5 + (focus ? 8 : 0) + (bloom ? 8 * 0.92 : 0)));
const TMP = new Vector3();

/** Free the GPU side of everything under `root`: geometries, materials and their textures. */
export function disposeTree(root: Object3D): void {
  const seen = new Set<object>();
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (mesh.geometry && !seen.has(mesh.geometry)) {
      seen.add(mesh.geometry);
      mesh.geometry.dispose();
    }
    const m = mesh.material as Material | Material[] | undefined;
    if (!m) return;
    for (const mat of Array.isArray(m) ? m : [m]) {
      if (seen.has(mat)) continue;
      seen.add(mat);
      for (const value of Object.values(mat)) {
        const tex = value as Texture | null;
        if (tex && (tex as { isTexture?: boolean }).isTexture && !seen.has(tex)) {
          seen.add(tex);
          tex.dispose();
        }
      }
      mat.dispose();
    }
  });
}
