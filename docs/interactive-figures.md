# Interactive figures

How the interactive figures in posts work, and how to add them to a new post.
The first post that uses them is `content/posts/how-cameras-record-light/`; copy from it freely.

Zola only reads `content/`, `static/`, `templates/` and `sass/`, so this `docs/` folder is never published.

## Contents

- [The idea in one paragraph](#the-idea-in-one-paragraph)
- [Files involved](#files-involved)
- [How a figure gets onto the page](#how-a-figure-gets-onto-the-page)
- [Adding figures to a new post](#adding-figures-to-a-new-post)
- [Shortcode reference](#shortcode-reference)
- [`figures.js` reference](#figuresjs-reference)
- [2D figures (canvas)](#2d-figures-canvas)
- [3D figures (three.js)](#3d-figures-threejs)
- [Light and dark mode](#light-and-dark-mode)
- [Performance rules](#performance-rules)
- [Accessibility](#accessibility)
- [Testing a post](#testing-a-post)
- [Rust/WebAssembly (when you need it)](#rustwebassembly-when-you-need-it)
- [Upgrading three.js](#upgrading-threejs)
- [Pitfalls already hit](#pitfalls-already-hit)
- [Checklist for a new post](#checklist-for-a-new-post)

## The idea in one paragraph

In the Markdown you place an empty figure with a shortcode: `{{ interactive(id="pinhole") }}`.
Next to the post you put a JavaScript file that says what to draw in the figure with that id: `registerFigure("pinhole", (fig) => { ... })`.
A small shared library, `static/js/figures.js`, connects the two. It starts each figure only when it scrolls into view, gives it a canvas and controls (sliders, toggles, buttons), and redraws it when a control changes, the window is resized or the theme switches.
No bundler, no npm, no build step: the browser loads the files as they are.

## Files involved

| File | Role |
| --- | --- |
| `templates/shortcodes/interactive.html` | The `{{ interactive(...) }}` shortcode. Outputs the empty `<figure>` with a drawing area, a controls area, a caption and a no-JavaScript fallback. |
| `templates/apollo/body_end.html` | Included by the Apollo theme at the end of every page. On pages with `[extra] scripts`, it adds the import map and one `<script type="module">` per script. |
| `static/js/figures.js` | The shared runtime: `registerFigure`, controls, redraw scheduling, lazy start, resize and theme tracking, small helpers. |
| `static/custom.css`, section 14 | Styles for figures, sliders, toggles, buttons, readouts and captions. Uses the theme's colour variables. |
| `static/vendor/three/0.187.0/` | A local copy of three.js (`three.module.js`, `three.core.js`), the `OrbitControls` add-on and the licence. Served from the site itself, so no CDN is needed (matches `use_cdn = false`). |
| `content/posts/<post>/index.md` | The post. Lists its scripts in front matter and places figures with the shortcode. |
| `content/posts/<post>/*.js` | The post's figure code, stored next to the post. |

## How a figure gets onto the page

1. **Zola builds the page.** The shortcode becomes:

   ```html
   <figure class="interactive" data-figure="pinhole" style="--figure-height: 460px">
     <div class="interactive-stage" role="img" aria-label="..."></div>   <!-- canvas goes here -->
     <div class="interactive-controls"></div>                            <!-- sliders go here -->
     <noscript>...</noscript>
     <figcaption>...</figcaption>
   </figure>
   ```

2. **`body_end.html` adds the scripts** (only on pages whose front matter has `scripts`):

   ```html
   <script type="importmap">
   { "imports": {
       "three": "/vendor/three/0.187.0/three.module.js",
       "three/addons/": "/vendor/three/0.187.0/addons/",
       "figures": "/js/figures.js" } }
   </script>
   <script type="module" src="https://.../posts/<post>/sensor.js"></script>
   ```

   The import map lets your code write `import ... from "three"` or `from "figures"` with short names, without knowing the real paths.
   Script URLs are built as `page.permalink + script`, so the scripts must sit in the post's folder (see below).

3. **Your script calls `registerFigure(id, setup)`.** This does nothing heavy yet. It just watches the figure with an `IntersectionObserver`.

4. **The figure comes within 200px of the screen.** The runtime creates a `Figure` object (`fig`) and calls `setup(fig)`. Your setup creates canvases and controls and returns an object with a `draw` function (and optionally `resize` and `theme`).

5. **Redraws happen only when needed.** One shared `requestAnimationFrame` loop serves all figures. It calls `draw()` for a figure when:
   - something called `fig.invalidate()` (every control does this automatically),
   - or the figure is animating (`fig.animate(true)` or the play button),

   and only while the figure is on screen. A figure that scrolls away stops drawing.

6. **Resize and theme changes.** A `ResizeObserver` resizes the canvases and calls your `resize(w, h)`. A `MutationObserver` on `<html class="light|dark">` re-reads the colours and calls your `theme(colors)`. Both then trigger a redraw.

7. **Errors.** If `setup` throws or its promise rejects, the error is logged and the figure gets the class `interactive-failed`, which shows a short message instead of a blank box. Other figures keep working.

## Adding figures to a new post

### 1. Make the post a folder

Scripts are stored next to the post, so the post must be a *page bundle*: a folder with an `index.md`.

```
content/posts/my-post/
├── index.md
├── charts.js        ← 2D figures
└── scene.js         ← 3D figures
```

If the post is currently `content/posts/my-post.md`, move it to `content/posts/my-post/index.md`. The URL stays the same.

### 2. List the scripts in front matter

```toml
+++
title = "My Post"
date = 2026-12-01
draft = true

[extra]
comment = true
scripts = ["charts.js", "scene.js"]
+++
```

`scripts` must be under the page's own `[extra]`. Pages don't inherit a section's `extra`.

### 3. Place figures in the Markdown

```markdown
Drag the slider to see what happens:

{{ interactive(id="falloff", height="320px", caption="Light gets weaker with distance.", alt="A chart of brightness against distance, falling off as one over distance squared.") }}
```

Each `id` must be unique on the page and match a `registerFigure` call.

### 4. Write the figure

`charts.js`:

```js
import { registerFigure, clamp } from "figures";

registerFigure("falloff", (fig) => {
  const { g } = fig.canvas2d();                       // 2D canvas filling the stage
  const distance = fig.slider({
    label: "Distance",
    min: 1, max: 10, step: 0.1, value: 3,
    format: (d) => `${d.toFixed(1)} m`,
  });
  const readout = fig.readout();

  return {
    draw() {
      const { width: W, height: H, colors: c } = fig;   // CSS pixels, theme colours
      g.clearRect(0, 0, W, H);
      const brightness = clamp(1 / distance.value ** 2);
      g.fillStyle = c.primary;
      g.globalAlpha = brightness;
      g.fillRect(20, 20, W - 40, H - 40);
      g.globalAlpha = 1;
      readout.textContent = `brightness: ${(brightness * 100).toFixed(1)}%`;
    },
  };
});
```

That's all. The slider triggers a redraw on its own; you never call `requestAnimationFrame` yourself.

### 5. Preview it

```sh
zola serve --drafts
```

Draft posts are hidden without `--drafts`.

## Shortcode reference

```
{{ interactive(id="...", caption="...", alt="...", height="420px", fallback="still.png") }}
```

| Argument | Required | Default | Meaning |
| --- | --- | --- | --- |
| `id` | yes | | Matches `registerFigure("<id>", ...)`. |
| `caption` | no | none | Text under the figure. Plain text: Markdown is not rendered here. |
| `alt` | no | the caption | Description for screen readers. Describe what the figure *shows*, not that it's interactive. |
| `height` | no | `420px` | Height of the drawing area (any CSS length). The width is always the full content width. |
| `fallback` | no | a short message | Image (path relative to the post) shown when JavaScript is off. Use a screenshot of the figure. |

## `figures.js` reference

### Module exports

```js
import { registerFigure, themeColors, seededRandom, clamp, lerp, linearToSrgb } from "figures";
```

| Export | What it does |
| --- | --- |
| `registerFigure(id, setup)` | Registers a figure. `setup(fig)` returns the figure's api object, or a `Promise` of it. |
| `themeColors()` | The current theme colours (same object as `fig.colors`). |
| `seededRandom(seed)` | Returns a function giving repeatable random numbers in [0, 1). Use it instead of `Math.random()` so a figure looks the same on every load. |
| `clamp(x, lo = 0, hi = 1)` | Limits `x` to `[lo, hi]`. |
| `lerp(a, b, t)` | Linear interpolation. |
| `linearToSrgb(x)` | Converts a linear light value in [0, 1] to a display value. Use it when you compute physical light amounts and then show them. |

### The api object your setup returns

| Method | Called when |
| --- | --- |
| `draw(time, dt)` | A redraw is due. `time` in seconds, `dt` seconds since the last animated frame (0 when not animating, capped at 0.1). |
| `resize(width, height)` | The drawing area changed size. 2D canvases are already resized for you; 3D renderers need `renderer.setSize(...)` here. |
| `theme(colors)` | Light/dark mode switched. `fig.colors` is already updated; use this to update cached colours (materials, etc.). |

All three are optional, but without `draw` nothing is drawn.

### Properties of `fig`

| Property | Meaning |
| --- | --- |
| `fig.width`, `fig.height` | Drawing area size in CSS pixels. Draw in these units. |
| `fig.dpr` | Device pixel ratio used for canvases (capped at 2). |
| `fig.colors` | `{ bg0, bg1, bg2, text0, text1, text2, border, primary, dark }`. Strings usable as CSS colours, plus `dark: true/false`. |
| `fig.reducedMotion` | `true` if the reader asked for reduced motion. Don't autoplay then. |
| `fig.root`, `fig.stage`, `fig.controls` | The `<figure>`, the drawing area and the controls area elements. |

### Methods of `fig`

| Method | Returns | Notes |
| --- | --- | --- |
| `canvas2d()` | `{ canvas, g }` | A 2D canvas filling the stage, already scaled for sharp drawing on high-resolution screens. Can be called more than once to stack layers. |
| `slider({ label, min, max, step, value, format, onInput })` | `{ value, set(v), input }` | `value` is always a number. `format(v)` makes the text shown next to it. Use a logarithmic slider by sliding `log10` of the value and converting in `format` and `draw` (see `diffraction.js`). |
| `toggle({ label, value, onChange })` | `{ value, set(v) }` | A checkbox. |
| `segmented({ options: [{ label, value }], value, onChange })` | `{ value, set(v) }` | Buttons where exactly one is selected, for modes. |
| `playButton({ playing, onToggle })` | `{ sync() }` | Play/pause button driving `fig.animate`. Never autoplays with reduced motion. Call `sync()` if you change `fig.animate` yourself. |
| `readout()` | `<p>` element | A text line under the controls for live values. Set its `textContent` in `draw`. Screen readers announce changes. |
| `invalidate()` | | Ask for one redraw. Call it whenever something changes that the controls don't already cover (camera drag, a progressive render that isn't done, data that finished loading). |
| `animate(on)` | | Start or stop drawing every frame. |

Controls appear in the order you create them, except the play button, which always goes first.

## 2D figures (canvas)

Use a 2D canvas for charts, diagrams and pixel grids. `sensor.js` and `diffraction.js` are examples.

- Draw in CSS pixels using `fig.width` and `fig.height`; the scaling for sharp lines is already applied.
- Start `draw` with `g.clearRect(0, 0, W, H)`, then redraw everything. Simple and fast enough for anything you'd put in a post.
- For text, use the page font so it matches the post: `g.font = \`12px ${getComputedStyle(fig.root).fontFamily}\``.
- Keep labels inside the canvas at phone width (about 360px). Test it; it's where things break first.
- For pixel images (like the Bayer grid), draw with `fillRect` per pixel or use an `ImageData` and `putImageData` on an offscreen canvas, then `drawImage` it scaled with `g.imageSmoothingEnabled = false`.

### Animation

```js
const play = fig.playButton({ playing: true });   // autoplays unless reduced motion
return {
  draw(time, dt) {
    state.advance(dt);    // use dt, not frame counts, so speed is the same at 60 Hz and 120 Hz
    ...
  },
};
```

## 3D figures (three.js)

`optics.js` and `optics-impl.js` are the examples.

### Load three.js only when needed

three.js is large (about 420 KB gzipped). Keep the figure code in a separate file and import it inside the setup, so it's only downloaded when a 3D figure first comes close to the screen:

```js
// scene.js: listed in [extra] scripts
import { registerFigure } from "figures";

const impl = () => import("./scene-impl.js");   // imported at most once, cached by the browser
registerFigure("orbit", (fig) => impl().then((m) => m.orbitFigure(fig)));
```

```js
// scene-impl.js: NOT listed in scripts, loaded by the import above
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

export function orbitFigure(fig) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(fig.dpr);
  renderer.setSize(fig.width, fig.height, false);    // false: CSS sets the element size
  fig.stage.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, fig.width / fig.height, 0.1, 100);
  camera.position.set(3, 2, 4);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableZoom = false;   // otherwise the mouse wheel zooms instead of scrolling the page
  controls.enablePan = false;
  renderer.domElement.style.touchAction = "pan-y";   // OrbitControls sets "none", which blocks page scrolling on phones
  controls.addEventListener("change", () => fig.invalidate());

  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  scene.add(mesh);

  return {
    draw() {
      mesh.material.color.set(fig.colors.primary);
      renderer.setClearColor(fig.colors.bg1);
      renderer.render(scene, camera);
    },
    resize(w, h) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    },
  };
}
```

### Things to keep in mind

- **Render on demand.** Don't call `renderer.setAnimationLoop`. Call `fig.invalidate()` when the camera moves or a slider changes, and let the runtime call `draw`.
- **Progressive rendering.** For effects that average many renders (like the pinhole blur), do a batch per `draw` and call `fig.invalidate()` at the end until it's done. See `PinholeSim` and `if (!sim.done) fig.invalidate()` in `optics-impl.js`. Reset the accumulation whenever a slider changes.
- **Several figures can share one implementation file.** `scene`, `bare-sensor` and `pinhole` all come from `optics-impl.js`, and it's downloaded once.
- **Other add-ons.** Only `OrbitControls` is copied into `static/vendor/three/0.187.0/addons/`. For another add-on, copy it from the same three.js version's `examples/jsm/` folder into the matching path under `addons/`, then import it as `three/addons/<path>`.
- **Colours.** three.js expects linear colours by default and converts for display. If you write your own `ShaderMaterial`, do the conversion yourself (see `displayMaterial` in `optics-impl.js`).

## Light and dark mode

Never hardcode background, text or line colours. Take them from `fig.colors` inside `draw`:

| Colour | Use for |
| --- | --- |
| `bg1` | The stage background (the CSS already paints it). |
| `bg0`, `bg2` | Contrasting fills, outlines around markers. |
| `text0` / `text1` / `text2` | Strong lines and labels / normal labels / grid lines, axis ticks. |
| `border` | Grid lines, separators. |
| `primary` | The one thing the reader should look at: the main curve, the selected marker. |
| `dark` | `true` in dark mode, for choices that aren't a single colour. |

Scene colours (a red sphere, a blue sky) can be fixed, since they represent real objects.
If you cache colours in objects (three.js materials, precomputed images), update them in `theme(colors)`.

## Performance rules

- Nothing runs until a figure is near the screen, and nothing runs while it's off screen. Keep it that way: don't start timers or loops in the top level of your script.
- Do expensive setup (building meshes, precomputing images) in `setup`, not in `draw`.
- Use `fig.animate(true)` only while something actually moves. A figure that just responds to sliders should never animate.
- Keep the post's total JavaScript reasonable. Split rarely-seen heavy figures into lazily imported files like the 3D example.

## Accessibility

- Always give `alt` text describing what the figure shows. The stage has `role="img"` with it as its label.
- The controls are real `<input>` and `<button>` elements, so keyboard and screen readers work. Keep important values in a `readout()`, since screen readers can't read a canvas.
- Respect `fig.reducedMotion`: `playButton` already won't autoplay.
- The text around the figure should make sense to someone who can't use the figure. The figure illustrates the explanation; it shouldn't be the only place an idea appears.

## Testing a post

```sh
zola serve --drafts
```

Then, for each figure:

- [ ] Works in **light and dark** mode (toggle the theme while the figure is visible).
- [ ] Works at **phone width** (DevTools device mode, about 360–390px): labels fit, controls wrap, dragging a 3D scene vertically still scrolls the page.
- [ ] The **browser console** shows no errors. A figure that shows "This figure couldn't start in your browser." has its error logged there.
- [ ] Scrolling past animated figures stops them (the Performance panel shows idle frames).
- [ ] With **JavaScript disabled**, the fallback text or image appears.

Before publishing, also run `zola build` and check that `public/posts/<post>/` contains your `.js` files and `public/vendor/three/` exists.

## Rust/WebAssembly (when you need it)

Not used yet. Reach for it only when a figure runs a real algorithm on a lot of data and plain JavaScript is measurably too slow (RANSAC on thousands of matches, bundle adjustment, filtering a real photo). Drawing should stay in JavaScript.

Planned layout:

1. Put the crate in `wasm/<name>/`, with `crate-type = ["cdylib"]` and a dependency on `wasm-bindgen`.
2. One-time setup: `rustup target add wasm32-unknown-unknown` and `cargo install wasm-pack`.
3. Build into the post's folder:

   ```sh
   cd wasm/<name>
   wasm-pack build --target web --release --out-dir ../../content/posts/<post>/pkg
   ```

4. **Commit the generated `pkg/` folder**, so the GitHub deploy doesn't need Rust.
5. Use it from a figure:

   ```js
   registerFigure("ransac", async (fig) => {
     const wasm = await import("./pkg/<name>.js");
     await wasm.default();          // loads and initialises the .wasm file
     ...
     return { draw() { const result = wasm.fit(points); ... } };
   });
   ```

Pass big chunks of data (a whole `Float32Array`) in one call rather than calling into WebAssembly once per point: each call across the boundary has a cost.

## Upgrading three.js

1. Download the new version's npm package (`https://registry.npmjs.org/three/-/three-<version>.tgz`).
2. Copy `build/three.module.js`, `build/three.core.js`, `LICENSE` and the add-ons you use (from `examples/jsm/`) into `static/vendor/three/<version>/`, keeping the add-ons under `addons/` with the same subpaths.
3. Change the version in the two paths in `templates/apollo/body_end.html`.
4. Test every post with 3D figures, then delete the old version's folder.

The version is part of the path on purpose, so browsers never mix a cached old file with a new one.

## Pitfalls already hit

- **Figures were narrow.** The theme makes every `<figure>` `inline-block` with padding. Section 14 of `custom.css` overrides it for `figure.interactive`. If you add other figure styles, keep that override.
- **`three/addons/` import failed.** Zola's `get_url` removes trailing slashes, but import map prefixes need one. `body_end.html` adds the `/` after `get_url`; keep that if you edit it.
- **Can't scroll on a phone over a 3D figure.** `OrbitControls` sets `touch-action: none`. Set it back to `pan-y` after creating the controls (only horizontal drags rotate).
- **Mouse wheel zoomed instead of scrolling.** Disable `enableZoom` on `OrbitControls`.
- **A plane was invisible from behind.** Use `side: THREE.DoubleSide` on materials for flat objects the camera can orbit around.
- **The post doesn't show in the posts list.** It's a draft; use `zola serve --drafts`.
- **Script 404.** The post is a single `.md` file instead of a folder, or the script name in `scripts` doesn't match the file.

## Checklist for a new post

1. Post is a folder: `content/posts/<post>/index.md`.
2. `[extra] scripts = [...]` lists the entry scripts (not the lazily imported ones).
3. Each `{{ interactive(id=...) }}` has a matching `registerFigure("<id>", ...)`, plus `alt` text and a caption.
4. Colours come from `fig.colors`; random numbers from `seededRandom`.
5. 3D code is lazily imported; `OrbitControls` has zoom and pan off and `touch-action: pan-y`.
6. Tested in light and dark mode, at phone width, with no console errors.
7. Remove `draft = true` when ready to publish.
