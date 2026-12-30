import type { Vec3 } from '../core/types';
import type { Figure } from '../worker/messages';

export interface LightState {
  /** Richtung zur Lampe, Einheitsvektor */
  direction: Vec3;
  strength: number;
  gray: boolean;
}

const VERTEX = `#version 300 es
uniform vec2 uScale;
out vec2 vUv;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vUv = vec2(corner.x, 1.0 - corner.y);
  gl_Position = vec4((corner * 2.0 - 1.0) * uScale, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uNormals;
uniform sampler2D uAlbedo;
uniform vec3 uLight;
uniform float uStrength;
uniform bool uGray;
in vec2 vUv;
out vec4 color;

const float AMBIENT = 0.05;
const vec3 PRIMER = vec3(0.5);

vec3 toSrgb(vec3 v) {
  return mix(v * 12.92, 1.055 * pow(v, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, v));
}

void main() {
  vec4 texel = texture(uAlbedo, vUv);
  if (texel.a < 0.004) { color = vec4(0.0); return; }
  vec3 albedo = uGray ? PRIMER : texel.rgb / texel.a;
  vec3 normal = normalize(texture(uNormals, vUv).xyz + vec3(0.0, 0.0, 1e-6));
  float light = AMBIENT + uStrength * max(dot(normal, uLight), 0.0);
  color = vec4(toSrgb(clamp(albedo * light, 0.0, 1.0)) * texel.a, texel.a);
}`;

/** Zeichnet die Figur mit WebGL2 unter einem frei wählbaren Licht. */
export class Relighter {
  private readonly gl: WebGL2RenderingContext;
  private uniforms!: Record<string, WebGLUniformLocation | null>;
  private state: LightState | null = null;
  private frame = 0;
  private readonly resizeObserver: ResizeObserver;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly figure: Figure,
  ) {
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: false });
    if (!gl) throw new Error('Dieses Gerät unterstützt WebGL2 nicht.');
    this.gl = gl;
    this.setup();
    // Android verwirft den Grafikspeicher manchmal, wenn die App im Hintergrund ist.
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    this.resizeObserver = new ResizeObserver(() => this.schedule());
    this.resizeObserver.observe(canvas);
  }

  render(state: LightState): void {
    this.state = state;
    this.schedule();
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  private readonly onLost = (event: Event) => event.preventDefault();

  private readonly onRestored = () => {
    this.setup();
    this.schedule();
  };

  private setup(): void {
    const { gl, figure } = this;
    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, FRAGMENT],
    ] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`Grafikfehler: ${gl.getProgramInfoLog(program)}`);
    }
    gl.useProgram(program);
    this.uniforms = Object.fromEntries(
      ['uScale', 'uLight', 'uStrength', 'uGray', 'uNormals', 'uAlbedo'].map((name) => [
        name,
        gl.getUniformLocation(program, name),
      ]),
    );

    const { width, height } = figure;
    this.createTexture(0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB16F, width, height, 0, gl.RGB, gl.FLOAT, figure.normals);
    this.createTexture(1);
    gl.texImage2D(
      gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, width, height, 0,
      gl.RGBA, gl.UNSIGNED_BYTE, figure.albedoImage,
    );
    gl.uniform1i(this.uniforms.uNormals, 0);
    gl.uniform1i(this.uniforms.uAlbedo, 1);
  }

  private createTexture(unit: number): void {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  private schedule(): void {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.draw());
  }

  private draw(): void {
    const { gl, canvas, figure, state, uniforms } = this;
    if (!state || gl.isContextLost()) return;
    const ratio = Math.min(devicePixelRatio, 2);
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const fit = Math.min(width / figure.width, height / figure.height);
    gl.uniform2f(uniforms.uScale, (figure.width * fit) / width, (figure.height * fit) / height);
    gl.uniform3f(uniforms.uLight, ...state.direction);
    gl.uniform1f(uniforms.uStrength, state.strength);
    gl.uniform1i(uniforms.uGray, state.gray ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}
