// Shared runtime for interactive figures.
//
// A post registers a figure by id; the matching {{ interactive(id="...") }} shortcode
// provides the markup. Figures are set up lazily when they scroll into view, only
// redraw when something changed (or while animating), and pause off screen.
//
//   import { registerFigure } from "figures";
//   registerFigure("photons", (fig) => {
//     const { g } = fig.canvas2d();
//     fig.slider({ label: "Time", min: 0, max: 1, value: 0.5, onInput: () => fig.invalidate() });
//     return { draw() { ... }, resize() { ... }, theme() { ... } };
//   });

const setups = new Map();
const figures = new Set();
const reducedMotionQuery = matchMedia("(prefers-reduced-motion: reduce)");

export function registerFigure(id, setup) {
  setups.set(id, setup);
  for (const root of document.querySelectorAll(`figure.interactive[data-figure="${id}"]`)) {
    observe(root);
  }
}

/** Reads the theme's CSS colour variables (custom.css :root.light / :root.dark). */
export function themeColors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
  return {
    bg0: v("--bg-0", "#fbfaf8"),
    bg1: v("--bg-1", "#f3f1ec"),
    bg2: v("--bg-2", "#e9e6de"),
    text0: v("--text-0", "#1c1c1a"),
    text1: v("--text-1", "#55534d"),
    text2: v("--text-2", "#85817a"),
    border: v("--border-color", "#e2ded4"),
    primary: v("--primary-color", "#2f4b91"),
    dark: document.documentElement.classList.contains("dark"),
  };
}

class Figure {
  constructor(root) {
    this.root = root;
    this.stage = root.querySelector(".interactive-stage");
    this.controls = root.querySelector(".interactive-controls");
    this.width = this.stage.clientWidth;
    this.height = this.stage.clientHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.colors = themeColors();
    this.reducedMotion = reducedMotionQuery.matches;
    this.visible = true;
    this.dirty = true;
    this.animating = false;
    this.lastTime = 0;
    this.canvases = [];
    this.api = {};
  }

  /** Creates a 2D canvas filling the stage, sized for the device pixel ratio. */
  canvas2d() {
    const canvas = document.createElement("canvas");
    this.stage.appendChild(canvas);
    const g = canvas.getContext("2d");
    const entry = { canvas, g };
    this.canvases.push(entry);
    this.sizeCanvas(entry);
    return entry;
  }

  sizeCanvas({ canvas, g }) {
    canvas.width = Math.max(1, Math.round(this.width * this.dpr));
    canvas.height = Math.max(1, Math.round(this.height * this.dpr));
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  /** Adds a labelled range slider. Returns { value, set(v), input }. */
  slider({ label, min = 0, max = 1, step = "any", value = min, format = (v) => v.toFixed(2), onInput }) {
    const row = document.createElement("label");
    row.className = "interactive-slider";
    const name = document.createElement("span");
    name.className = "interactive-label";
    name.textContent = label;
    const input = document.createElement("input");
    Object.assign(input, { type: "range", min, max, step, value });
    const out = document.createElement("output");
    row.append(name, input, out);
    this.controls.appendChild(row);
    const handle = {
      input,
      get value() {
        return Number(input.value);
      },
      set(v) {
        input.value = v;
        out.textContent = format(Number(input.value));
      },
    };
    out.textContent = format(Number(input.value));
    input.addEventListener("input", () => {
      out.textContent = format(Number(input.value));
      onInput?.(Number(input.value));
      this.invalidate();
    });
    return handle;
  }

  /** Adds a checkbox. Returns { value, set(v) }. */
  toggle({ label, value = false, onChange }) {
    const row = document.createElement("label");
    row.className = "interactive-toggle";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = value;
    row.append(input, document.createTextNode(label));
    this.controls.appendChild(row);
    input.addEventListener("change", () => {
      onChange?.(input.checked);
      this.invalidate();
    });
    return {
      get value() {
        return input.checked;
      },
      set(v) {
        input.checked = v;
      },
    };
  }

  /** Adds a row of mutually exclusive buttons. Returns { value, set(v) }. */
  segmented({ options, value = options[0].value, onChange }) {
    const group = document.createElement("div");
    group.className = "interactive-segmented";
    group.setAttribute("role", "group");
    let current = value;
    const buttons = options.map((opt) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = opt.label;
      b.addEventListener("click", () => set(opt.value, true));
      group.appendChild(b);
      return [opt.value, b];
    });
    const set = (v, notify = false) => {
      current = v;
      for (const [val, b] of buttons) b.setAttribute("aria-pressed", String(val === v));
      if (notify) {
        onChange?.(v);
        this.invalidate();
      }
    };
    set(value);
    this.controls.appendChild(group);
    return {
      get value() {
        return current;
      },
      set,
    };
  }

  /** Adds a play/pause button driving fig.animate(). */
  playButton({ playing = false, onToggle } = {}) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "interactive-play";
    const sync = () => {
      b.textContent = this.animating ? "❚❚ Pause" : "▶ Play";
      b.setAttribute("aria-pressed", String(this.animating));
    };
    b.addEventListener("click", () => {
      this.animate(!this.animating);
      onToggle?.(this.animating);
      sync();
    });
    this.controls.prepend(b);
    this.animate(playing && !this.reducedMotion);
    sync();
    return { sync };
  }

  /** A text line under the figure for live values. */
  readout() {
    const el = document.createElement("p");
    el.className = "interactive-readout";
    el.setAttribute("aria-live", "polite");
    this.controls.appendChild(el);
    return el;
  }

  /** Request a redraw on the next frame. */
  invalidate() {
    this.dirty = true;
    schedule();
  }

  /** Start or stop continuous redraws (only run while the figure is on screen). */
  animate(on) {
    this.animating = on;
    if (on) this.lastTime = 0;
    schedule();
  }

  frame(now) {
    if (!this.visible || !(this.dirty || this.animating)) return;
    const dt = this.lastTime ? Math.min((now - this.lastTime) / 1000, 0.1) : 0;
    this.lastTime = this.animating ? now : 0;
    this.dirty = false;
    this.api.draw?.(now / 1000, dt);
  }

  resize() {
    const w = this.stage.clientWidth;
    const h = this.stage.clientHeight;
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.canvases.forEach((c) => this.sizeCanvas(c));
    this.api.resize?.(w, h);
    this.invalidate();
  }

  retheme() {
    this.colors = themeColors();
    this.api.theme?.(this.colors);
    this.invalidate();
  }
}

// ---------------------------------------------------------------------------
// Scheduling, visibility, resize and theme tracking shared by all figures.

let frameRequested = false;
function schedule() {
  if (frameRequested) return;
  frameRequested = true;
  requestAnimationFrame((now) => {
    frameRequested = false;
    for (const f of figures) f.frame(now);
    for (const f of figures) {
      if (f.visible && (f.dirty || f.animating)) {
        schedule();
        break;
      }
    }
  });
}

const resizeObserver = new ResizeObserver((entries) => {
  for (const e of entries) e.target.__figure?.resize();
});

const visibilityObserver = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      const root = e.target;
      if (e.isIntersecting && !root.__figure) start(root);
      const f = root.__figure;
      if (f) {
        f.visible = e.isIntersecting;
        if (f.visible) f.invalidate();
      }
    }
  },
  { rootMargin: "200px 0px" },
);

function observe(root) {
  if (root.__observed) return;
  root.__observed = true;
  visibilityObserver.observe(root);
}

function start(root) {
  const setup = setups.get(root.dataset.figure);
  if (!setup) return;
  const fig = new Figure(root);
  root.__figure = fig;
  fig.stage.__figure = fig;
  const fail = (err) => {
    console.error(`figure "${root.dataset.figure}" failed to start`, err);
    root.classList.add("interactive-failed");
    figures.delete(fig);
  };
  figures.add(fig);
  resizeObserver.observe(fig.stage);
  try {
    // A setup may return the api directly, or a Promise of it (e.g. after a
    // dynamic import("three"), so heavy libraries load only when needed).
    const result = setup(fig);
    if (result && typeof result.then === "function") {
      result.then((api) => {
        fig.api = api || {};
        fig.invalidate();
      }, fail);
    } else {
      fig.api = result || {};
      fig.invalidate();
    }
  } catch (err) {
    fail(err);
  }
}

// The theme toggle swaps the `light` / `dark` class on <html>; wait a frame so the
// new CSS variables are applied before figures read them.
const retheme = () => requestAnimationFrame(() => figures.forEach((f) => f.retheme()));
new MutationObserver(retheme).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ["class"],
});
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", retheme);
reducedMotionQuery.addEventListener("change", () => {
  for (const f of figures) f.reducedMotion = reducedMotionQuery.matches;
});

// ---------------------------------------------------------------------------
// Small helpers figures commonly need.

/** Deterministic pseudo-random numbers (mulberry32), so figures look the same on every load. */
export function seededRandom(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
export const lerp = (a, b, t) => a + (b - a) * t;

/** Linear [0,1] light value -> sRGB-encoded [0,1] for display. */
export function linearToSrgb(x) {
  x = clamp(x);
  return x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}
