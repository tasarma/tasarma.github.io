// 2D figures for "How Cameras Record Light": photons, exposure, bayer.
import { registerFigure, seededRandom, clamp, lerp, linearToSrgb } from "figures";

const PHOTON_COLOR = "#e0a526";
const gray = (x) => {
  const c = Math.round(linearToSrgb(x) * 255);
  return `rgb(${c},${c},${c})`;
};
const rgb = (r, g, b) =>
  `rgb(${Math.round(linearToSrgb(r) * 255)},${Math.round(linearToSrgb(g) * 255)},${Math.round(linearToSrgb(b) * 255)})`;

// ---------------------------------------------------------------------------
// Figure 1: photons landing on a row of photosites, filling them with charge.

registerFigure("photons", (fig) => {
  const { g } = fig.canvas2d();
  const SITES = 8;
  const FULL_WELL = 70; // photons a photosite can hold before it saturates
  const FALL = 0.08; // fraction of the exposure a photon spends on screen
  const light = [0.12, 0.22, 0.38, 0.6, 0.95, 1.6, 0.85, 0.3]; // light reaching each site
  const total = light.reduce((a, b) => a + b, 0);
  const rand = seededRandom(11);

  const photons = [];
  for (let i = 0; i < 520; i++) {
    let pick = rand() * total;
    let site = 0;
    while (pick > light[site]) pick -= light[site++];
    photons.push({ site, t: rand(), x: 0.2 + 0.6 * rand() });
  }
  photons.sort((a, b) => a.t - b.t);

  const time = fig.slider({
    label: "Exposure time",
    min: 0,
    max: 1,
    step: 0.001,
    value: 0.3,
    format: (v) => `${Math.round(v * 40)} ms`,
  });
  fig.playButton({
    playing: true,
    onToggle: (on) => {
      if (on && time.value >= 1) time.set(0);
    },
  });

  return {
    draw(_now, dt) {
      if (fig.animating) {
        let t = time.value + dt * 0.12;
        if (t > 1) t = 0;
        time.set(t);
      }
      const t = time.value;
      const { width: W, height: H, colors: c } = fig;
      g.clearRect(0, 0, W, H);

      const m = 18;
      const siteW = (W - 2 * m) / SITES;
      const wellTop = H * 0.4;
      const wellBottom = H * 0.68;
      const pixelSize = Math.min(siteW * 0.62, H * 0.14);
      const pixelTop = wellBottom + 40;

      const counts = new Array(SITES).fill(0);
      for (const p of photons) if (p.t <= t) counts[p.site]++;

      // Falling photons.
      g.fillStyle = PHOTON_COLOR;
      for (const p of photons) {
        const age = t - p.t;
        if (age < 0 || age > FALL) continue;
        const y = lerp(H * 0.08, wellTop, age / FALL);
        g.beginPath();
        g.arc(m + (p.site + p.x) * siteW, y, 3, 0, Math.PI * 2);
        g.fill();
      }

      g.font = `12px ${getComputedStyle(fig.root).fontFamily}`;
      g.textBaseline = "bottom";
      g.fillStyle = c.text2;
      g.fillText("photons", m, H * 0.07);
      g.fillText("photosites (collected charge)", m, wellTop - 6);
      g.fillText("pixel values", m, pixelTop - 5);

      for (let i = 0; i < SITES; i++) {
        const x = m + i * siteW + siteW * 0.12;
        const w = siteW * 0.76;
        const fill = Math.min(counts[i], FULL_WELL) / FULL_WELL;
        const full = counts[i] >= FULL_WELL;

        g.fillStyle = c.bg0;
        g.fillRect(x, wellTop, w, wellBottom - wellTop);
        g.fillStyle = c.primary;
        g.globalAlpha = 0.75;
        g.fillRect(x, wellBottom - fill * (wellBottom - wellTop), w, fill * (wellBottom - wellTop));
        g.globalAlpha = 1;
        g.lineWidth = full ? 2 : 1;
        g.strokeStyle = full ? "#d0453a" : c.border;
        g.strokeRect(x + 0.5, wellTop + 0.5, w - 1, wellBottom - wellTop - 1);

        g.fillStyle = c.text1;
        g.textAlign = "center";
        g.fillText(full ? "full" : String(counts[i]), x + w / 2, wellBottom + 17);
        g.textAlign = "left";

        const px = m + (i + 0.5) * siteW - pixelSize / 2;
        g.fillStyle = gray(fill);
        g.fillRect(px, pixelTop, pixelSize, pixelSize);
        g.strokeStyle = c.border;
        g.lineWidth = 1;
        g.strokeRect(px + 0.5, pixelTop + 0.5, pixelSize - 1, pixelSize - 1);
      }
    },
  };
});

// ---------------------------------------------------------------------------
// Figure 2: the same scene captured with different exposure times.

// Linear-light radiance of a small procedural landscape; u, v in [0, 1], v down.
function landscape(u, v) {
  const horizon = 0.56 + 0.05 * Math.sin(6 * u) + 0.03 * Math.sin(13 * u + 1);
  const sunD2 = (u - 0.8) ** 2 + ((v - 0.18) * 0.66) ** 2;
  // House: lit wall, shaded wall, roof, glowing window, dark doorway.
  if (u > 0.16 && u < 0.4 && v > 0.47 && v < 0.82) {
    if (u > 0.21 && u < 0.27 && v > 0.67) return [0.012, 0.01, 0.008]; // doorway
    if (u > 0.31 && u < 0.37 && v > 0.55 && v < 0.63) return [2.6, 1.9, 0.9]; // lit window
    return u < 0.29 ? [0.62, 0.55, 0.48] : [0.16, 0.14, 0.13];
  }
  const roofY = 0.47 - 0.14 * (1 - Math.abs((u - 0.28) / 0.15));
  if (u > 0.13 && u < 0.43 && v > roofY && v <= 0.47) return [0.32, 0.12, 0.08];
  // Tree in shade.
  const treeD2 = ((u - 0.6) / 0.07) ** 2 + ((v - 0.5) / 0.12) ** 2;
  if (treeD2 < 1) return [0.03, 0.05, 0.02];
  if (u > 0.592 && u < 0.608 && v > 0.55 && v < 0.74) return [0.02, 0.015, 0.01];
  if (v > horizon) {
    const shade = 1 - 0.5 * (v - horizon);
    return [0.22 * shade, 0.34 * shade, 0.1 * shade];
  }
  // Sky with a sun and glow.
  if (sunD2 < 0.0011) return [60, 55, 40];
  const glow = 4 * Math.exp(-sunD2 / 0.006);
  const s = v / horizon;
  return [lerp(1.6, 3.4, s) + glow, lerp(2.4, 3.8, s) + glow, lerp(4.2, 4.4, s) + glow * 0.7];
}

registerFigure("exposure", (fig) => {
  const { g } = fig.canvas2d();
  const IW = 240;
  const IH = 150;
  const radiance = new Float32Array(IW * IH * 3);
  for (let y = 0; y < IH; y++) {
    for (let x = 0; x < IW; x++) {
      const [r, gg, b] = landscape((x + 0.5) / IW, (y + 0.5) / IH);
      radiance.set([r, gg, b], (y * IW + x) * 3);
    }
  }
  const off = document.createElement("canvas");
  off.width = IW;
  off.height = IH;
  const og = off.getContext("2d");
  const img = og.createImageData(IW, IH);

  const shutterLabel = (stops) => {
    const s = (1 / 250) * Math.pow(2, stops);
    return s >= 0.3 ? `${s.toFixed(1)} s` : `1/${Math.round(1 / s)} s`;
  };
  const stops = fig.slider({ label: "Exposure time", min: -4, max: 6, step: 0.25, value: 0, format: shutterLabel });
  const clipped = fig.toggle({ label: "Mark clipped pixels", value: false });
  const readout = fig.readout();

  return {
    draw() {
      const { width: W, height: H, colors: c } = fig;
      const exposure = 0.18 * Math.pow(2, stops.value);
      const hist = new Array(48).fill(0);
      let over = 0;
      let under = 0;
      for (let i = 0; i < IW * IH; i++) {
        let r = radiance[i * 3] * exposure;
        let gg = radiance[i * 3 + 1] * exposure;
        let b = radiance[i * 3 + 2] * exposure;
        const isOver = r >= 1 || gg >= 1 || b >= 1;
        const isUnder = Math.max(r, gg, b) < 0.004;
        over += isOver;
        under += isUnder;
        const lum = clamp(0.2126 * r + 0.7152 * gg + 0.0722 * b);
        hist[Math.min(47, Math.floor(linearToSrgb(lum) * 48))]++;
        if (clipped.value && (isOver || isUnder)) {
          const stripe = (i % IW) + Math.floor(i / IW);
          const on = stripe % 6 < 3;
          [r, gg, b] = isOver ? (on ? [1, 0.05, 0.05] : [r, gg, b]) : on ? [0.05, 0.2, 1] : [r, gg, b];
        }
        img.data[i * 4] = linearToSrgb(r) * 255;
        img.data[i * 4 + 1] = linearToSrgb(gg) * 255;
        img.data[i * 4 + 2] = linearToSrgb(b) * 255;
        img.data[i * 4 + 3] = 255;
      }
      og.putImageData(img, 0, 0);

      g.clearRect(0, 0, W, H);
      const scale = Math.min((W - 24) / IW, (H - 24) / IH);
      const dw = IW * scale;
      const dh = IH * scale;
      const x0 = (W - dw) / 2;
      const y0 = (H - dh) / 2;
      g.imageSmoothingEnabled = true;
      g.drawImage(off, x0, y0, dw, dh);

      // Brightness histogram in the corner.
      const hw = Math.min(140, dw * 0.32);
      const hh = hw * 0.45;
      const hx = x0 + dw - hw - 8;
      const hy = y0 + dh - hh - 8;
      g.fillStyle = c.dark ? "rgba(0,0,0,0.55)" : "rgba(255,255,255,0.7)";
      g.fillRect(hx, hy, hw, hh);
      const peak = Math.max(...hist.slice(1, 47), 1);
      g.fillStyle = c.primary;
      hist.forEach((n, i) => {
        const bh = Math.min(1, n / peak) * (hh - 6);
        g.fillRect(hx + (i * hw) / 48, hy + hh - 3 - bh, hw / 48 - 0.5, bh);
      });

      const pct = (n) => `${((100 * n) / (IW * IH)).toFixed(0)}%`;
      readout.textContent = `overexposed (clipped white): ${pct(over)} · underexposed (black): ${pct(under)}`;
    },
  };
});

// ---------------------------------------------------------------------------
// Figure 3: Bayer colour filters and demosaicing.

function patternScene(u, v) {
  const d1 = (u - 0.3) ** 2 + (v - 0.45) ** 2;
  if (d1 < 0.045) return [0.8, 0.08, 0.05];
  if (v > 0.25 && v < 0.85 && u > 0.55 && u < 0.85 && v > 0.85 - (u - 0.55) * 2.2) return [0.08, 0.5, 0.12];
  if (u > 0.06 && u < 0.94 && v > 0.82) return Math.floor(u * 16) % 2 ? [0.85, 0.85, 0.8] : [0.03, 0.03, 0.03];
  if (u > 0.62 && u < 0.9 && v < 0.2) return [0.85, 0.7, 0.05];
  return [0.08, 0.14, lerp(0.55, 0.3, v)];
}

const filterAt = (x, y) => (y % 2 === 0 ? (x % 2 === 0 ? 0 : 1) : x % 2 === 0 ? 1 : 2); // RGGB

registerFigure("bayer", (fig) => {
  const { g } = fig.canvas2d();
  const COLS = 24;
  const ROWS = 16;
  const SS = 4;
  const scene = [];
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const acc = [0, 0, 0];
      for (let j = 0; j < SS; j++) {
        for (let i = 0; i < SS; i++) {
          const s = patternScene((x + (i + 0.5) / SS) / COLS, (y + (j + 0.5) / SS) / ROWS);
          acc[0] += s[0];
          acc[1] += s[1];
          acc[2] += s[2];
        }
      }
      scene.push(acc.map((a) => a / (SS * SS)));
    }
  }
  const raw = scene.map((col, i) => col[filterAt(i % COLS, Math.floor(i / COLS))]);
  const demosaiced = scene.map((_, i) => {
    const x = i % COLS;
    const y = Math.floor(i / COLS);
    const out = [0, 0, 0];
    for (let ch = 0; ch < 3; ch++) {
      if (filterAt(x, y) === ch) {
        out[ch] = raw[i];
        continue;
      }
      let sum = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS || filterAt(nx, ny) !== ch) continue;
          sum += raw[ny * COLS + nx];
          n++;
        }
      }
      out[ch] = sum / n;
    }
    return out;
  });

  const mode = fig.segmented({
    options: [
      { label: "Light reaching the sensor", value: "scene" },
      { label: "Through the filters", value: "filters" },
      { label: "What is measured", value: "raw" },
      { label: "Demosaiced", value: "demosaic" },
    ],
    value: "filters",
  });

  return {
    draw() {
      const { width: W, height: H, colors: c } = fig;
      g.clearRect(0, 0, W, H);
      const cell = Math.floor(Math.min((W - 24) / COLS, (H - 24) / ROWS));
      const gap = cell > 14 ? 1 : 0;
      const x0 = Math.round((W - cell * COLS) / 2);
      const y0 = Math.round((H - cell * ROWS) / 2);
      g.font = `600 ${Math.round(cell * 0.38)}px ${getComputedStyle(fig.root).fontFamily}`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      for (let y = 0; y < ROWS; y++) {
        for (let x = 0; x < COLS; x++) {
          const i = y * COLS + x;
          const f = filterAt(x, y);
          let fill;
          if (mode.value === "scene") fill = rgb(...scene[i]);
          else if (mode.value === "filters") {
            const ch = [0, 0, 0];
            ch[f] = raw[i];
            fill = rgb(...ch);
          } else if (mode.value === "raw") fill = gray(raw[i]);
          else fill = rgb(...demosaiced[i]);
          g.fillStyle = fill;
          g.fillRect(x0 + x * cell, y0 + y * cell, cell - gap, cell - gap);
          if ((mode.value === "filters" || mode.value === "raw") && cell >= 20) {
            g.fillStyle = raw[i] > 0.35 ? "rgba(0,0,0,0.55)" : "rgba(255,255,255,0.6)";
            g.fillText("RGB"[f], x0 + x * cell + (cell - gap) / 2, y0 + y * cell + (cell - gap) / 2 + 1);
          }
        }
      }
      g.textAlign = "left";
      g.textBaseline = "alphabetic";
      g.strokeStyle = c.border;
      g.strokeRect(x0 - 0.5, y0 - 0.5, cell * COLS + 1 - gap, cell * ROWS + 1 - gap);
    },
  };
});
