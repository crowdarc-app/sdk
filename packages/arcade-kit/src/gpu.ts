// Browser-only entry point. Keep the root SDK usable without DOM types.
import {
  assessGpu,
  type GpuCheck,
  type GpuIssue,
  type GpuRequirement,
  type GpuSample,
} from './hardware.ts';
import { rendererClass } from './render-profile.ts';

/** Check the actual stage too. Browser GPU selection can differ between WebGL contexts. */
export function gpuIssue(gl: WebGL2RenderingContext, h?: GpuRequirement): GpuIssue | null {
  if (gl.isContextLost()) return 'webgl2';
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  const device = rendererClass(name);
  if (device === 'software') return 'software';
  if (device === 'unknown') return 'unverified';
  if (
    h &&
    (gl.getParameter(gl.MAX_TEXTURE_SIZE) < (h.minTextureSize ?? 2048) ||
      h.requiredExtensions?.some((name) => !gl.getExtension(name)))
  )
    return 'features';
  return null;
}

// A fixed 1920 x 1080 fragment workload. A synchronous one-pixel read waits for GPU completion,
// unlike a JS submission timer. No refresh rate, hidden tab or compositor FPS assumptions.
function benchmark(gl: WebGL2RenderingContext): number {
  const program = gl.createProgram();
  if (!program) throw Error('program');
  function shader(type: number, source: string) {
    const s = gl.createShader(type);
    if (!s || !program) throw Error('shader');
    gl.shaderSource(s, source);
    gl.compileShader(s);
    gl.attachShader(program, s);
    gl.deleteShader(s);
  }
  shader(
    gl.VERTEX_SHADER,
    `#version 300 es
    void main(){
      vec2 p=vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
      gl_Position=vec4(p*2.0-1.0,0.0,1.0);
    }`,
  );
  shader(
    gl.FRAGMENT_SHADER,
    `#version 300 es
    precision highp float;
    uniform float t;
    out vec4 color;
    void main(){
      vec2 p=gl_FragCoord.xy/1080.0;
      for(int i=0;i<32;++i) p=sin(p.yx*2.7 + p*0.31 + t);
      color=vec4(p*0.5+0.5,t,1.0);
    }`,
  );
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error('link');
  gl.useProgram(program);
  const t = gl.getUniformLocation(program, 't');
  const pixel = new Uint8Array(4);
  const samples: number[] = [];
  for (let i = 0; i < 6; i++) {
    gl.uniform1f(t, (i + 1) / 8);
    const start = performance.now();
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    const ms = performance.now() - start;
    if (
      gl.isContextLost() ||
      gl.getError() !== gl.NO_ERROR ||
      Math.abs((pixel[2] ?? 0) - ((i + 1) * 255) / 8) > 2
    )
      throw Error('draw');
    if (i > 0) samples.push(Math.max(0.01, ms));
  }
  gl.deleteProgram(program);
  return samples.sort((a, b) => a - b)[2] ?? Infinity;
}

function measure(): GpuSample {
  let gl: WebGL2RenderingContext | null = null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1920;
    canvas.height = 1080;
    gl = canvas.getContext('webgl2', { powerPreference: 'high-performance', antialias: false });
    if (!gl) return { ok: false, reason: 'webgl2' };
    const issue = gpuIssue(gl);
    if (issue) return { ok: false, reason: issue };
    return {
      ok: true,
      frameMs: benchmark(gl),
      maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
      extensions: gl.getSupportedExtensions() ?? [],
    };
  } catch {
    return { ok: false, reason: 'unverified' };
  } finally {
    try {
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {}
  }
}

// Once per browser document. No raw device names, network calls or persistent fingerprints.
let sample: GpuSample | undefined;
export function checkGpu(h: GpuRequirement): GpuCheck {
  sample ??= measure();
  return assessGpu(h, sample);
}
