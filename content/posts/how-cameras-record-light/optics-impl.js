// 3D figures for "How Cameras Record Light": the scene, a bare sensor, and a
// pinhole camera. Loaded on demand by optics.js.
//
// Coordinates: the pinhole sits at the origin, the camera looks down -z, and the
// sensor is a WS x HS rectangle at z = +d behind the hole, facing the scene.
// One world unit is 10 cm, so the default sensor is 60 x 40 mm.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { seededRandom } from "figures";

const WS = 0.6; // sensor width
const HS = 0.4; // sensor height
const SIM_RES = [300, 200];
const SKY = "#a9c6ea";

// ---------------------------------------------------------------------------
// The scene every figure looks at.

function checkerTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  g.fillStyle = "#c9c2b4";
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = "#6f6a61";
  g.fillRect(0, 0, 32, 32);
  g.fillRect(32, 32, 32, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(14, 14);
  tex.magFilter = THREE.NearestFilter;
  tex.anisotropy = 4;
  return tex;
}

function blobShadowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(0,0,0,0.55)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

const OBJECTS = [
  { kind: "sphere", color: "#d23a2a", pos: [-1.1, -0.45, -3.6], r: 0.55 },
  { kind: "sphere", color: "#3e9a45", pos: [0.25, -0.6, -4.8], r: 0.4 },
  { kind: "sphere", color: "#2f63c8", pos: [1.25, -0.35, -3.2], r: 0.65 },
  { kind: "box", color: "#e6b422", pos: [-0.1, -0.65, -2.5], r: 0.35 },
  { kind: "cylinder", color: "#ecebe6", pos: [-2.2, -0.1, -5.4], r: 0.28, h: 1.8 },
];

function buildWorld() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY);
  scene.add(new THREE.HemisphereLight(0xe4eeff, 0x6b5a48, 1.7));
  const sun = new THREE.DirectionalLight(0xfff3e0, 2.4);
  sun.position.set(-3, 6, 4);
  scene.add(sun);

  const floorGeo = new THREE.PlaneGeometry(14, 14).rotateX(-Math.PI / 2);
  const floor = new THREE.Mesh(floorGeo, new THREE.MeshStandardMaterial({ map: checkerTexture(), roughness: 0.9 }));
  floor.position.set(0, -1, -3);
  scene.add(floor);

  const shadowTex = blobShadowTexture();
  for (const o of OBJECTS) {
    let geo;
    if (o.kind === "sphere") geo = new THREE.SphereGeometry(o.r, 48, 32);
    else if (o.kind === "box") geo = new THREE.BoxGeometry(o.r * 2, o.r * 2, o.r * 2);
    else geo = new THREE.CylinderGeometry(o.r, o.r, o.h, 40);
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: o.color, roughness: 0.45 }));
    mesh.position.set(...o.pos);
    if (o.kind === "box") mesh.rotation.y = 0.5;
    if (o.kind === "cylinder") mesh.position.y = -1 + o.h / 2;
    scene.add(mesh);

    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(o.r * 3.2, o.r * 3.2).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }),
    );
    shadow.position.set(o.pos[0], -0.995, o.pos[2]);
    scene.add(shadow);
  }
  return scene;
}

// Points on visible surfaces with their colours, used to draw light rays.
function surfacePoints(count, seed) {
  const rand = seededRandom(seed);
  const pts = [];
  const spheres = OBJECTS.filter((o) => o.kind === "sphere");
  while (pts.length < count) {
    if (rand() < 0.3) {
      const x = -2.6 + 5.2 * rand();
      const z = -6 + 3.6 * rand();
      const dark = (Math.floor(x / 0.5) + Math.floor(z / 0.5)) % 2 === 0;
      pts.push({ p: new THREE.Vector3(x, -1, z), color: new THREE.Color(dark ? "#6f6a61" : "#c9c2b4") });
    } else {
      const o = spheres[Math.floor(rand() * spheres.length)];
      const n = new THREE.Vector3(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1);
      if (n.lengthSq() > 1 || n.lengthSq() < 0.01) continue;
      n.normalize();
      if (n.z < 0.25) continue; // keep points that face the camera
      pts.push({ p: new THREE.Vector3(...o.pos).addScaledVector(n, o.r), color: new THREE.Color(o.color) });
    }
  }
  return pts;
}

// ---------------------------------------------------------------------------
// Pinhole simulation: the image on the sensor is the average of many ideal
// pinhole renders taken from points spread over the hole's area. A bigger hole
// spreads each scene point over a bigger disc (blur) and lets in more light.

const QUAD_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

class PinholeSim {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.scene = scene;
    const opts = { type: THREE.HalfFloatType, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter };
    this.sampleTarget = new THREE.WebGLRenderTarget(SIM_RES[0], SIM_RES[1], { ...opts, samples: 4 });
    this.accumTarget = new THREE.WebGLRenderTarget(SIM_RES[0], SIM_RES[1], { ...opts, depthBuffer: false });
    this.camera = new THREE.PerspectiveCamera();
    this.camera.layers.set(0);

    this.quadScene = new THREE.Scene();
    const quad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        uniforms: { uSample: { value: this.sampleTarget.texture } },
        vertexShader: QUAD_VERT,
        fragmentShader: /* glsl */ `
          uniform sampler2D uSample;
          varying vec2 vUv;
          void main() { gl_FragColor = vec4(texture2D(uSample, vUv).rgb, 1.0); }
        `,
        blending: THREE.CustomBlending,
        blendEquation: THREE.AddEquation,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
        depthTest: false,
        depthWrite: false,
      }),
    );
    quad.frustumCulled = false;
    this.quadScene.add(quad);
    this.quadCamera = new THREE.OrthographicCamera();

    this.aperture = -1;
    this.distance = -1;
    this.count = 0;
    this.target = 1;
  }

  /** Hole diameter `aperture` and hole-to-sensor `distance`, in world units. */
  set(aperture, distance) {
    if (aperture === this.aperture && distance === this.distance) return;
    this.aperture = aperture;
    this.distance = distance;
    // Enough samples that the blur disc looks smooth, capped for speed.
    const blurPx = (aperture / WS) * SIM_RES[0];
    this.target = Math.min(640, Math.max(1, Math.ceil(1.3 * blurPx * blurPx)));
    this.reset();
  }

  reset() {
    const r = this.renderer;
    const prevColor = r.getClearColor(new THREE.Color());
    const prevAlpha = r.getClearAlpha();
    r.setRenderTarget(this.accumTarget);
    r.setClearColor(0x000000, 0);
    r.clear();
    r.setRenderTarget(null);
    r.setClearColor(prevColor, prevAlpha);
    this.count = 0;
  }

  get done() {
    return this.count >= this.target;
  }

  /** Adds up to `budget` more samples. */
  step(budget) {
    const r = this.renderer;
    const autoClear = r.autoClear;
    const d = this.distance;
    const n = 0.02;
    const end = Math.min(this.target, this.count + budget);
    for (; this.count < end; this.count++) {
      // R2 low-discrepancy sequence, so every partial set covers the hole evenly.
      const i = this.count;
      const u = (0.5 + i * 0.7548776662466927) % 1;
      const v = (0.5 + i * 0.5698402909980532) % 1;
      const rad = this.target === 1 ? 0 : (this.aperture / 2) * Math.sqrt(u);
      const px = rad * Math.cos(2 * Math.PI * v);
      const py = rad * Math.sin(2 * Math.PI * v);
      // The ray through hole point p that lands on sensor point s travels along
      // p - s, so this off-axis frustum covers exactly the sensor rectangle.
      this.camera.position.set(px, py, 0);
      this.camera.projectionMatrix.makePerspective(
        ((px - WS / 2) * n) / d,
        ((px + WS / 2) * n) / d,
        ((py + HS / 2) * n) / d,
        ((py - HS / 2) * n) / d,
        n,
        60,
      );
      this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
      this.camera.updateMatrixWorld();

      r.autoClear = true;
      r.setRenderTarget(this.sampleTarget);
      r.render(this.scene, this.camera);
      r.autoClear = false;
      r.setRenderTarget(this.accumTarget);
      r.render(this.quadScene, this.quadCamera);
    }
    r.autoClear = autoClear;
    r.setRenderTarget(null);
  }
}

// Shows the accumulated image. mode 0: on the 3D sensor (as physically recorded),
// 1: flat panel as recorded (upside down), 2: flat panel rotated 180 degrees.
function displayMaterial(sim, mode) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uAccum: { value: sim.accumTarget.texture },
      uScale: { value: 0 },
      uCos4: { value: 1 },
      uD: { value: 0.5 },
      uSensor: { value: new THREE.Vector2(WS, HS) },
      uMode: { value: mode },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uAccum;
      uniform float uScale, uCos4, uD;
      uniform vec2 uSensor;
      uniform int uMode;
      varying vec2 vUv;
      vec3 encode(vec3 c) {
        c = clamp(c, 0.0, 1.0);
        return mix(12.92 * c, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
      }
      void main() {
        vec2 t = uMode == 0 ? vec2(vUv.x, 1.0 - vUv.y) : (uMode == 1 ? 1.0 - vUv : vUv);
        vec3 c = texture2D(uAccum, t).rgb * uScale;
        vec2 s = (t - 0.5) * uSensor;
        float cosT = uD / sqrt(uD * uD + dot(s, s));
        c *= mix(1.0, cosT * cosT * cosT * cosT, uCos4);
        gl_FragColor = vec4(encode(c), 1.0);
      }
    `,
  });
}

// ---------------------------------------------------------------------------
// Shared figure scaffolding: a renderer, an orbiting overview camera, and
// optionally a flat panel showing the sensor image next to it.

function makeRig(fig, { panel }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(fig.dpr);
  renderer.setSize(fig.width, fig.height, false);
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.domElement.style.touchAction = "pan-y";
  fig.stage.appendChild(renderer.domElement);

  const world = buildWorld();
  const helpers = new THREE.Group();
  helpers.traverse((o) => o.layers.set(1));
  world.add(helpers);

  // Looks over the camera's right shoulder: the camera rig in front, the scene beyond.
  const camera = new THREE.PerspectiveCamera(42, 1, 0.05, 80);
  camera.position.set(panel ? 1.7 : 3.4, panel ? 1.15 : 2.0, panel ? 2.3 : 2.4);
  camera.layers.enableAll();
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(-0.25, -0.35, panel ? -1.4 : -3.6);
  controls.enableZoom = false;
  controls.enablePan = false;
  controls.maxPolarAngle = 1.5;
  controls.update();
  renderer.domElement.style.touchAction = "pan-y"; // OrbitControls sets "none"
  controls.addEventListener("change", () => fig.invalidate());

  const overlay = (cls) => {
    const el = document.createElement("div");
    el.className = cls;
    Object.assign(el.style, {
      position: "absolute",
      font: "12px var(--text-font)",
      color: "var(--text-2)",
      pointerEvents: "none",
    });
    fig.stage.appendChild(el);
    return el;
  };
  const hint = overlay("interactive-hint");
  hint.textContent = "drag to rotate";

  const rig = { renderer, world, helpers, camera, controls, panelScene: null, panelLabel: null, layout: null };

  if (panel) {
    rig.panelScene = new THREE.Scene();
    rig.panelCamera = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0, 1);
    rig.panelQuad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), null);
    rig.panelQuad.position.z = -0.5;
    rig.panelScene.add(rig.panelQuad);
    rig.panelLabel = overlay("interactive-panel-label");
    // Dragging over the image panel should not rotate the 3D view.
    fig.stage.addEventListener(
      "pointerdown",
      (e) => {
        const L = rig.layout;
        const rect = fig.stage.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = fig.height - (e.clientY - rect.top);
        const p = L?.panel;
        if (p && x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h) e.stopPropagation();
      },
      { capture: true },
    );
  }

  rig.resize = () => {
    const W = fig.width;
    const H = fig.height;
    renderer.setSize(W, H, false);
    let view;
    let panelRect = null;
    if (!panel) view = { x: 0, y: 0, w: W, h: H };
    else if (W >= 620) {
      const vw = Math.round(W * 0.58);
      view = { x: 0, y: 0, w: vw, h: H };
      panelRect = { x: vw, y: 0, w: W - vw, h: H };
    } else {
      const vh = Math.round(H * 0.55);
      view = { x: 0, y: H - vh, w: W, h: vh };
      panelRect = { x: 0, y: 0, w: W, h: H - vh };
    }
    camera.aspect = view.w / view.h;
    camera.updateProjectionMatrix();
    rig.layout = { view, panel: panelRect };
    Object.assign(hint.style, { left: `${view.x + 10}px`, top: `${H - view.y - view.h + 8}px` });
    if (panelRect) {
      const iw = Math.min(panelRect.w - 32, (panelRect.h - 52) * (WS / HS));
      const ih = iw * (HS / WS);
      const img = { x: panelRect.x + (panelRect.w - iw) / 2, y: panelRect.y + (panelRect.h - ih) / 2 - 8, w: iw, h: ih };
      rig.layout.image = img;
      Object.assign(rig.panelLabel.style, {
        left: `${img.x}px`,
        top: `${H - img.y - img.h - 22}px`,
        width: `${img.w}px`,
        textAlign: "center",
      });
    }
  };

  rig.render = (bg) => {
    const { view, panel: p, image } = rig.layout;
    renderer.setScissorTest(true);
    renderer.setViewport(view.x, view.y, view.w, view.h);
    renderer.setScissor(view.x, view.y, view.w, view.h);
    renderer.render(world, camera);
    if (p) {
      renderer.setViewport(p.x, p.y, p.w, p.h);
      renderer.setScissor(p.x, p.y, p.w, p.h);
      renderer.setClearColor(bg, 1);
      renderer.clear();
      renderer.setViewport(image.x, image.y, image.w, image.h);
      renderer.setScissor(image.x, image.y, image.w, image.h);
      renderer.render(rig.panelScene, rig.panelCamera);
    }
    renderer.setScissorTest(false);
  };

  rig.resize();
  return rig;
}

function setLayer(obj, layer) {
  obj.traverse((o) => o.layers.set(layer));
  return obj;
}

function sensorMesh(material) {
  // Faces -z (towards the hole and the scene). Double-sided so that, like a
  // ground-glass screen, the image is also visible from behind the camera.
  material.side = THREE.DoubleSide;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(WS, HS).rotateY(Math.PI), material);
  return setLayer(mesh, 1);
}

function sensorGrid(cols, rows, d, color) {
  const pts = [];
  for (let i = 0; i <= cols; i++) {
    const x = -WS / 2 + (WS * i) / cols;
    pts.push(x, -HS / 2, d - 0.002, x, HS / 2, d - 0.002);
  }
  for (let j = 0; j <= rows; j++) {
    const y = -HS / 2 + (HS * j) / rows;
    pts.push(-WS / 2, y, d - 0.002, WS / 2, y, d - 0.002);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  return setLayer(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.35 })), 1);
}

function rayLines(segments) {
  // segments: [{ a: Vector3, b: Vector3, color: Color }]
  const pos = [];
  const col = [];
  for (const s of segments) {
    pos.push(s.a.x, s.a.y, s.a.z, s.b.x, s.b.y, s.b.z);
    col.push(s.color.r, s.color.g, s.color.b, s.color.r, s.color.g, s.color.b);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  const lines = new THREE.LineSegments(
    geo,
    new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.8, depthWrite: false }),
  );
  return setLayer(lines, 1);
}

function disposeChildren(group) {
  for (const child of [...group.children]) {
    group.remove(child);
    child.traverse((o) => {
      o.geometry?.dispose();
      if (o.material && !o.userData.keepMaterial) o.material.dispose();
    });
  }
}

// ---------------------------------------------------------------------------
// Figure: the scene on its own.

export function sceneFigure(fig) {
  const rig = makeRig(fig, { panel: false });
  return {
    draw() {
      rig.render();
    },
    resize: rig.resize,
  };
}

// ---------------------------------------------------------------------------
// Figure: a sensor with no box around it. Light from every point reaches every
// pixel, so the recorded image is an even wash of the scene's average colour.

export function bareSensorFigure(fig) {
  const rig = makeRig(fig, { panel: true });
  const D = 0.5;
  const sim = new PinholeSim(rig.renderer, rig.world);
  sim.set(6, D); // a "hole" far bigger than the sensor: effectively no box at all

  const onSensor = displayMaterial(sim, 0);
  const panelMat = displayMaterial(sim, 1);
  for (const m of [onSensor, panelMat]) {
    m.uniforms.uD.value = D;
    m.uniforms.uCos4.value = 0;
  }
  const sensor = sensorMesh(onSensor);
  sensor.position.z = D;
  rig.helpers.add(sensor);
  rig.panelQuad.material = panelMat;
  rig.panelLabel.textContent = "what the sensor records";

  const COLS = 12;
  const ROWS = 8;
  const grid = sensorGrid(COLS, ROWS, D, fig.colors.text0);
  rig.helpers.add(grid);
  const rays = new THREE.Group();
  rig.helpers.add(rays);
  const sources = surfacePoints(70, 5);

  const mode = fig.segmented({
    options: [
      { label: "Light arriving at one pixel", value: "pixel" },
      { label: "Light leaving one point", value: "point" },
    ],
    value: "pixel",
    onChange: rebuild,
  });
  const pixel = fig.slider({
    label: "Pixel",
    min: 0,
    max: COLS - 1,
    step: 1,
    value: 7,
    format: (v) => `#${v + 1}`,
    onInput: rebuild,
  });

  function pixelCenter(i, j) {
    return new THREE.Vector3(-WS / 2 + (WS * (i + 0.5)) / COLS, -HS / 2 + (HS * (j + 0.5)) / ROWS, D - 0.003);
  }

  function rebuild() {
    disposeChildren(rays);
    const segs = [];
    if (mode.value === "pixel") {
      const target = pixelCenter(pixel.value, 4);
      for (const s of sources) segs.push({ a: s.p, b: target, color: s.color });
    } else {
      // One point on the top front of the red sphere.
      const red = OBJECTS[0];
      const src = {
        p: new THREE.Vector3(...red.pos).addScaledVector(new THREE.Vector3(0, 0.6, 0.8), red.r),
        color: new THREE.Color(red.color),
      };
      for (let j = 0; j < ROWS; j++) {
        for (let i = 0; i < COLS; i++) segs.push({ a: src.p, b: pixelCenter(i, j), color: src.color });
      }
    }
    rays.add(rayLines(segs));
    pixel.input.disabled = mode.value !== "pixel";
    fig.invalidate();
  }
  rebuild();

  return {
    draw() {
      sim.step(40);
      const scale = sim.count ? 1 / sim.count : 0;
      onSensor.uniforms.uScale.value = scale;
      panelMat.uniforms.uScale.value = scale;
      rig.render(new THREE.Color(fig.colors.bg1));
      if (!sim.done) fig.invalidate();
    },
    resize: rig.resize,
    theme(c) {
      grid.material.color.set(c.text0);
    },
  };
}

// ---------------------------------------------------------------------------
// Figure: a pinhole camera with adjustable hole size and depth.

export function pinholeFigure(fig) {
  const rig = makeRig(fig, { panel: true });
  const sim = new PinholeSim(rig.renderer, rig.world);
  const onSensor = displayMaterial(sim, 0);
  const panelRaw = displayMaterial(sim, 1);
  const panelUpright = displayMaterial(sim, 2);
  const mats = [onSensor, panelRaw, panelUpright];

  const sensor = sensorMesh(onSensor);
  rig.helpers.add(sensor);
  const box = new THREE.Group();
  rig.helpers.add(box);

  const A_MIN = 0.003; // 0.3 mm
  const A_MAX = 0.4; // 40 mm
  const REF = 0.03 / 0.5; // hole/depth ratio that the fixed sensitivity is tuned for
  const holeFromSlider = (s) => A_MIN * Math.pow(A_MAX / A_MIN, s);

  const hole = fig.slider({
    label: "Hole diameter",
    min: 0,
    max: 1,
    step: 0.001,
    value: 0.2,
    format: (s) => `${(holeFromSlider(s) * 100).toFixed(holeFromSlider(s) < 0.01 ? 1 : 0)} mm`,
    onInput: update,
  });
  const depth = fig.slider({
    label: "Hole to sensor",
    min: 0.15,
    max: 1.0,
    step: 0.005,
    value: 0.5,
    format: (d) => `${Math.round(d * 100)} mm`,
    onInput: update,
  });
  const upright = fig.toggle({ label: "Rotate image 180°", value: false, onChange: update });
  const fixed = fig.toggle({ label: "Fixed sensitivity", value: false, onChange: update });
  const vignette = fig.toggle({ label: "Correct corner darkening", value: false, onChange: update });
  const readout = fig.readout();

  function buildBox(a, d) {
    disposeChildren(box);
    const bw = WS * 1.12;
    const bh = HS * 1.12;
    const shell = new THREE.BoxGeometry(bw, bh, d).translate(0, 0, d / 2);
    const faces = new THREE.Mesh(
      shell,
      new THREE.MeshBasicMaterial({
        color: 0x2a2c31,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(shell),
      new THREE.LineBasicMaterial({ color: fig.colors.text1 }),
    );
    edges.userData.isEdge = true;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(a / 2, a / 2 + Math.max(0.006, a * 0.08), 48).rotateY(Math.PI),
      new THREE.MeshBasicMaterial({ color: fig.colors.primary, side: THREE.DoubleSide }),
    );
    ring.position.z = -0.002;
    ring.userData.isRing = true;

    // Rays from the sensor corners through the centre of the hole: the edges of
    // the part of the scene the camera can see.
    const segs = [];
    const rayColor = new THREE.Color(fig.colors.primary);
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      const corner = new THREE.Vector3((sx * WS) / 2, (sy * HS) / 2, d);
      const far = corner.clone().multiplyScalar(-7 / d);
      segs.push({ a: corner, b: far, color: rayColor });
    }
    const rays = rayLines(segs);
    rays.material.opacity = 0.55;
    rays.userData.isRay = true;

    box.add(setLayer(faces, 1), setLayer(edges, 1), setLayer(ring, 1), rays);
  }

  let lastBox = "";
  function update() {
    const a = holeFromSlider(hole.value);
    const d = depth.value;
    sim.set(a, d);
    sensor.position.z = d;
    const key = `${a}|${d}`;
    if (key !== lastBox) {
      buildBox(a, d);
      lastBox = key;
    }
    for (const m of mats) {
      m.uniforms.uD.value = d;
      m.uniforms.uCos4.value = vignette.value ? 0 : 1;
    }
    rig.panelQuad.material = upright.value ? panelUpright : panelRaw;
    rig.panelLabel.textContent = upright.value ? "sensor image, rotated 180°" : "sensor image, as recorded";

    const fov = (s) => ((2 * Math.atan(s / 2 / d) * 180) / Math.PI).toFixed(0);
    const brightness = ((a / d) / REF) ** 2;
    readout.textContent =
      `field of view ${fov(WS)}° × ${fov(HS)}° · f-number f/${Math.round(d / a)} · ` +
      `light reaching the sensor ×${brightness < 0.1 ? brightness.toFixed(3) : brightness.toFixed(2)}`;
    fig.invalidate();
  }
  update();

  return {
    draw() {
      sim.step(32);
      const a = sim.aperture;
      const d = sim.distance;
      const exposure = fixed.value ? ((a / d) / REF) ** 2 : 1;
      const scale = sim.count ? exposure / sim.count : 0;
      for (const m of mats) m.uniforms.uScale.value = scale;
      rig.render(new THREE.Color(fig.colors.bg1));
      if (!sim.done) fig.invalidate();
    },
    resize: rig.resize,
    theme() {
      lastBox = "";
      update();
    },
  };
}
