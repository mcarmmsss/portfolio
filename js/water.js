import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const canvas = document.getElementById('water');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const isSmall = () => innerWidth < 760;

// phones: lower resolution, no antialias (saves battery)
const phone = matchMedia('(max-width: 900px)').matches;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !phone, alpha: false, powerPreference: phone ? 'low-power' : 'default' });
renderer.setPixelRatio(phone ? Math.min(devicePixelRatio, 1.25) : Math.min(devicePixelRatio, 2));

// three layers: the pond floor colour, the 3d pond (fish + water surface),
// and an overlay for the title's reflection
const back = new THREE.Scene();
const world = new THREE.Scene();
const scene = new THREE.Scene();
// overlay camera: 1 unit = 1 css pixel, y goes down like the page
const camera = new THREE.OrthographicCamera(0, 1, 0, 1, -2000, 2000);
// the pond is seen from slightly in front, tilted back from straight down
const TILT = THREE.MathUtils.degToRad(14);
const view = new THREE.PerspectiveCamera(32, 1, 0.1, 400);
const FISH_Y = -0.9, FLOOR_Y = -1.6;
renderer.autoClear = false;

let W = 0, H = 0;
const clock = new THREE.Clock();

// ---------- light ----------
// sunlight focused by the moving surface: bright wavy lines that drift over
// the pond floor and over the fish backs
const CAUSTIC = `
  float caustic(vec2 uv, float t) {
    vec2 p = uv * 6.2831 - 250.0;
    vec2 i = p;
    float c = 1.0;
    for (int n = 0; n < 4; n++) {
      float tt = t * (1.0 - 3.5 / float(n + 1));
      i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
      c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / 0.005), p.y / (cos(i.y + tt) / 0.005)));
    }
    c /= 4.0;
    c = 1.17 - pow(c, 1.4);
    return clamp(pow(abs(c), 8.0), 0.0, 1.5);
  }
`;
const shared = {
  uTime: { value: 0 },
  uRes: { value: new THREE.Vector2(1, 1) },
  uBufH: { value: 1 },
};

// ---------- pond floor (flat colour from the figma, lit from the upper left) ----------
const bgMat = new THREE.ShaderMaterial({
  uniforms: { uTime: shared.uTime, uRes: shared.uRes, uTop: { value: new THREE.Color('#2C3B4E') } },
  vertexShader: `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position.xy * 2.0, 0.0, 1.0); }
  `,
  fragmentShader: `
    uniform vec3 uTop; uniform vec2 uRes; uniform float uTime;
    varying vec2 vUv;
    ${CAUSTIC}
    void main() {
      vec2 p = vec2(vUv.x * uRes.x / uRes.y, vUv.y);
      float v = mix(0.7, 1.06, smoothstep(0.0, 1.0, vUv.y));
      // broad light from the upper left, fading towards the far corner
      vec2 sunPos = vec2(0.22 * uRes.x / uRes.y, 1.08);
      float pool = exp(-dot(p - sunPos, p - sunPos) / 0.6);
      vec3 col = uTop * v + vec3(0.55, 0.66, 0.8) * pool * 0.12;
      // caustics everywhere, stronger where the light is
      float c = caustic(p * 1.6 + vec2(0.0, uTime * 0.01), uTime * 0.32);
      col += vec3(0.78, 0.86, 0.95) * c * (0.05 + pool * 0.1);
      gl_FragColor = vec4(col, 1.0);
      #include <colorspace_fragment>
    }
  `,
  depthWrite: false,
});
const bg = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), bgMat);
bg.frustumCulled = false;
bg.renderOrder = 0;
back.add(bg);

// ---------- water surface (on top of the fish) ----------
// a gently moving height field plus click ripples; its slopes catch the sun,
// so faces tilted towards the light brighten, faces away darken, and steep
// bits flash small glints
const MAX_RIPPLES = 14;
const ripples = Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector4(0, 0, -100, 0));
let rippleIdx = 0;

// surface height: slow waves plus click ripples (shared with the reflection)
const HEIGHT = `
    float waves(vec2 p) {
      float t = uTime;
      float h = 0.0;
      h += sin(dot(p, vec2(0.0061, 0.0023)) + t * 0.55) * 1.0;
      h += sin(dot(p, vec2(-0.0042, 0.0071)) + t * 0.42) * 0.8;
      h += sin(dot(p, vec2(0.0113, -0.0057)) + t * 0.83) * 0.45;
      h += sin(dot(p, vec2(0.0171, 0.0129)) - t * 1.05) * 0.25;
      h += sin(dot(p, vec2(-0.0263, 0.0187)) + t * 1.4) * 0.12;
      return h * 6.0;
    }

    float rings(vec2 p) {
      float h = 0.0;
      for (int i = 0; i < ${MAX_RIPPLES}; i++) {
        vec4 r = uR[i];
        float age = uTime - r.z;
        if (age < 0.0 || age > 4.0) continue;
        float rad = age * 170.0;
        float x = distance(p, r.xy) - rad;
        h += exp(-x * x / 2400.0) * sin(x * 0.11) * r.w * exp(-age * 1.0) / (1.0 + rad * 0.004);
      }
      return h * 14.0;
    }

    float height(vec2 p) { return waves(p) + rings(p); }
`;

const rippleMat = new THREE.ShaderMaterial({
  uniforms: { uTime: shared.uTime, uRes: shared.uRes, uR: { value: ripples } },
  vertexShader: `
    varying vec2 vP;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vP = wp.xy;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: `
    uniform float uTime; uniform vec2 uRes; uniform vec4 uR[${MAX_RIPPLES}];
    varying vec2 vP;
    ${HEIGHT}
    void main() {
      float e = 3.0;
      float h0 = height(vP);
      vec2 g = vec2(height(vP + vec2(e, 0.0)) - h0, height(vP + vec2(0.0, e)) - h0) / e;
      vec3 n = normalize(vec3(-g * 2.2, 1.0));
      // sun up and to the left of the screen (y runs down the page)
      vec3 L = normalize(vec3(-0.35, -0.5, 1.0));
      float facing = dot(n.xy, normalize(L.xy)) * 3.0;
      vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
      float glint = pow(max(dot(n, H), 0.0), 900.0);
      // light falls off away from the sun's side
      vec2 q = vP / uRes.y;
      float reach = mix(1.0, 0.45, smoothstep(0.0, 1.6, length(q - vec2(0.2 * uRes.x / uRes.y, 0.0))));
      vec3 col;
      float a;
      if (facing > 0.0) { col = vec3(0.86, 0.91, 1.0); a = facing * 0.16 * reach; }
      else { col = vec3(0.05, 0.08, 0.13); a = -facing * 0.12; }
      col = mix(col, vec3(1.0, 0.97, 0.9), clamp(glint * 2.0, 0.0, 1.0));
      a = clamp(a + glint * 0.8 * reach, 0.0, 0.75);
      gl_FragColor = vec4(col, a);
      #include <colorspace_fragment>
    }
  `,
  transparent: true,
  depthWrite: false,
  depthTest: false,
  side: THREE.DoubleSide,
});
const rippleMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), rippleMat);
rippleMesh.renderOrder = 10;

function addRipple(x, y, strength) {
  ripples[rippleIdx].set(x, y, clock.elapsedTime, strength);
  const w = toWorld(x, y, 0);
  if (w) waveRipples[rippleIdx].set(w.x, w.z, clock.elapsedTime, strength);
  rippleIdx = (rippleIdx + 1) % MAX_RIPPLES;
}

// ---------- the water surface, as a real 3d sheet ----------
// a fine grid of triangles; each point is lifted by slow waves plus click
// ripples on the graphics card, and lit as one smooth surface
const waveRipples = Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector4(0, 0, -100, 0));
const waterU = { uTime: shared.uTime, uR: { value: waveRipples } };
const waterMat = new THREE.MeshStandardMaterial({
  color: '#2C3B4E', roughness: 0.14, metalness: 0.05, transparent: true, opacity: 0.4, depthWrite: false,
});
waterMat.onBeforeCompile = (sh) => {
  Object.assign(sh.uniforms, waterU);
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', `#include <common>
      uniform float uTime; uniform vec4 uR[${MAX_RIPPLES}];
      float height(vec2 p) {
        float t = uTime, h = 0.0;
        h += sin(dot(p, vec2(0.55, 0.21)) + t * 0.7) * 0.35;
        h += sin(dot(p, vec2(-0.38, 0.64)) + t * 0.55) * 0.3;
        h += sin(dot(p, vec2(1.02, -0.51)) + t * 1.1) * 0.12;
        for (int i = 0; i < ${MAX_RIPPLES}; i++) {
          vec4 r = uR[i];
          float age = t - r.z;
          if (age < 0.0 || age > 4.0) continue;
          float rad = age * 3.2;
          float x = distance(p, r.xy) - rad;
          h += exp(-x * x / 0.9) * sin(x * 3.6) * r.w * exp(-age * 0.9) / (1.0 + rad * 0.15) * 1.6;
        }
        return h * 0.45;
      }`)
    .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
      {
        vec2 q = (modelMatrix * vec4(position, 1.0)).xz;
        float e = 0.08, h0 = height(q);
        float dx = (height(q + vec2(e, 0.0)) - h0) / e;
        float dz = (height(q + vec2(0.0, e)) - h0) / e;
        objectNormal = normalize(vec3(-dx, dz, 1.0));
      }`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      transformed.z += height((modelMatrix * vec4(position, 1.0)).xz);`);
};
let waterMesh = null;
function buildWater() {
  if (waterMesh) { world.remove(waterMesh); waterMesh.geometry.dispose(); }
  // cover everything the camera sees, with room for the waves at the edges
  const a = toWorld(0, 0, 0), b = toWorld(W, H, 0), c = toWorld(0, H, 0), d = toWorld(W, 0, 0);
  const xs = [a.x, b.x, c.x, d.x], zs = [a.z, b.z, c.z, d.z];
  const w = Math.max(...xs) - Math.min(...xs) + 4, h = Math.max(...zs) - Math.min(...zs) + 4;
  const n = phone ? 80 : 150;
  waterMesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h, n, Math.round(n * h / w)), waterMat);
  waterMesh.rotation.x = -Math.PI / 2;
  waterMesh.position.set((Math.max(...xs) + Math.min(...xs)) / 2, 0, (Math.max(...zs) + Math.min(...zs)) / 2);
  waterMesh.frustumCulled = false;
  waterMesh.renderOrder = 5;
  world.add(waterMesh);
}

// screen point -> point in the pond at height y
const _ray = new THREE.Raycaster(), _ndc = new THREE.Vector2(), _plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
function toWorld(px, py, y) {
  _ndc.set(px / W * 2 - 1, -(py / H) * 2 + 1);
  _ray.setFromCamera(_ndc, view);
  _plane.constant = -y;
  return _ray.ray.intersectPlane(_plane, new THREE.Vector3());
}

// ---------- reflection of the title, on the water ----------
// the figma artwork is drawn into the pond so the waves and ripples bend it
const reflEl = document.querySelector('.cover-reflection');
let reflMesh = null;
if (reflEl) {
  const PAD = 40;
  const reflMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: shared.uTime, uR: { value: ripples },
      uMap: { value: null }, uBox: { value: new THREE.Vector4(0, 0, 1, 1) },
    },
    vertexShader: rippleMat.vertexShader,
    fragmentShader: `
      uniform float uTime; uniform vec4 uR[${MAX_RIPPLES}];
      uniform sampler2D uMap; uniform vec4 uBox;
      varying vec2 vP;
      ${HEIGHT}
      void main() {
        float e = 3.0;
        float h0 = height(vP);
        vec2 g = vec2(height(vP + vec2(e, 0.0)) - h0, height(vP + vec2(0.0, e)) - h0) / e;
        // reflections smear sideways in rolling bands
        vec2 off = clamp(g * vec2(22.0, 34.0), -26.0, 26.0);
        off.x += sin(vP.y * 0.32 + uTime * 1.6) * 1.6 + sin(vP.y * 0.11 - uTime * 0.9) * 2.2;
        vec2 uv = (vP + off - uBox.xy) / uBox.zw;
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) discard;
        vec4 c = texture2D(uMap, vec2(uv.x, 1.0 - uv.y));
        // fainter where the surface is broken up
        c.a *= 1.0 - clamp(length(g) * 0.35, 0.0, 0.45);
        gl_FragColor = c;
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    side: THREE.DoubleSide,
  });
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas');
    c.width = 2040; c.height = 170;
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    reflMat.uniforms.uMap.value = tex;
    reflMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), reflMat);
    reflMesh.frustumCulled = false;
    reflMesh.renderOrder = 5;
    reflMesh.userData.pad = PAD;
    scene.add(reflMesh);
    placeReflection();
    document.documentElement.classList.add('reflection-in-water');
  };
  img.src = reflEl.getAttribute('src');
}

function placeReflection() {
  if (!reflMesh) return;
  const b = reflEl.getBoundingClientRect();
  const pad = reflMesh.userData.pad;
  reflMesh.visible = b.bottom > -pad && b.top < H + pad && b.width > 0;
  reflMesh.scale.set(b.width + pad * 2, b.height + pad * 2, 1);
  reflMesh.position.set(b.left + b.width / 2, b.top + b.height / 2, 0);
  reflMesh.material.uniforms.uBox.value.set(b.left, b.top, b.width, b.height);
}

// caustic light on the fish too (screen space, so it lines up with the floor)
function causticSkin(m) {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = shared.uTime;
    sh.uniforms.uBufH = shared.uBufH;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uBufH;\n' + CAUSTIC)
      .replace('#include <opaque_fragment>', `
        vec2 cq = gl_FragCoord.xy / uBufH;
        outgoingLight += diffuseColor.rgb * caustic(cq * 1.6 + vec2(0.02, uTime * 0.01 + 0.015), uTime * 0.32) * 0.55;
        #include <opaque_fragment>`);
  };
}

// ---------- koi ----------
const PATTERNS = ['kohaku', 'sanke', 'showa', 'tancho'];
const texLoader = new THREE.TextureLoader();
const skins = {};
function skin(name) {
  if (!skins[name]) {
    const t = texLoader.load(`assets/koi/${name}.jpg?v=3`);
    t.flipY = false; // gltf uv convention
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    skins[name] = t;
  }
  return skins[name];
}

// soft blob for the shadow on the pond floor
function shadowTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 96;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(128, 48, 4, 128, 48, 120);
  grd.addColorStop(0, 'rgba(0,0,0,0.9)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.setTransform(1, 0, 0, 0.38, 0, 29.8);
  g.fillStyle = grd;
  g.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}
const shadowMap = shadowTexture();

const pmrem = new THREE.PMREMGenerator(renderer);
world.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
world.environmentIntensity = 0.3;
world.add(new THREE.HemisphereLight(0xfff8f0, 0x8a96a8, 1.6));
const sun = new THREE.DirectionalLight(0xfff4e8, 2.6);
sun.position.set(-6, 10, -6); // upper left of the screen, above the water
world.add(sun);

let model = null; // { scene, clip, len }

class Koi {
  constructor({ length, speed, pattern }) {
    this.length = length;
    this.speed = speed;
    this.dart = 0;
    this.angle = Math.random() * Math.PI * 2;
    this.spin = 0; // turning speed, eased so the swim stays smooth
    this.drift = Math.random() * 100;
    const spot = freeSpot(length);
    this.x = spot.x;
    this.y = spot.y;

    const body = SkeletonUtils.clone(model.scene);
    body.traverse((o) => {
      if (!o.isMesh) return;
      o.frustumCulled = false;
      o.material = o.material.clone();
      o.material.side = THREE.DoubleSide; // the page camera is mirrored on y
      const m = o.material;
      if (m.name === 'KoiSkin') { m.map = skin(pattern); m.roughness = 0.42; causticSkin(m); }
      if (m.name === 'Koi_Fin') { m.color.set(0xf4f2ee); m.opacity = 0.72; m.roughness = 0.25; }
    });

    this.root = new THREE.Group();
    this.root.add(body);
    this.root.renderOrder = 3;

    this.mixer = new THREE.AnimationMixer(body);
    const swim = this.mixer.clipAction(model.clip);
    swim.time = Math.random() * model.clip.duration;
    swim.play();

    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
      map: shadowMap, color: 0x0a1018, transparent: true, opacity: 0.4, depthWrite: false }));
    this.shadow.renderOrder = 2;

    world.add(this.shadow, this.root);
  }

  remove() {
    world.remove(this.shadow, this.root);
    this.mixer.stopAllAction();
  }

  // points along the spine, head first
  points() {
    const c = Math.cos(this.angle), n = Math.sin(this.angle), L = this.length;
    return [0.45, 0.22, 0, -0.22, -0.42].map((k) => [this.x + c * L * k, this.y + n * L * k]);
  }

  hit(px, py) {
    const dx = px - this.x, dy = py - this.y;
    const c = Math.cos(this.angle), n = Math.sin(this.angle);
    return Math.abs(dx * c + dy * n) < this.length * 0.5 && Math.abs(-dx * n + dy * c) < this.length * 0.14;
  }

  startle(px, py) {
    // swim off away from the tap, a little to one side
    this.fleeAngle = Math.atan2(this.y - py, this.x - px) + (Math.random() - 0.5) * 1.2;
    this.dart = 1;
    this.goal = null;
  }

  steer(dt) {
    let want;
    if (this.dart > 0.25) {
      want = this.fleeAngle;
    } else {
      // wander towards a spot of its own, pick a new one when close
      if (!this.goal || Math.hypot(this.goal.x - this.x, this.goal.y - this.y) < this.length * 0.5) {
        this.goal = freeSpot(this.length, this);
      }
      // slow lazy meander instead of random twitching
      this.drift += dt * 0.35;
      const meander = Math.sin(this.drift) * 0.35 + Math.sin(this.drift * 2.3 + 1.7) * 0.15;
      let gx = this.goal.x - this.x, gy = this.goal.y - this.y;
      const gl = Math.hypot(gx, gy) || 1;
      gx /= gl; gy /= gl;
      // keep clear of the other fish: look a little ahead of the head
      // and turn away from the nearest part of any body in the way
      const c = Math.cos(this.angle), n = Math.sin(this.angle);
      const look = this.length * 0.35;
      const probes = [this.points()[0], [this.x + c * (this.length * 0.45 + look), this.y + n * (this.length * 0.45 + look)]];
      this.blocked = 0;
      for (const o of fish) {
        if (o === this) continue;
        const reach = (this.length + o.length) * 0.4;
        for (const pr of probes) {
          for (const q of o.points()) {
            const dx = pr[0] - q[0], dy = pr[1] - q[1];
            const d = Math.hypot(dx, dy) || 1;
            if (d < reach) {
              const f = 1 - d / reach;
              const k = f * f * 6;
              gx += (dx / d) * k; gy += (dy / d) * k;
              this.blocked = Math.max(this.blocked, f);
            }
          }
        }
      }
      want = Math.atan2(gy, gx) + meander;
    }
    const diff = Math.atan2(Math.sin(want - this.angle), Math.cos(want - this.angle));
    const maxSpin = 0.9 + this.dart * 3.5 + (this.blocked || 0) * 1.6;
    const target = Math.max(-maxSpin, Math.min(maxSpin, diff * 1.4));
    this.spin += (target - this.spin) * Math.min(1, dt * (2.2 + this.dart * 6));
    this.angle += this.spin * dt;
  }

  update(dt) {
    this.dart = Math.max(0, this.dart - dt * 0.7);
    const speed = this.speed * (1 + this.dart * 2.5) * (1 - (this.blocked || 0) * 0.55);
    this.steer(dt);
    this.x += Math.cos(this.angle) * speed * dt;
    this.y += Math.sin(this.angle) * speed * dt;

    this.mixer.timeScale = 0.5 + 2.7 * speed / this.length;
    this.mixer.update(dt);
  }

  // the swimming is worked out in screen pixels; here it is placed in the pond
  place() {
    const p = toWorld(this.x, this.y, FISH_Y);
    const q = toWorld(this.x + Math.cos(this.angle) * 10, this.y + Math.sin(this.angle) * 10, FISH_Y);
    if (!p || !q) return;
    const a = Math.atan2(q.z - p.z, q.x - p.x);
    const len = this.length * pxToWorld;
    this.root.position.copy(p);
    this.root.rotation.y = -a - Math.PI / 2;
    this.root.scale.setScalar(len / model.len);
    const s = toWorld(this.x + this.length * 0.08, this.y + this.length * 0.12, FLOOR_Y);
    if (s) this.shadow.position.copy(s);
    this.shadow.rotation.set(-Math.PI / 2, 0, -a);
    this.shadow.scale.set(len * 1.05, len * 0.4, 1);
  }
}

let fish = [];
let pxToWorld = 0.01;

// bodies never pass through each other: push apart any spine points that get too close
function separate(dt) {
  for (let i = 0; i < fish.length; i++) {
    for (let j = i + 1; j < fish.length; j++) {
      const a = fish[i], b = fish[j];
      const gap = (a.length + b.length) * 0.17;
      let px = 0, py = 0;
      const pa = a.points(), pb = b.points();
      for (const p of pa) for (const q of pb) {
        const dx = p[0] - q[0], dy = p[1] - q[1];
        const d = Math.hypot(dx, dy) || 0.001;
        if (d < gap) { const k = (gap - d) / d; px += dx * k; py += dy * k; }
      }
      if (px || py) {
        const m = Math.min(1, dt * 8) * 0.5;
        a.x += px * m; a.y += py * m;
        b.x -= px * m; b.y -= py * m;
      }
    }
  }
}

function freeSpot(len, self) {
  const pad = len * 0.35;
  let best = null, bestGap = -1;
  for (let k = 0; k < 12; k++) {
    const p = { x: -pad + Math.random() * (W + 2 * pad), y: -pad + Math.random() * (H + 2 * pad) };
    let gap = Infinity;
    for (const o of fish) {
      if (o === self) continue;
      gap = Math.min(gap, Math.hypot(p.x - o.x, p.y - o.y), o.goal ? Math.hypot(p.x - o.goal.x, p.y - o.goal.y) : Infinity);
    }
    if (gap > bestGap) { best = p; bestGap = gap; }
  }
  return best;
}

function makeFish() {
  if (!model) return;
  fish.forEach((f) => f.remove());
  const small = isSmall();
  const count = small ? 3 : 4;
  const base = W * (small ? 0.9 : 0.47); // ~900px on a 1920 screen
  fish = [];
  for (let i = 0; i < count; i++) {
    fish.push(new Koi({
      length: base * (0.8 + Math.random() * 0.4),
      speed: base * (0.08 + Math.random() * 0.06),
      pattern: PATTERNS[i % PATTERNS.length],
    }));
  }
}

new GLTFLoader().load('assets/koi/koi.glb', (gltf) => {
  // the skins are painted head to tail along the whole body, so spread the
  // body's texture coordinates evenly along its length to match
  gltf.scene.traverse((o) => {
    if (!o.isMesh || o.material.name !== 'KoiSkin') return;
    const pos = o.geometry.attributes.position, uv = o.geometry.attributes.uv;
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < pos.count; i++) { const a = -pos.getZ(i); lo = Math.min(lo, a); hi = Math.max(hi, a); }
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - (-pos.getZ(i) - lo) / (hi - lo));
    uv.needsUpdate = true;
  });
  const size = new THREE.Box3().setFromObject(gltf.scene).getSize(new THREE.Vector3());
  model = {
    scene: gltf.scene,
    clip: gltf.animations.find((a) => a.name === 'Swim') || gltf.animations[0],
    len: size.z,
  };
  makeFish();
  if (reduceMotion) { for (const f of fish) { f.update(0.016); f.place(); } draw(); }
});

// ---------- input ----------
// ripples only where the water is clicked or tapped
addEventListener('pointerdown', (e) => {
  addRipple(e.clientX, e.clientY, 1.0);
  for (const f of fish) if (f.hit(e.clientX, e.clientY)) f.startle(e.clientX, e.clientY);
}, { passive: true });

// ---------- sizing + loop ----------
function draw() {
  renderer.clear();
  renderer.render(back, camera);
  renderer.render(world, view);
  renderer.render(scene, camera);
}

function resize() {
  const wasSmall = W && W < 760;
  W = innerWidth; H = innerHeight;
  renderer.setSize(W, H, false);
  camera.right = W; camera.bottom = H; camera.updateProjectionMatrix();
  // about 20 units across the longer side of the screen
  const unit = Math.max(W, H) / 20;
  const dist = (H / unit / 2) / Math.tan(THREE.MathUtils.degToRad(view.fov / 2));
  view.aspect = W / H;
  view.position.set(0, Math.cos(TILT) * dist, Math.sin(TILT) * dist);
  view.lookAt(0, 0, 0);
  view.updateProjectionMatrix();
  view.updateMatrixWorld();
  const c0 = toWorld(W / 2, H / 2, FISH_Y), c1 = toWorld(W / 2 + 100, H / 2, FISH_Y);
  pxToWorld = c0.distanceTo(c1) / 100;
  buildWater();
  shared.uRes.value.set(W, H);
  shared.uBufH.value = renderer.getDrawingBufferSize(new THREE.Vector2()).y;
  rippleMesh.scale.set(W, H, 1);
  rippleMesh.position.set(W / 2, H / 2, 0);
  if (!fish.length || wasSmall !== isSmall()) makeFish();
}
addEventListener('resize', resize);
resize();

function tick() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;
  shared.uTime.value = t;
  placeReflection();
  for (const f of fish) f.update(dt);
  separate(dt);
  for (const f of fish) f.place();
  draw();
}

if (reduceMotion) {
  for (const f of fish) { f.update(0.016); f.place(); }
  draw();
  const still = () => { placeReflection(); draw(); };
  addEventListener('resize', still);
  addEventListener('scroll', still, { passive: true });
} else {
  renderer.setAnimationLoop(tick);
}
