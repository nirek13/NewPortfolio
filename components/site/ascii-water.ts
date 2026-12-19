import { NOISE } from '@/components/site/ascii-light';

/**
 * The lake, drawn on the GPU so it can move every frame without costing the
 * page anything: a true mirror of the skyline bent by two trains of ripples,
 * and a path of light under the sun or the moon.
 */

export type WaterLook = {
  far: readonly number[]; // 0-255 rgb at the far shore, and near the Island
  near: readonly number[];
  light: readonly number[];
  lightX: number; //  css px
  glitter: number; // 0 for none
  night: boolean;
  fog: readonly number[]; // rgb + how much, 0-1
  scale: number; //   css px per scene unit
  mid: number; //      where across the screen the skyline starts to rise, 0-1
  skylineTop: number; // how far up the mirrored picture reaches above the water, and down below it, css px
  skylineFoot: number;
};

export type Water = {
  size: (w: number, h: number, res: number) => void;
  look: (look: WaterLook, skyline: HTMLCanvasElement) => void;
  /** `rise`: how far the skyline is out of the water. */
  draw: (t: number, rise: number) => void;
  free: () => void;
};

const VERT = 'attribute vec2 a;varying vec2 v;void main(){v=a*.5+.5;gl_Position=vec4(a,0.,1.);}';
const FRAG = `
precision highp float;
varying vec2 v;
uniform vec2 size;       // css px
uniform float rise, mid;
uniform float res, t, scale, glitter, lightX, night, up, foot;
uniform vec3 far, near, light;
uniform vec4 fog;
uniform sampler2D noise, sky;
float n(vec2 p){ return texture2D(noise, p / 256.).r * 2. - 1.; }
void main(){
  float x = v.x * size.x;
  float d = (1. - v.y) * size.y;             // css px down from the far shore
  float deep = d / size.y;
  // lie the ripples flat: tight and thin far off, long and loose near us
  float lay = 1. / (d * .012 + .34);
  vec2 q = vec2((x - size.x * .5) * .42 * mix(1.25, .8, deep), 62. * log(1. + d * .06) * 1.5 + d * .5);
  float a = n(vec2(q.x * .42 + t * 2.3, q.y * 1.5 - t * 1.1));
  float b = n(vec2(q.x * .78 - t * 1.9 + 71., q.y * 2.3 + t * .8 + 33.));
  float fine = n(vec2(q.x * 1.9 + t * 3.1, q.y * 4.4 - t * 2.));
  float wave = a * .55 + b * .45;
  vec3 c = mix(far, near, smoothstep(0., 1., deep));
  c *= 1. + (wave * .16 + fine * .05) * mix(.7, 1.25, deep) * mix(1., 1.6, night);

  // the mirror: bent sideways by the swell, smeared downward the nearer it comes
  float bend = (wave * 1.4 + fine * .7) * (1. + deep * 9.);
  // while the skyline is still coming up, so is its reflection (the same curve as the page's)
  float late = clamp(rise * 1.6 - abs(v.x - mid) * .6 / max(mid, 1. - mid), 0., 1.);
  float sunk = pow(1. - late, 3.) * up;
  vec4 m = vec4(0.);
  for (int i = 0; i < 6; i++) {
    float f = float(i) / 5. - .5;
    float y = d * 1.6 + f * (2. + deep * mix(9., 26., night)) + wave * 3. * deep;
    vec2 at = vec2((x + bend * (1. + f * .5)) / size.x, (up - max(y, 0.) - sunk) / (up + foot));
    m += texture2D(sky, vec2(at.x, at.y)) * step(0., at.y);
  }
  m /= 6.;
  float keep = pow(1. - deep, 1.3) * mix(.62, .85, night);
  c = c * (1. - m.a * keep) + m.rgb * keep * mix(1., 1.5, night);

  // light on the water, gathered under the sun or the moon
  float away = abs(x - lightX) / (16. + d * .55);
  float s = fine * .6 + b * .5 + wave * .25;
  c = mix(c, light, glitter * smoothstep(.28 + away * .3, .5 + away * .3, s) * smoothstep(1.7, .2, away));

  c *= 1. - .22 * smoothstep(5., 0., d);     // the shore's own shadow
  c = mix(c, fog.rgb, fog.a * mix(.8, .3, deep));
  // the same weave of type as everything else, fixed to the screen so it never crawls
  vec2 g = mod(gl_FragCoord.xy, vec2(4., 4.));
  c *= 1. - .05 * step(g.y, 1.) - .02 * step(g.x, 1.);
  gl_FragColor = vec4(c, 1.);
}`;

export function makeWater(canvas: HTMLCanvasElement): Water | null {
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const prog = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    gl.attachShader(prog, sh);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.bindAttribLocation(prog, 0, 'a');
  gl.vertexAttribPointer(gl.getAttribLocation(prog, 'a'), 2, gl.FLOAT, false, 0, 0);
  const where = new Map<string, WebGLUniformLocation | null>();
  const at = (name: string) => {
    if (!where.has(name)) where.set(name, gl.getUniformLocation(prog, name));
    return where.get(name)!;
  };
  const texture = (unit: number, name: string, wrap: number) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, wrap);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
    gl.uniform1i(at(name), unit);
  };
  texture(0, 'noise', gl.REPEAT);
  const grey = new Uint8Array(NOISE.length).map((_, i) => Math.round(NOISE[i] * 127 + 128));
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 256, 256, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, grey);
  texture(1, 'sky', gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const rgb = (name: string, c: readonly number[]) => gl.uniform3f(at(name), c[0] / 255, c[1] / 255, c[2] / 255);

  return {
    size(w, h, res) {
      canvas.width = Math.round(w * res);
      canvas.height = Math.round(h * res);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(at('size'), w, h);
      gl.uniform1f(at('res'), res);
    },
    look(l, skyline) {
      rgb('far', l.far);
      rgb('near', l.near);
      rgb('light', l.light);
      gl.uniform1f(at('lightX'), l.lightX);
      gl.uniform1f(at('glitter'), l.glitter);
      gl.uniform1f(at('night'), l.night ? 1 : 0);
      gl.uniform1f(at('scale'), l.scale);
      gl.uniform1f(at('mid'), l.mid);
      gl.uniform1f(at('up'), l.skylineTop);
      gl.uniform1f(at('foot'), l.skylineFoot);
      gl.uniform4f(at('fog'), l.fog[0] / 255, l.fog[1] / 255, l.fog[2] / 255, l.fog[3]);
      gl.activeTexture(gl.TEXTURE1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, skyline);
    },
    draw(t, rise) {
      gl.uniform1f(at('rise'), rise);
      // wraps once every few hours; keeps the numbers small enough to stay precise
      gl.uniform1f(at('t'), (t / 1000) % 12800);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    free() {
      // a new mount may reuse this canvas, so the context stays; only the program goes
      gl.deleteProgram(prog);
    },
  };
}
