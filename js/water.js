import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const canvas = document.getElementById('water');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const isSmall = () => innerWidth < 760;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));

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
    uniform vec3 uTop;
    varying vec2 vUv;
    void main() {
      // light from above: same blue, a touch lighter at the top, deeper at the bottom
      float v = mix(0.78, 1.14, smoothstep(0.0, 1.0, vUv.y));
      gl_FragColor = vec4(uTop * v, 1.0);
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
    const t = texLoader.load(`assets/koi/${name}.jpg`);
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

scene.add(new THREE.HemisphereLight(0xfff4e6, 0x1c2632, 1.7));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(-0.4, -0.6, 1); // upper left of the screen, above the water
scene.add(sun);

let model = null; // { scene, clip, len }

class Koi {
  constructor({ length, speed, follower, pattern }) {
    this.length = length;
    this.speed = speed;
    this.follower = follower;
    this.angle = Math.random() * Math.PI * 2;
    this.turn = 0;
    const spot = freeSpot(length);
    this.x = spot.x;
    this.y = spot.y;

    const body = SkeletonUtils.clone(model.scene);
    body.traverse((o) => {
      if (!o.isMesh) return;
      o.frustumCulled = false;
      o.material = o.material.clone();
      o.material.side = THREE.DoubleSide; // the page camera is mirrored on y
      if (o.material.name === 'KoiSkin') o.material.map = skin(pattern);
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

  steer(dt, target) {
    let want;
    if (this.follower && target) {
      want = Math.atan2(target.y - this.y, target.x - this.x);
    } else {
      // wander towards a spot of its own, pick a new one when close
      if (!this.goal || Math.hypot(this.goal.x - this.x, this.goal.y - this.y) < this.length * 0.5) {
        this.goal = freeSpot(this.length);
      }
      this.turn += (Math.random() - 0.5) * 1.5 * dt;
      this.turn *= 0.97;
      let gx = this.goal.x - this.x, gy = this.goal.y - this.y;
      const gl = Math.hypot(gx, gy) || 1;
      gx /= gl; gy /= gl;
      // swim away from fish that get too close
      for (const o of fish) {
        if (o === this) continue;
        const dx = this.x - o.x, dy = this.y - o.y;
        const d = Math.hypot(dx, dy) || 1;
        const reach = (this.length + o.length) * 0.5;
        if (d < reach) { gx += (dx / d) * (reach - d) / reach * 2; gy += (dy / d) * (reach - d) / reach * 2; }
      }
      want = Math.atan2(gy, gx) + this.turn;
    }
    const diff = Math.atan2(Math.sin(want - this.angle), Math.cos(want - this.angle));
    const maxTurn = (this.follower ? 2.4 : 1.2) * dt;
    this.angle += Math.max(-maxTurn, Math.min(maxTurn, diff));
  }

  update(dt, target) {
    // stop and idle when the cursor is right under the nose
    let speed = this.speed;
    if (this.follower && target) {
      const d = Math.hypot(target.x - this.x, target.y - this.y);
      speed *= Math.min(1, Math.max(0.15, (d - this.length * 0.3) / this.length));
    }
    this.steer(dt, target);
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

function freeSpot(len) {
  const pad = len * 0.35;
  let best = null, bestGap = -1;
  for (let k = 0; k < 12; k++) {
    const p = { x: -pad + Math.random() * (W + 2 * pad), y: -pad + Math.random() * (H + 2 * pad) };
    let gap = Infinity;
    for (const o of fish) gap = Math.min(gap, Math.hypot(p.x - o.x, p.y - o.y));
    if (gap > bestGap) { best = p; bestGap = gap; }
  }
  return best;
}

function makeFish() {
  if (!model) return;
  fish.forEach((f) => f.remove());
  const small = isSmall();
  const count = small ? 3 : 5;
  const base = W * (small ? 0.9 : 0.47); // ~900px on a 1920 screen
  fish = [];
  for (let i = 0; i < count; i++) {
    fish.push(new Koi({
      length: base * (0.8 + Math.random() * 0.4),
      speed: base * (i === 0 ? 0.25 : 0.08 + Math.random() * 0.06),
      follower: i === 0,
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
  if (reduceMotion) { for (const f of fish) f.update(0.016, null); renderer.render(scene, camera); }
});

// ---------- input ----------
let pointer = null;
let lastRipple = { x: -999, y: -999, t: 0 };

addEventListener('pointermove', (e) => {
  pointer = { x: e.clientX, y: e.clientY };
  const now = clock.elapsedTime;
  if (Math.hypot(e.clientX - lastRipple.x, e.clientY - lastRipple.y) > 70 && now - lastRipple.t > 0.12) {
    addRipple(e.clientX, e.clientY, 0.45);
    lastRipple = { x: e.clientX, y: e.clientY, t: now };
  }
}, { passive: true });

addEventListener('pointerdown', (e) => {
  pointer = { x: e.clientX, y: e.clientY };
  addRipple(e.clientX, e.clientY, 1.0);
}, { passive: true });

document.addEventListener('mouseout', (e) => { if (!e.relatedTarget) pointer = null; });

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
  for (const f of fish) f.update(dt, pointer);
  renderer.render(scene, camera);
}

if (reduceMotion) {
  for (const f of fish) f.update(0.016, null);
  renderer.render(scene, camera);
  addEventListener('resize', () => renderer.render(scene, camera));
} else {
  renderer.setAnimationLoop(tick);
}
