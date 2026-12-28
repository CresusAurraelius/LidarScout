// ---------- view: three.js scene, terrain shading, thick lines ----------
// World axes: x east, y north, z up, in metres. x and y count from W0 (a UTM corner near you) to keep numbers small.
const SECTORS = 24, FEET = 3.28084;
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({canvas, antialias: true, alpha: true});
renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setClearColor(0, 0); renderer.autoClear = false;
const maxTex = renderer.capabilities.maxTextureSize;
const scene3 = new THREE.Scene(), cam = new THREE.PerspectiveCamera(50, 1, .5, 90000); cam.up.set(0, 0, 1);
const blank = new THREE.DataTexture(new Uint8Array([120, 120, 120, 0]), 1, 1, THREE.RGBAFormat); blank.needsUpdate = true;
const SKY = {low: new THREE.Color(0xb9c3c9), high: new THREE.Color(0x5f7488)};

const groundMat = new THREE.ShaderMaterial({
  side: THREE.DoubleSide, blending: THREE.NoBlending, extensions: {derivatives: true},
  uniforms: {t0: {value: blank}, t1: {value: blank}, t2: {value: blank}, t3: {value: blank},
    r0: {value: new THREE.Vector4(0, 0, 1, 0)}, r1: {value: new THREE.Vector4(0, 0, 1, 0)}, r2: {value: new THREE.Vector4(0, 0, 1, 0)}, r3: {value: new THREE.Vector4(0, 0, 1, 0)},
    photo: {value: 1}, cint: {value: 5}, cont: {value: 1}, fill: {value: 1}, haze: {value: SKY.low}, ink: {value: new THREE.Color(0x0b0d10)}, ar: {value: 0},
    ...Object.fromEntries(['c1', 'c4'].flatMap(k => [[k, {value: blank}], [k + 'on', {value: 0}], [k + 'f', {value: new THREE.Vector2()}], [k + 'b', {value: new THREE.Vector3()}], [k + 'w', {value: new THREE.Vector4()}]]))},
  vertexShader: `varying vec3 vN; varying vec2 vXY, vR; varying float vZ;
    void main(){ vN = normal; vR = position.xy; vZ = position.z; vec4 w = modelMatrix * vec4(position, 1.); vXY = w.xy;
      gl_Position = projectionMatrix * viewMatrix * w; }`,
  fragmentShader: CONTOUR_GLSL + (renderer.capabilities.isWebGL2 ? `
    // Fine ground (js/ridge/lidar.js) read right here, so contours and shading are 1 m sharp however coarse the mesh is.
    uniform highp sampler2D c1, c4; uniform float c1on, c4on; uniform vec2 c1f, c4f; uniform vec3 c1b, c4b; uniform vec4 c1w, c4w;
    bool fine(highp sampler2D t, float d, vec2 fr, vec3 base, vec4 win, vec2 xy, out float h, out vec2 g){   // smooth height and slope from 3 x 3 cells
      vec2 p = xy / d + fr, c = floor(p), f = p - c - .5; h = 0.; g = vec2(0.);
      if(any(lessThan(c, win.xy + 1.)) || any(greaterThanEqual(c, win.zw - 1.))) return false;
      vec3 X = vec3(.5 * (.5 - f.x) * (.5 - f.x), .75 - f.x * f.x, .5 * (.5 + f.x) * (.5 + f.x)), Y = vec3(.5 * (.5 - f.y) * (.5 - f.y), .75 - f.y * f.y, .5 * (.5 + f.y) * (.5 + f.y));
      vec3 DX = vec3(f.x - .5, -2. * f.x, f.x + .5), DY = vec3(f.y - .5, -2. * f.y, f.y + .5); ivec2 o = ivec2(c) + ivec2(base.xy); int m = int(base.z);
      for(int j = 0; j < 3; j++) for(int i = 0; i < 3; i++){ float v = texelFetch(t, (o + ivec2(i - 1, j - 1)) & m, 0).r; if(v < -9000.) return false;
        h += X[i] * Y[j] * v; g += vec2(DX[i] * Y[j], X[i] * DY[j]) * v; }
      g /= d; return true; }
    float sharpen(vec2 xy, inout float z, inout vec2 g){     // blends in the 4 m, then the 1 m ground where a pixel is small enough to show it
      vec2 dx = dFdx(xy), dy = dFdy(xy); float px = sqrt(max(length(dx) * length(dy), 1e-8)), h, w = 0.; vec2 s;
      if(c4on > .5 && px < 10. && fine(c4, 4., c4f, c4b, c4w, xy, h, s)){ float k = 1. - smoothstep(4., 10., px); z = mix(z, h, k); g = mix(g, s, k); w = k; }
      if(c1on > .5 && px < 3. && fine(c1, 1., c1f, c1b, c1w, xy, h, s)){ float k = 1. - smoothstep(1.2, 3., px); z = mix(z, h, k); g = mix(g, s, k); w = max(w, k); }
      return w; }
    float across(vec2 g, vec2 xy){ return abs(dot(g, dFdx(xy))) + abs(dot(g, dFdy(xy))); }`   // metres of height one pixel spans
    : 'float sharpen(vec2 xy, inout float z, inout vec2 g){ return 0.; } float across(vec2 g, vec2 XY){ return 0.; }') + `
    uniform sampler2D t0, t1, t2, t3; uniform vec4 r0, r1, r2, r3; uniform float photo, cint, cont, fill, ar; uniform vec3 haze, ink;
    varying vec3 vN; varying vec2 vXY, vR; varying float vZ;
    vec3 lay(vec3 under, sampler2D t, vec4 r){     // r = middle x, middle y, half width, on/off
      vec2 d = (vXY - r.xy) / r.z; vec4 c = texture2D(t, d * .5 + .5);
      return mix(under, c.rgb, c.a * r.w * (1. - smoothstep(.88, .99, max(abs(d.x), abs(d.y))))); }
    void main(){
      vec3 n = normalize(vN); float far = length(vR), z = vZ + ${CURVE.toExponential(6)} * far * far, wide = fwidth(z);
      vec2 g = -n.xy / max(n.z, .04); float w = sharpen(vXY, z, g); if(w > 0.){ n = normalize(vec3(-g, 1.)); wide = mix(wide, across(g, vXY), w); }
      float sun = max(dot(n, normalize(vec3(-.55, .5, .67))), 0.), up = clamp(n.z, 0., 1.);
      vec3 bare = mix(vec3(.50, .46, .42), vec3(.80, .79, .75), up), col = bare;
      if(photo > .5){ col = lay(lay(lay(lay(bare, t3, r3), t2, r2), t1, r1), t0, r0);
        col = mix(col, mix(vec3(dot(col, vec3(.33))), col, .6) , smoothstep(.45, .15, up));      // steep faces: the photo is smeared there, so lean on shading
        col *= .62 + .62 * sun; }
      else col *= .30 + .85 * sun;
      col = mix(col, haze, 1. - exp(-far / 42000.));
      float k = contourInkW(z / cint, wide / cint) * cont;
      if(ar > .5){ float a = fill * (1. - k); gl_FragColor = vec4(col * a + ink * k, a + k); }
      else gl_FragColor = vec4(mix(col, ink, k * .9), 1.); }`
});
// sky: a full-screen gradient, off while the camera is on
const sky = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({depthTest: false, depthWrite: false,
  uniforms: {low: {value: SKY.low}, high: {value: SKY.high}, inv: {value: new THREE.Matrix4()}},
  vertexShader: `uniform mat4 inv; varying vec3 d; void main(){ vec4 p = inv * vec4(position.xy, 1., 1.); d = p.xyz / p.w - cameraPosition; gl_Position = vec4(position.xy, 1., 1.); }`,
  fragmentShader: `uniform vec3 low, high; varying vec3 d; void main(){ gl_FragColor = vec4(mix(low, high, smoothstep(0., .55, normalize(d).z)), 1.); }`}));
sky.frustumCulled = false; sky.renderOrder = -10; scene3.add(sky);

// Lines of any width in screen pixels: one quad per segment
function lineMat(o){
  return new THREE.ShaderMaterial({transparent: true, depthWrite: false, extensions: {derivatives: true}, depthFunc: o.hidden ? THREE.GreaterDepth : THREE.LessEqualDepth, side: THREE.DoubleSide,
    uniforms: {res: {value: new THREE.Vector2(1, 1)}, w: {value: o.w}, col: {value: new THREE.Color(o.col)}, op: {value: o.op ?? 1}, dash: {value: o.dash || 0}, bias: {value: o.bias ?? .004}},
    vertexShader: `attribute vec3 a, b; attribute vec2 s; uniform vec2 res; uniform float w, bias; varying float vS;
      void main(){ vec4 p = modelViewMatrix * vec4(a, 1.), q = modelViewMatrix * vec4(b, 1.); const float N = -.6;
        if(p.z > N && q.z > N){ gl_Position = vec4(2., 2., 2., 1.); return; }
        if(p.z > N) p = mix(q, p, (N - q.z) / (p.z - q.z)); if(q.z > N) q = mix(p, q, (N - p.z) / (q.z - p.z));
        vec4 P = projectionMatrix * p, Q = projectionMatrix * q; vec2 u = (Q.xy / Q.w - P.xy / P.w) * res; float L = length(u); u = L > 1e-4 ? u / L : vec2(1., 0.);
        vec4 c = position.x < .5 ? P : Q; float z = (position.x < .5 ? p.z : q.z) * (1. - bias) + .1;      // depth test as if a touch nearer
        c.xy += (vec2(-u.y, u.x) * position.y + u * (position.x - .5) * .8) * w / res * c.w; c.z = (projectionMatrix[2][2] * z + projectionMatrix[3][2]) / -z * c.w;
        vS = mix(s.x, s.y, position.x); gl_Position = c; }`,
    fragmentShader: `uniform vec3 col; uniform float op, dash; varying float vS; void main(){ if(dash > 0.){ float d = exp2(ceil(log2(max(fwidth(vS), 1e-4) * 9.))); if(fract(vS / d) > .55) discard; } gl_FragColor = vec4(col, op); }`});
}
function lineMesh(seg, s, mat, order){           // seg = [ax ay az bx by bz ...], s = [from, to ...] distance along the line
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
  const buf = new THREE.InstancedInterleavedBuffer(seg, 6);
  g.setAttribute('a', new THREE.InterleavedBufferAttribute(buf, 3, 0)); g.setAttribute('b', new THREE.InterleavedBufferAttribute(buf, 3, 3));
  g.setAttribute('s', new THREE.InstancedBufferAttribute(s || new Float32Array(seg.length / 3), 2));
  g.instanceCount = seg.length / 6;
  const m = new THREE.Mesh(g, mat); m.frustumCulled = false; m.renderOrder = order; return m;
}
const lineMats = new Set();
const keepMat = m => (lineMats.add(m), m);

const ground = new THREE.Group(); scene3.add(ground);
const crestMat = keepMat(lineMat({w: 1.3, col: 0x14181d, op: .55, bias: .01}));
let sectors = [], crest = null, topo = '';
function setMesh(m, ox, oy){                      // a new mesh from the worker, standing at (ox, oy)
  const pos = new THREE.BufferAttribute(m.pos, 3), nor = new THREE.BufferAttribute(m.nor, 4, true), key = m.rows + 'x' + m.nAz;
  if(key !== topo){                              // the triangles only change when the ring count does
    ground.children.slice().forEach(o => { ground.remove(o); o.geometry.dispose(); }); sectors = []; topo = key; crest = null;
    const per = m.nAz / SECTORS | 0;
    const part = (j0, j1, i0, i1) => {
      const ix = new Uint32Array((j1 - j0) * (i1 - i0) * 6); let k = 0;
      for(let j = j0; j < j1; j++) for(let i = i0; i < i1; i++){ const a = j * m.nAz + i % m.nAz, b = j * m.nAz + (i + 1) % m.nAz, c = a + m.nAz, d = b + m.nAz; ix[k++] = a; ix[k++] = b; ix[k++] = c; ix[k++] = b; ix[k++] = d; ix[k++] = c; }
      const g = new THREE.BufferGeometry(); g.setIndex(new THREE.BufferAttribute(ix, 1)); const o = new THREE.Mesh(g, groundMat); o.frustumCulled = false; ground.add(o); return o;
    };
    part(0, m.inner, 0, m.nAz);
    for(let s = 0; s < SECTORS; s++) sectors.push(part(m.inner, m.rows - 1, s * per, s === SECTORS - 1 ? m.nAz : (s + 1) * per));
  }
  for(const o of ground.children) if(o !== crest){ o.geometry.setAttribute('position', pos); o.geometry.setAttribute('normal', nor); }
  if(crest){ ground.remove(crest); crest.geometry.dispose(); }
  crest = lineMesh(m.crest, null, crestMat, 2); crest.visible = opt.crest; ground.add(crest);
  ground.position.set(ox, oy, 0);
}
function setRing(i, tex, x, y, half){            // x, y in world metres; tex null = off
  const U = groundMat.uniforms, old = U['t' + i].value;
  U['t' + i].value = tex || blank; U['r' + i].value.set(x || 0, y || 0, half || 1, tex ? 1 : 0);
  if(old !== blank && old !== tex) old.dispose();
}
function resize(){
  const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); cam.aspect = w / h; setFov(); redraw();
}
const look = new THREE.Vector3(), tmp4 = new THREE.Matrix4();
function render(){
  renderer.clear();
  cam.updateMatrixWorld(); cam.updateProjectionMatrix();
  sky.material.uniforms.inv.value.multiplyMatrices(cam.matrixWorld, tmp4.copy(cam.projectionMatrixInverse));
  cam.getWorldDirection(look);
  const near = !Fly.on && Math.hypot(cam.position.x - ground.position.x, cam.position.y - ground.position.y) < 25, steep = Math.abs(look.z) > .75;
  const half = Math.atan(Math.tan(cam.fov * Math.PI / 360) * Math.hypot(1, cam.aspect)) + Math.PI / SECTORS + .05, az = Math.atan2(look.x, look.y);
  sectors.forEach((o, s) => { const d = az - (s + .5) / SECTORS * 2 * Math.PI; o.visible = !near || steep || Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) < half / Math.max(.4, Math.cos(Math.asin(look.z))); });
  Lidar.uniforms(groundMat.uniforms);
  for(const m of lineMats) m.uniforms.res.value.set(innerWidth, innerHeight);
  renderer.render(scene3, cam);
}
let dirty = false;
const redraw = () => { dirty = true; };
