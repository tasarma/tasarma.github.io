// Figure: blur from the hole's size versus blur from diffraction.
//
// Geometric blur: a point far away spreads over a disc about as wide as the hole, a.
// Diffraction blur: the Airy disc, 2.44 · λ · d / a wide (to its first dark ring).
// Adding the two in quadrature is a common rough estimate of the total blur; its
// minimum is at a = √(2.44 · λ · d).
import { registerFigure, clamp } from "figures";

const LAMBDA = 550e-6; // green light, in mm

registerFigure("diffraction", (fig) => {
  const { g } = fig.canvas2d();
  const A_MIN = 0.05;
  const A_MAX = 3;
  const B_MIN = 0.01;
  const B_MAX = 5;

  const depth = fig.slider({
    label: "Hole to sensor",
    min: 10,
    max: 300,
    step: 1,
    value: 50,
    format: (d) => `${d} mm`,
  });
  const holeLog = fig.slider({
    label: "Hole diameter",
    min: Math.log10(A_MIN),
    max: Math.log10(A_MAX),
    step: 0.001,
    value: Math.log10(0.6),
    format: (v) => `${Math.pow(10, v).toFixed(2)} mm`,
  });
  const readout = fig.readout();

  const geometric = (a) => a;
  const diffraction = (a, d) => (2.44 * LAMBDA * d) / a;
  const total = (a, d) => Math.hypot(geometric(a), diffraction(a, d));

  return {
    draw() {
      const { width: W, height: H, colors: c } = fig;
      const font = getComputedStyle(fig.root).fontFamily;
      const d = depth.value;
      const a = Math.pow(10, holeLog.value);
      g.clearRect(0, 0, W, H);

      const L = 58;
      const R = 18;
      const T = 18;
      const B = 44;
      const sx = (x) => L + ((Math.log10(x) - Math.log10(A_MIN)) / (Math.log10(A_MAX) - Math.log10(A_MIN))) * (W - L - R);
      const sy = (y) =>
        T + (1 - (Math.log10(clamp(y, B_MIN, B_MAX)) - Math.log10(B_MIN)) / (Math.log10(B_MAX) - Math.log10(B_MIN))) * (H - T - B);

      // Grid and axis labels.
      g.font = `11px ${font}`;
      g.strokeStyle = c.border;
      g.fillStyle = c.text2;
      g.lineWidth = 1;
      for (const x of [0.05, 0.1, 0.2, 0.5, 1, 2]) {
        g.beginPath();
        g.moveTo(sx(x), T);
        g.lineTo(sx(x), H - B);
        g.stroke();
        g.textAlign = "center";
        g.fillText(String(x), sx(x), H - B + 15);
      }
      for (const y of [0.01, 0.1, 1]) {
        g.beginPath();
        g.moveTo(L, sy(y));
        g.lineTo(W - R, sy(y));
        g.stroke();
        g.textAlign = "right";
        g.fillText(String(y), L - 6, sy(y) + 4);
      }
      g.textAlign = "center";
      g.fillText("hole diameter (mm)", L + (W - L - R) / 2, H - 8);
      g.save();
      g.translate(14, T + (H - T - B) / 2);
      g.rotate(-Math.PI / 2);
      g.fillText("blur spot size (mm)", 0, 0);
      g.restore();

      const curve = (f, style, dash, width) => {
        g.beginPath();
        for (let i = 0; i <= 200; i++) {
          const x = A_MIN * Math.pow(A_MAX / A_MIN, i / 200);
          i ? g.lineTo(sx(x), sy(f(x))) : g.moveTo(sx(x), sy(f(x)));
        }
        g.setLineDash(dash);
        g.strokeStyle = style;
        g.lineWidth = width;
        g.stroke();
        g.setLineDash([]);
      };
      curve(geometric, c.text2, [6, 4], 1.5);
      curve((x) => diffraction(x, d), c.text2, [2, 3], 1.5);
      curve((x) => total(x, d), c.primary, [], 2.5);

      g.font = `12px ${font}`;
      g.fillStyle = c.text1;
      g.textAlign = "left";
      g.save();
      g.translate(sx(0.07), sy(geometric(0.07)) + 16);
      g.rotate(Math.atan2(sy(geometric(0.2)) - sy(geometric(0.07)), sx(0.2) - sx(0.07)));
      g.fillText("size of the hole", 0, 0);
      g.restore();
      g.save();
      g.translate(sx(A_MIN * 1.6), sy(diffraction(A_MIN * 1.6, d)) + 16);
      g.rotate(Math.atan2(sy(diffraction(A_MIN * 3, d)) - sy(diffraction(A_MIN, d)), sx(A_MIN * 3) - sx(A_MIN)));
      g.fillText("diffraction", 0, 0);
      g.restore();

      // Sharpest hole for this depth, and the current hole.
      const best = Math.sqrt(2.44 * LAMBDA * d);
      g.fillStyle = c.text1;
      g.beginPath();
      g.arc(sx(best), sy(total(best, d)), 3.5, 0, Math.PI * 2);
      g.fill();
      g.textAlign = "center";
      g.fillText("sharpest", sx(best), sy(total(best, d)) - 10);

      g.fillStyle = c.primary;
      g.beginPath();
      g.arc(sx(a), sy(total(a, d)), 6, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = c.bg0;
      g.lineWidth = 2;
      g.stroke();

      readout.textContent =
        `blur ≈ ${total(a, d).toFixed(2)} mm (hole ${geometric(a).toFixed(2)}, diffraction ${diffraction(a, d).toFixed(2)}) · ` +
        `f/${Math.round(d / a)} · sharpest hole at this depth ≈ ${best.toFixed(2)} mm`;
    },
  };
});
