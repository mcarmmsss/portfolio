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

const scene = new THREE.Scene();
// screen-space camera: 1 unit = 1 css pixel, y goes down like the page
const camera = new THREE.OrthographicCamera(0, 1, 0, 1, -2000, 2000);

let W = 0, H = 0;
const clock = new THREE.Clock();

// ---------- pond (flat colour from the figma) ----------
const bgMat = new THREE.ShaderMaterial({
  uniforms: {
    uTime: { value: 0 },
    uRes: { value: new THREE.Vector2(1, 1) },
    uTop: { value: new THREE.Color('#2C3B4E') },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position.xy * 2.0, 0.0, 1.0); }
  `,
  fragmentShader: `
    uniform vec3 uTop; uniform vec2 uRes; uniform float uTime;
    varying vec2 vUv;

    float caustic(vec2 p, float t) {
      float c = 0.0;
      for (int i = 0; i < 3; i++) {
        float fi = float(i);
        p += vec2(sin(p.y * 1.7 + t * 0.6 + fi), cos(p.x * 1.5 - t * 0.5 + fi * 1.3)) * 0.35;
        c += abs(sin(p.x + p.y * 0.6 + t * 0.3));
      }
      return pow(1.0 - c / 3.0, 6.0);
    }

    void main() {
      vec2 p = vec2(vUv.x * uRes.x / uRes.y, vUv.y);
      // value falls off from the top, deeper at the bottom
      float v = mix(0.66, 1.08, smoothstep(0.0, 1.0, vUv.y));
      // a pool of light hitting the water from the upper left
      vec2 sunPos = vec2(0.22 * uRes.x / uRes.y, 1.08);
      float pool = exp(-dot(p - sunPos, p - sunPos) / 0.42);
      // a long diagonal beam through it
      vec2 dir = normalize(vec2(1.0, -0.62));
      vec2 rel = p - sunPos;
      float along = dot(rel, dir);
      float beam = exp(-pow(rel.x * dir.y - rel.y * dir.x, 2.0) / 0.05) * smoothstep(1.6, 0.0, along) * step(0.0, along);
      vec3 col = uTop * v;
      col += vec3(0.62, 0.72, 0.86) * (pool * 0.16 + beam * 0.05);
      col += vec3(0.8, 0.88, 1.0) * caustic(p * 11.0, uTime) * (0.015 + pool * 0.05);
      gl_FragColor = vec4(col, 1.0);
      #include <colorspace_fragment>
    }
  `,
  depthWrite: false,
});
const bg = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), bgMat);
bg.frustumCulled = false;
bg.renderOrder = 0;
scene.add(bg);

// ---------- ripples (drawn on top of the fish, like the surface) ----------
const MAX_RIPPLES = 14;
const ripples = Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector4(0, 0, -100, 0));
let rippleIdx = 0;

const rippleMat = new THREE.ShaderMaterial({
  uniforms: { uTime: { value: 0 }, uR: { value: ripples } },
  vertexShader: `
    varying vec2 vP;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vP = wp.xy;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: `
    uniform float uTime; uniform vec4 uR[${MAX_RIPPLES}];
    varying vec2 vP;
    void main() {
      float a = 0.0;
      for (int i = 0; i < ${MAX_RIPPLES}; i++) {
        vec4 r = uR[i];
        float age = uTime - r.z;
        if (age < 0.0 || age > 4.0) continue;
        float rad = age * 170.0;
        float x = distance(vP, r.xy) - rad;
        float ring = exp(-x * x / 1800.0) * (0.55 + 0.45 * cos(x * 0.13));
        a += ring * r.w * exp(-age * 1.15) / (1.0 + rad * 0.004);
      }
      gl_FragColor = vec4(0.85, 0.82, 0.76, clamp(a * 0.32, 0.0, 0.55));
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
scene.add(rippleMesh);

function addRipple(x, y, strength) {
  ripples[rippleIdx].set(x, y, clock.elapsedTime, strength);
  rippleIdx = (rippleIdx + 1) % MAX_RIPPLES;
}

// ---------- koi ----------
const PATTERNS = ['kohaku', 'sanke', 'showa', 'tancho', 'asagi', 'ogon', 'body'];
const texLoader = new THREE.TextureLoader();
const skins = {};
function skin(name) {
  if (!skins[name]) {
    const t = texLoader.load(`assets/koi/${name}.jpg?v=2`);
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
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.22;
scene.add(new THREE.HemisphereLight(0xfff8f0, 0x8a96a8, 1.6));
const sun = new THREE.DirectionalLight(0xfff4e8, 2.6);
sun.position.set(-0.4, -0.6, 1); // upper left of the screen, above the water
scene.add(sun);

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
      if (m.name === 'KoiSkin') { m.map = skin(pattern); m.roughness = 0.42; }
      if (m.name === 'Koi_Fin') { m.color.set(0xf4f2ee); m.opacity = 0.72; m.roughness = 0.25; }
    });

    // blender top view -> screen: back faces the viewer, head along +y
    const tilt = new THREE.Group();
    tilt.rotation.x = Math.PI / 2;
    tilt.scale.setScalar(length / model.len);
    tilt.add(body);
    this.root = new THREE.Group();
    this.root.add(tilt);
    this.root.renderOrder = 3;

    this.mixer = new THREE.AnimationMixer(body);
    const swim = this.mixer.clipAction(model.clip);
    swim.time = Math.random() * model.clip.duration;
    swim.play();

    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
      map: shadowMap, color: 0x0a1018, transparent: true, opacity: 0.45, depthWrite: false, depthTest: false }));
    this.shadow.scale.set(length * 1.05, length * 0.4, 1);
    this.shadow.renderOrder = 2;

    scene.add(this.shadow, this.root);
  }

  remove() {
    scene.remove(this.shadow, this.root);
    this.mixer.stopAllAction();
  }

  // points along the body, head first
  points() {
    const c = Math.cos(this.angle), n = Math.sin(this.angle), h = this.length * 0.4;
    return [[this.x + c * h, this.y + n * h], [this.x, this.y], [this.x - c * h, this.y - n * h]];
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
      // keep clear of the other fish, body to body
      const [head] = this.points();
      for (const o of fish) {
        if (o === this) continue;
        const reach = (this.length + o.length) * 0.32;
        for (const q of o.points()) {
          const dx = head[0] - q[0], dy = head[1] - q[1];
          const d = Math.hypot(dx, dy) || 1;
          if (d < reach) { const f = 1 - d / reach; const k = f * f * 2.5; gx += (dx / d) * k; gy += (dy / d) * k; }
        }
      }
      want = Math.atan2(gy, gx) + meander;
    }
    const diff = Math.atan2(Math.sin(want - this.angle), Math.cos(want - this.angle));
    const maxSpin = 0.9 + this.dart * 3.5;
    const target = Math.max(-maxSpin, Math.min(maxSpin, diff * 1.4));
    this.spin += (target - this.spin) * Math.min(1, dt * (2.2 + this.dart * 6));
    this.angle += this.spin * dt;
  }

  update(dt) {
    this.dart = Math.max(0, this.dart - dt * 0.7);
    const speed = this.speed * (1 + this.dart * 2.5);
    this.steer(dt);
    this.x += Math.cos(this.angle) * speed * dt;
    this.y += Math.sin(this.angle) * speed * dt;

    this.root.position.set(this.x, this.y, 0);
    this.root.rotation.z = this.angle - Math.PI / 2;
    this.shadow.position.set(this.x + this.length * 0.08, this.y + this.length * 0.12, -1);
    this.shadow.rotation.z = this.angle;

    this.mixer.timeScale = 0.5 + 2.7 * speed / this.length;
    this.mixer.update(dt);
  }
}

let fish = [];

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
  const size = new THREE.Box3().setFromObject(gltf.scene).getSize(new THREE.Vector3());
  model = {
    scene: gltf.scene,
    clip: gltf.animations.find((a) => a.name === 'Swim') || gltf.animations[0],
    len: size.z,
  };
  makeFish();
  if (reduceMotion) { for (const f of fish) f.update(0.016); renderer.render(scene, camera); }
});

// ---------- input ----------
let lastRipple = { x: -999, y: -999, t: 0 };

addEventListener('pointermove', (e) => {
  const now = clock.elapsedTime;
  if (Math.hypot(e.clientX - lastRipple.x, e.clientY - lastRipple.y) > 70 && now - lastRipple.t > 0.12) {
    addRipple(e.clientX, e.clientY, 0.45);
    lastRipple = { x: e.clientX, y: e.clientY, t: now };
  }
}, { passive: true });

addEventListener('pointerdown', (e) => {
  addRipple(e.clientX, e.clientY, 1.0);
  for (const f of fish) if (f.hit(e.clientX, e.clientY)) f.startle(e.clientX, e.clientY);
}, { passive: true });

// ---------- sizing + loop ----------
function resize() {
  const wasSmall = W && W < 760;
  W = innerWidth; H = innerHeight;
  renderer.setSize(W, H, false);
  camera.right = W; camera.bottom = H; camera.updateProjectionMatrix();
  bgMat.uniforms.uRes.value.set(W, H);
  rippleMesh.scale.set(W, H, 1);
  rippleMesh.position.set(W / 2, H / 2, 0);
  if (!fish.length || wasSmall !== isSmall()) makeFish();
}
addEventListener('resize', resize);
resize();

function tick() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;
  bgMat.uniforms.uTime.value = t;
  rippleMat.uniforms.uTime.value = t;
  for (const f of fish) f.update(dt);
  renderer.render(scene, camera);
}

if (reduceMotion) {
  for (const f of fish) f.update(0.016);
  renderer.render(scene, camera);
  addEventListener('resize', () => renderer.render(scene, camera));
} else {
  renderer.setAnimationLoop(tick);
}
