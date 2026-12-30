import { srgbToLinear } from '../core/color';
import type { Point } from '../core/lights';
import type { Vec3 } from '../core/types';
import type { Figure } from '../worker/messages';
import { MAX_REGIONS } from '../core/regions';
import { AMBIENT, toneOf } from './levels';

export const MAX_SPOTS = 4;
/** Höchstens so viele Farben hat ein Rezept auf einer Fläche */
export const MAX_COLORS = 6;

/** Farbige Lichtquelle (OSL). Maße in Figurgrößen: 1 = halbe Höhe der Figur. */
export interface Spot {
  /** Lage relativ zur Figurmitte, y nach oben */
  x: number;
  y: number;
  /** Abstand vor der Figur; negativ = dahinter */
  z: number;
  /** Lineares RGB */
  color: Vec3;
  strength: number;
  /** Entfernung, bei der nur noch die Hälfte des Lichts ankommt */
  reach: number;
}

export interface LightState {
  /** Richtung zur Lampe, Einheitsvektor */
  direction: Vec3;
  strength: number;
  /** 0 = Punktlampe, 1 = ganz weiches Licht vom Himmel */
  softness: number;
  spots: Spot[];
  gray: boolean;
  /** Anzahl Mal-Stufen, 0 = stufenlos */
  levels: number;
  /** Links davon ist das Originalfoto zu sehen (0–1), null = kein Vergleich */
  split: number | null;
  /** Rezeptfarben je Fläche (1 bis 8), dunkel nach hell, lineares RGB */
  recipes?: ReadonlyMap<number, readonly Vec3[]>;
  /** Nur diese Fläche bleibt farbig */
  focus?: number;
}

/** Eine Stelle auf der Figur */
export interface Spotted {
  /** Farbfläche, 1 bis 8 */
  region: number;
  /** Helligkeit unter dem aktuellen Licht, 0 bis 1, so wie das Auge sie sieht */
  tone: number;
}

const VERTEX = `#version 300 es
uniform vec2 uScale;
uniform vec4 uCrop;
out vec2 vUv;
out float vScreen;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vUv = uCrop.xy + vec2(corner.x, 1.0 - corner.y) * uCrop.zw;
  gl_Position = vec4((corner * 2.0 - 1.0) * uScale, 0.0, 1.0);
  vScreen = gl_Position.x * 0.5 + 0.5;
}`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uNormals;
uniform sampler2D uAlbedo;
uniform sampler2D uOriginal;
uniform vec2 uSize;
uniform vec3 uFrame;
uniform vec3 uLight;
uniform float uStrength;
uniform float uSoftness;
uniform int uSpotCount;
uniform vec4 uSpots[${MAX_SPOTS}];
uniform vec4 uSpotColors[${MAX_SPOTS}];
uniform bool uGray;
uniform float uLevels;
uniform float uSplit;
uniform sampler2D uRegions;
uniform int uCounts[${MAX_REGIONS + 1}];
uniform vec3 uColors[${MAX_REGIONS * MAX_COLORS}];
uniform float uMeans[${MAX_REGIONS + 1}];
uniform bool uHasOriginal;
uniform int uFocus;
in vec2 vUv;
in float vScreen;
out vec4 color;

const float AMBIENT = ${AMBIENT};
const vec3 PRIMER = vec3(0.5);

vec3 toSrgb(vec3 v) {
  return mix(v * 12.92, 1.055 * pow(v, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, v));
}
float toLinear(float v) {
  return v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4);
}

vec3 readNormal() {
  vec3 n = texture(uNormals, vUv).xyz;
  if (uLevels > 0.0) {
    // Leicht geglättet, sonst fransen die Grenzen der Stufen aus
    vec2 d = 1.6 / uSize;
    n *= 2.0;
    n += texture(uNormals, vUv + vec2(d.x, 0.0)).xyz + texture(uNormals, vUv - vec2(d.x, 0.0)).xyz;
    n += texture(uNormals, vUv + vec2(0.0, d.y)).xyz + texture(uNormals, vUv - vec2(0.0, d.y)).xyz;
    n += 0.7 * (texture(uNormals, vUv + d).xyz + texture(uNormals, vUv - d).xyz);
    n += 0.7 * (texture(uNormals, vUv + d * vec2(1, -1)).xyz + texture(uNormals, vUv + d * vec2(-1, 1)).xyz);
  }
  return normalize(n + vec3(0.0, 0.0, 1e-6));
}

void main() {
  vec4 texel = texture(uAlbedo, vUv);
  if (texel.a < 0.004) { color = vec4(0.0); return; }
  bool before = vScreen < uSplit;
  if (before && uHasOriginal) {
    color = vec4(toSrgb(texture(uOriginal, vUv).rgb) * texel.a, texel.a);
    return;
  }
  vec3 albedo = uGray ? PRIMER : texel.rgb / texel.a;
  int region = int(texture(uRegions, vUv).r * 255.0 + 0.5);
  int count = before || uGray ? 0 : uCounts[region];
  vec3 normal = readNormal();

  float facing = dot(normal, uLight);
  float sky = pow(0.5 + 0.5 * facing, 2.0);
  vec3 light = vec3(AMBIENT + uStrength * mix(max(facing, 0.0), sky, uSoftness));

  // Farbige Lichter: Die Figur gilt dafür als flach, nur die Neigung zählt
  vec2 pixel = vUv * uSize - uFrame.xy;
  vec3 position = vec3(pixel.x, -pixel.y, 0.0) / uFrame.z;
  vec3 glow = vec3(0.0);
  for (int i = 0; i < uSpotCount; i++) {
    vec3 toSpot = uSpots[i].xyz - position;
    float squared = dot(toSpot, toSpot) + 0.0004;
    float reach = uSpots[i].w;
    // Genau die Hälfte bei d = reach, danach fällt das Licht zügig ab
    float falloff = 1.0 / pow(1.0 + 0.4142 * squared / (reach * reach), 2.0);
    glow += uSpotColors[i].rgb * uSpotColors[i].a * falloff
      * max(dot(normal, toSpot) / sqrt(squared), 0.0);
  }

  if (count > 0) {
    // Rezept: Jede Helligkeit bekommt ihre Farbe. Die Farbe enthält das Licht schon.
    float dark = toSrgb(vec3(AMBIENT)).r;
    // Hoch 1,8: Highlights bleiben klein, die Grundfarbe bekommt die größte Fläche
    float tone = pow(max((toSrgb(vec3(min(light.r, 1.0))).r - dark) / (1.0 - dark), 0.0), 1.8);
    float place = clamp(tone * float(count), 0.0, float(count) - 0.001);
    int start = (region - 1) * ${MAX_COLORS};
    vec3 paint = uColors[start + int(place)];
    if (uLevels < 0.5) {
      float soft = clamp(place - 0.5, 0.0, float(count - 1));
      int low = int(soft);
      paint = mix(uColors[start + low], uColors[start + min(low + 1, count - 1)], smoothstep(0.15, 0.85, fract(soft)));
    }
    // Vertiefungen und Struktur der Figur bleiben sichtbar
    float detail = dot(albedo, vec3(0.2126, 0.7152, 0.0722)) / uMeans[region];
    albedo = paint * clamp(pow(detail, 0.6), 0.45, 1.25);
    light = vec3(1.0);
  }
  if (uFocus > 0 && region != uFocus) albedo = vec3(dot(albedo, vec3(0.2126, 0.7152, 0.0722)) * 0.5 + 0.07);

  if (uLevels > 0.0 && count == 0 && !before) {
    vec3 total = light + glow;
    float peak = max(total.r, max(total.g, total.b));
    float dark = toSrgb(vec3(AMBIENT)).r;
    float tone = (toSrgb(vec3(min(peak, 1.0))).r - dark) / (1.0 - dark);
    float level = clamp(floor(tone * uLevels), 0.0, uLevels - 1.0) / (uLevels - 1.0);
    float stepped = toLinear(dark + (1.0 - dark) * level) / peak;
    light *= stepped;
    glow *= stepped;
    if (uGray) albedo = vec3(1.0);
  }

  // Beim Bemalen legt man die Lichtfarbe als Lasur darüber. Deshalb wirkt sie
  // hier auch auf Flächen, deren eigene Farbe sie fast ganz schlucken würde.
  vec3 glaze = mix(albedo, vec3(max(albedo.r, max(albedo.g, albedo.b))), 0.35);
  color = vec4(toSrgb(clamp(albedo * light + glaze * glow, 0.0, 1.0)) * texel.a, texel.a);
}`;

const UNIFORMS = [
  'uScale', 'uCrop', 'uNormals', 'uAlbedo', 'uOriginal', 'uSize', 'uFrame', 'uLight', 'uStrength',
  'uSoftness', 'uSpotCount', 'uSpots', 'uSpotColors', 'uGray', 'uLevels', 'uSplit', 'uRegions', 'uCounts',
  'uColors', 'uMeans', 'uHasOriginal', 'uFocus',
] as const;

/** Ausschnitt um die Figur, in Bildpixeln */
interface Crop { x: number; y: number; width: number; height: number }

/** Zeichnet die Figur mit WebGL2 unter frei wählbaren Lichtern. */
export class Relighter {
  private readonly gl: WebGL2RenderingContext;
  private uniforms!: Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;
  private state: LightState | null = null;
  private frame = 0;
  private readonly resizeObserver: ResizeObserver;
  private readonly crop: Crop;
  private readonly center: Point;
  /** Bildpixel pro Figurgröße */
  private readonly unit: number;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly figure: Figure,
    private readonly original: Uint8ClampedArray | null = null,
    /** Farbfläche je Pixel, siehe findRegions */
    private readonly regions: Uint8Array = new Uint8Array(figure.width * figure.height),
  ) {
    const bounds = findBounds(figure);
    this.unit = Math.max(bounds.width, bounds.height) / 2;
    this.center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    this.crop = grow(bounds, this.unit * 0.2, figure);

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

  /** Figur-Koordinaten -> Punkt auf der Zeichenfläche (CSS-Pixel) */
  toScreen(point: Point): Point {
    const scale = this.screenScale();
    const { x, y, width, height } = this.crop;
    return {
      x: this.canvas.clientWidth / 2 + (this.center.x + point.x * this.unit - x - width / 2) * scale,
      y: this.canvas.offsetTop + this.canvas.clientHeight / 2 + (this.center.y - point.y * this.unit - y - height / 2) * scale,
    };
  }

  /** Punkt auf der Zeichenfläche (CSS-Pixel) -> Stelle auf der Figur, null daneben */
  pick(point: Point): Spotted | null {
    const { figure, crop, canvas, state } = this;
    const scale = this.screenScale();
    const px = Math.floor(crop.x + crop.width / 2 + (point.x - canvas.offsetLeft - canvas.clientWidth / 2) / scale);
    const py = Math.floor(crop.y + crop.height / 2 + (point.y - canvas.offsetTop - canvas.clientHeight / 2) / scale);
    if (!state || px < 0 || py < 0 || px >= figure.width || py >= figure.height) return null;
    const i = py * figure.width + px;
    if (figure.albedoImage[i * 4 + 3] < 128) return null;
    const { direction, strength, softness } = state;
    const facing = [0, 1, 2].reduce((sum, c) => sum + figure.normals[i * 3 + c] * direction[c], 0);
    const sky = (0.5 + 0.5 * facing) ** 2;
    const light = AMBIENT + strength * (Math.max(facing, 0) * (1 - softness) + sky * softness);
    return { region: this.regions[i], tone: Math.max(0, toneOf(light)) ** 1.8 };
  }

  /** CSS-Pixel pro Figurgröße */
  get unitOnScreen(): number {
    return this.unit * this.screenScale();
  }

  /** Aktuelle Ansicht in voller Auflösung, auf neutralem Hintergrund */
  async toImage(background: string | null, size = 1600): Promise<Blob> {
    const { canvas, crop } = this;
    const scale = Math.min(size / Math.max(crop.width, crop.height), Math.min(2, size / Math.max(crop.width, crop.height)));
    canvas.width = Math.round(crop.width * scale);
    canvas.height = Math.round(crop.height * scale);
    this.paint();
    const copy = document.createElement('canvas');
    copy.width = canvas.width;
    copy.height = canvas.height;
    const context = copy.getContext('2d')!;
    if (background) {
      context.fillStyle = background;
      context.fillRect(0, 0, copy.width, copy.height);
    }
    context.drawImage(canvas, 0, 0);
    this.schedule();
    return new Promise((resolve, reject) =>
      copy.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Das Bild ließ sich nicht erzeugen.'))), 'image/png'),
    );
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

  private screenScale(): number {
    return Math.min(this.canvas.clientWidth / this.crop.width, this.canvas.clientHeight / this.crop.height);
  }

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
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        throw new Error(`Grafikfehler: ${gl.getShaderInfoLog(shader)}`);
      }
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`Grafikfehler: ${gl.getProgramInfoLog(program)}`);
    }
    gl.useProgram(program);
    this.uniforms = Object.fromEntries(
      UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)]),
    ) as typeof this.uniforms;

    const { width, height } = figure;
    this.createTexture(0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB16F, width, height, 0, gl.RGB, gl.FLOAT, figure.normals);
    [figure.albedoImage, this.original ?? figure.albedoImage].forEach((image, i) => {
      this.createTexture(i + 1);
      const bytes = new Uint8Array(image.buffer, image.byteOffset, image.byteLength);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    });
    this.createTexture(3);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, width, height, 0, gl.RED, gl.UNSIGNED_BYTE, this.regions);
    gl.uniform1i(this.uniforms.uRegions, 3);
    gl.uniform1i(this.uniforms.uHasOriginal, this.original ? 1 : 0);
    gl.uniform1fv(this.uniforms.uMeans, meanBrightness(figure.albedoImage, this.regions));
    gl.uniform1i(this.uniforms.uNormals, 0);
    gl.uniform1i(this.uniforms.uAlbedo, 1);
    gl.uniform1i(this.uniforms.uOriginal, 2);
    gl.uniform2f(this.uniforms.uSize, width, height);
    gl.uniform3f(this.uniforms.uFrame, this.center.x, this.center.y, this.unit);
    const { crop } = this;
    gl.uniform4f(this.uniforms.uCrop, crop.x / width, crop.y / height, crop.width / width, crop.height / height);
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
    // Nicht abbrechen und neu bestellen: Bei schnellen Folgen käme sonst nie ein Bild
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      const { canvas } = this;
      const ratio = Math.min(devicePixelRatio, 2);
      const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
      const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      this.paint();
    });
  }

  private paint(): void {
    const { gl, canvas, crop, state, uniforms } = this;
    if (!state || gl.isContextLost()) return;
    const { width, height } = canvas;
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const fit = Math.min(width / crop.width, height / crop.height);
    gl.uniform2f(uniforms.uScale, (crop.width * fit) / width, (crop.height * fit) / height);
    gl.uniform3f(uniforms.uLight, ...state.direction);
    gl.uniform1f(uniforms.uStrength, state.strength);
    gl.uniform1f(uniforms.uSoftness, state.softness);
    gl.uniform1i(uniforms.uSpotCount, state.spots.length);
    if (state.spots.length) {
      gl.uniform4fv(uniforms.uSpots, state.spots.flatMap((s) => [s.x, s.y, s.z, s.reach]));
      gl.uniform4fv(uniforms.uSpotColors, state.spots.flatMap((s) => [...s.color, s.strength]));
    }
    gl.uniform1i(uniforms.uGray, state.gray ? 1 : 0);
    gl.uniform1f(uniforms.uLevels, state.levels);
    gl.uniform1f(uniforms.uSplit, state.split ?? -1);
    const counts = new Int32Array(MAX_REGIONS + 1);
    const colors = new Float32Array(MAX_REGIONS * MAX_COLORS * 3);
    for (const [region, list] of state.recipes ?? []) {
      counts[region] = Math.min(list.length, MAX_COLORS);
      list.slice(0, MAX_COLORS).forEach((value, i) => colors.set(value, ((region - 1) * MAX_COLORS + i) * 3));
    }
    gl.uniform1iv(uniforms.uCounts, counts);
    gl.uniform3fv(uniforms.uColors, colors);
    gl.uniform1i(uniforms.uFocus, state.focus ?? 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

function findBounds({ width, height, albedoImage }: Figure): Crop {
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!albedoImage[(y * width + x) * 4 + 3]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  }
  return x1 < 0 ? { x: 0, y: 0, width, height } : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

function grow(box: Crop, margin: number, image: { width: number; height: number }): Crop {
  const x = Math.max(0, box.x - margin);
  const y = Math.max(0, box.y - margin);
  return {
    x,
    y,
    width: Math.min(image.width, box.x + box.width + margin) - x,
    height: Math.min(image.height, box.y + box.height + margin) - y,
  };
}

/** Mittlere Helligkeit je Farbfläche, linear */
function meanBrightness(image: Uint8Array, regions: Uint8Array): Float32Array {
  const sums = new Float32Array(MAX_REGIONS + 1);
  const counts = new Float32Array(MAX_REGIONS + 1);
  for (let i = 0; i < regions.length; i += 3) {
    if (image[i * 4 + 3] < 128) continue;
    const [r, g, b] = [0, 1, 2].map((c) => srgbToLinear(image[i * 4 + c] / 255));
    sums[regions[i]] += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    counts[regions[i]]++;
  }
  return sums.map((sum, i) => (counts[i] ? Math.max(0.004, sum / counts[i]) : 1));
}
