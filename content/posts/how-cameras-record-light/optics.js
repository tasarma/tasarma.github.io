// Registers the 3D figures. three.js (~420 KB gzipped) is only downloaded when
// one of these figures first scrolls near the screen.
import { registerFigure } from "figures";

const impl = () => import("./optics-impl.js");

registerFigure("scene", (fig) => impl().then((m) => m.sceneFigure(fig)));
registerFigure("bare-sensor", (fig) => impl().then((m) => m.bareSensorFigure(fig)));
registerFigure("pinhole", (fig) => impl().then((m) => m.pinholeFigure(fig)));
