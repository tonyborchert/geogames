import type { CustomLayerInterface, CustomRenderMethodInput } from 'maplibre-gl';
import { angleScore, destination, type Sector } from '@shared/geo';
import type { LngLat } from '@shared/types';
import { unwrap } from './bands.ts';

type Fan = Pick<Sector, 'origin' | 'bearing' | 'lengthKm' | 'halfAngle'>;
type Rgb = [number, number, number];
const RAD = Math.PI / 180, RAYS = 160, RINGS = 160, SHADES = 256, EDGE = 2;

/** Mercator, 0..1 across the world, and beyond it towards the poles. */
const mercator = ([lng, lat]: LngLat): [number, number] => {
  const y = Math.max(-89.99, Math.min(89.99, lat)) * RAD;
  return [lng / 360 + 0.5, 0.5 - Math.log(Math.tan(Math.PI / 4 + y / 2)) / (2 * Math.PI)];
};
export const vec = ([lng, lat]: LngLat): Rgb => [Math.cos(lat * RAD) * Math.cos(lng * RAD), Math.cos(lat * RAD) * Math.sin(lng * RAD), Math.sin(lat * RAD)];

/** Net of the sector: per point its mercator place and its unit vector, from which the angle is worked out for every pixel. */
export function fanMesh({ origin, bearing, lengthKm, halfAngle }: Fan): { points: Float32Array; order: Uint32Array } {
  const points = new Float32Array((RAYS + 1) * (RINGS + 1) * 5), order = new Uint32Array(RAYS * RINGS * 6);
  const wide = halfAngle + EDGE, far = lengthKm + EDGE * 111.2; // room for the edge itself
  let n = 0, k = 0;
  for (let r = 0; r <= RAYS; r++) {
    const course = bearing - wide + (2 * wide * r) / RAYS;
    const ray = unwrap(Array.from({ length: RINGS + 1 }, (_, i) => (i ? destination(origin, course, (far * i) / RINGS) : origin)));
    for (const at of ray) { points.set([...mercator(at), ...vec(at)], n); n += 5; }
  }
  for (let r = 0; r < RAYS; r++) for (let i = 0; i < RINGS; i++) {
    const a = r * (RINGS + 1) + i, b = a + RINGS + 1;
    order.set([a, a + 1, b, b, a + 1, b + 1], k); k += 6;
  }
  return { points, order };
}
/** The outline, for the camera and nothing else: the edge is painted by the shader. */
export function fanEdge({ origin, bearing, lengthKm, halfAngle }: Fan): LngLat[] {
  return [-1, -0.5, 0, 0.5, 1].flatMap((k) => (Math.abs(k) === 1 ? [0, 1 / 3, 2 / 3, 1] : [1]).map((l) => destination(origin, bearing + k * halfAngle, lengthKm * l)));
}

const FRAGMENT = `#version 300 es
precision highp float;
in vec3 v_at;
uniform vec3 u_from, u_ahead, u_aside, u_color, u_line;
uniform float u_half, u_reach, u_alpha, u_px;
uniform sampler2D u_shade;
out vec4 color;
// A line w pixels wide where d is 0, smooth at any zoom.
float stroke(float d, float w) { return 1.0 - smoothstep(w * 0.5 - 0.5, w * 0.5 + 0.5, abs(d) / max(fwidth(d), 1e-9)); }
void main() {
  vec3 p = normalize(v_at);
  float x = dot(p, u_ahead), y = dot(p, u_aside), z = dot(p, u_from);
  float angle = abs(atan(y, x)), side = abs(y) * cos(u_half) - x * sin(u_half), end = u_reach - z;
  float inside = step(side, 0.0) * step(end, 0.0);
  float a = inside * u_alpha * texture(u_shade, vec2((min(angle / u_half, 1.0) * ${SHADES - 1}.0 + 0.5) / ${SHADES}.0, 0.5)).r;
  // A grain far below what can be seen keeps the soft end free of steps.
  a = max(0.0, a + inside * (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0);
  float nearSide = fwidth(side), nearEnd = fwidth(end);
  float edge = max(stroke(side, 1.5 * u_px) * step(end, nearEnd * u_px), stroke(end, 1.5 * u_px) * step(side, nearSide * u_px)) * step(0.0, x + 0.02);
  float line = max(0.75 * edge, 0.9 * stroke(y, 1.8 * u_px) * step(0.0, x) * step(end, 0.0));
  color = vec4(mix(u_color * a, u_line, line), a + line - a * line);
}`;

/**
 * The sector of "On the line", painted by the graphics card: the strength of the colour is worked out for each pixel from
 * its angle as seen from the city, so it is smooth at every zoom, and it comes from the very function that gives the score.
 */
export class FanLayer implements CustomLayerInterface {
  readonly id = 'fan';
  readonly type = 'custom';
  private gl: WebGL2RenderingContext | null = null;
  private programs = new Map<string, WebGLProgram>();
  private buffers: WebGLBuffer[] = [];
  private shade: WebGLTexture | null = null;
  private fan: Fan | null = null;
  private fresh = false;
  color: Rgb = [0, 0, 0];
  line: Rgb = [0, 0, 0];

  set(fan: Fan | null): void { this.fan = fan; this.fresh = !!fan; }
  onAdd(_: unknown, gl: WebGL2RenderingContext): void {
    this.gl = gl;
    this.buffers = [gl.createBuffer()!, gl.createBuffer()!];
    this.shade = gl.createTexture();
  }
  onRemove(): void {
    const { gl } = this;
    this.buffers.forEach((b) => gl?.deleteBuffer(b));
    this.programs.forEach((p) => gl?.deleteProgram(p));
    gl?.deleteTexture(this.shade);
    this.programs.clear();
  }

  private program(gl: WebGL2RenderingContext, { variantName, vertexShaderPrelude, define }: CustomRenderMethodInput['shaderData']): WebGLProgram {
    let p = this.programs.get(variantName);
    if (p) return p;
    p = gl.createProgram()!;
    for (const [type, source] of [
      [gl.VERTEX_SHADER, `#version 300 es\n${vertexShaderPrelude}\n${define}\nin vec2 a_pos; in vec3 a_at; out vec3 v_at;\nvoid main() { v_at = a_at; gl_Position = projectTile(a_pos); }`],
      [gl.FRAGMENT_SHADER, FRAGMENT],
    ] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error('fan:', gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
      gl.deleteShader(s);
    }
    gl.linkProgram(p);
    this.programs.set(variantName, p);
    return p;
  }

  render(gl: WebGL2RenderingContext, { shaderData, defaultProjectionData: d }: CustomRenderMethodInput): void {
    const { fan } = this;
    if (!fan) return;
    const p = this.program(gl, shaderData), at = (name: string) => gl.getUniformLocation(p, name);
    gl.useProgram(p);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[0]!);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.buffers[1]!);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shade);
    if (this.fresh) {
      const { points, order } = fanMesh(fan);
      gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, order, gl.STATIC_DRAW);
      // Half floats: 256 plain steps would show in the pale outer part.
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, SHADES, 1, 0, gl.RED, gl.FLOAT, Float32Array.from({ length: SHADES }, (_, i) => 0.1 + 0.9 * angleScore((fan.halfAngle * i) / (SHADES - 1), fan.halfAngle)));
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v);
      this.fresh = false;
    }
    gl.uniformMatrix4fv(at('u_projection_matrix'), false, d.mainMatrix as Float32Array);
    gl.uniformMatrix4fv(at('u_projection_fallback_matrix'), false, d.fallbackMatrix as Float32Array);
    gl.uniform4f(at('u_projection_tile_mercator_coords'), ...(d.tileMercatorCoords as [number, number, number, number]));
    gl.uniform4f(at('u_projection_clipping_plane'), ...(d.clippingPlane as [number, number, number, number]));
    gl.uniform1f(at('u_projection_transition'), d.projectionTransition);
    const o = vec(fan.origin), ahead = vec(destination(fan.origin, fan.bearing, 10007.5));
    gl.uniform3f(at('u_ahead'), ...ahead);
    gl.uniform3f(at('u_aside'), o[1] * ahead[2] - o[2] * ahead[1], o[2] * ahead[0] - o[0] * ahead[2], o[0] * ahead[1] - o[1] * ahead[0]);
    gl.uniform3f(at('u_from'), ...o);
    gl.uniform3f(at('u_color'), ...this.color);
    gl.uniform3f(at('u_line'), ...this.line);
    gl.uniform1f(at('u_reach'), Math.cos(fan.lengthKm / 6371.0088));
    gl.uniform1f(at('u_px'), devicePixelRatio);
    gl.uniform1f(at('u_half'), fan.halfAngle * RAD);
    gl.uniform1f(at('u_alpha'), 0.8);
    gl.uniform1i(at('u_shade'), 0);
    const pos = gl.getAttribLocation(p, 'a_pos'), unit = gl.getAttribLocation(p, 'a_at');
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(unit);
    gl.vertexAttribPointer(unit, 3, gl.FLOAT, false, 20, 8);
    gl.disable(gl.CULL_FACE);
    gl.drawElements(gl.TRIANGLES, RAYS * RINGS * 6, gl.UNSIGNED_INT, 0);
  }
}
