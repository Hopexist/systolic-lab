import { estimate } from "../sim/analytical";
import { explain, NAMES } from "./reason";
import type { Settings } from "./settings";
import { hatch, prepare, theme } from "./theme";

/** The map covers M and K from 1 to this. */
export const MAP_SIZE = 32;
const AXIS = 38;

/** log2 of OS cycles over WS cycles: negative where OS is faster. */
function lead(settings: Settings, m: number, k: number): number {
  const cycles = (dataflow: "os" | "ws") =>
    estimate({ ...settings, dataflow }, m, k, settings.n).cycles;
  return Math.log2(cycles("os") / cycles("ws"));
}

export class CrossoverMap {
  private cell = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {}

  draw(settings: Settings, available: number, m: number, k: number): void {
    this.cell = Math.max(8, Math.min(16, Math.floor((available - AXIS - 2) / MAP_SIZE)));
    const { cell } = this;
    const size = MAP_SIZE * cell;
    const context = prepare(this.canvas, AXIS + size + 2, size + AXIS + 2);
    const leads: number[][] = [];
    for (let row = 1; row <= MAP_SIZE; row++) {
      leads.push(Array.from({ length: MAP_SIZE }, (_, i) => lead(settings, row, i + 1)));
    }
    const most = Math.max(...leads.flat().map(Math.abs)) || 1;

    context.fillStyle = theme.die;
    context.fillRect(AXIS, 0, size, size);
    leads.forEach((row, y) =>
      row.forEach((value, x) => {
        const left = AXIS + x * cell;
        const top = size - (y + 1) * cell;
        if (value === 0) return;
        context.globalAlpha = 0.25 + 0.75 * (Math.abs(value) / most);
        context.fillStyle = value < 0 ? theme.c : theme.b;
        context.fillRect(left, top, cell, cell);
        context.globalAlpha = 1;
        if (value > 0) {
          // Stripes mark the WS side, so the two sides differ without colour.
          context.strokeStyle = theme.die;
          context.lineWidth = 1;
          hatch(context, left, top, cell, cell, cell / 2);
        }
      }),
    );

    context.strokeStyle = theme.ink;
    context.lineWidth = 1.5;
    context.setLineDash([6, 4]);
    context.beginPath();
    context.moveTo(AXIS, size);
    context.lineTo(AXIS + size, 0);
    context.stroke();
    context.setLineDash([]);
    context.lineWidth = 3;
    context.strokeRect(AXIS + (k - 1) * cell - 1, size - m * cell - 1, cell + 2, cell + 2);

    context.fillStyle = theme.ink;
    context.font = `13px ${theme.font}`;
    context.textBaseline = "middle";
    for (const value of [1, 8, 16, 24, 32]) {
      const along = (value - 0.5) * cell;
      context.textAlign = "center";
      context.fillText(String(value), AXIS + along, size + 11);
      context.textAlign = "right";
      context.fillText(String(value), AXIS - 6, size - along);
    }
    context.textAlign = "center";
    context.fillText("K", AXIS + size / 2, size + 29);
    context.save();
    context.translate(7, size / 2);
    context.rotate(-Math.PI / 2);
    context.fillText("M", 0, 0);
    context.restore();
  }

  /** M and K under a pointer, or null outside the map. */
  hit(event: MouseEvent): { m: number; k: number } | null {
    const box = this.canvas.getBoundingClientRect();
    const k = Math.floor((event.clientX - box.left - AXIS) / this.cell) + 1;
    const m = MAP_SIZE - Math.floor((event.clientY - box.top) / this.cell);
    return m >= 1 && k >= 1 && m <= MAP_SIZE && k <= MAP_SIZE ? { m, k } : null;
  }
}

/** The numbers behind one point of the map, in words. */
export function describe(settings: Settings): string {
  const { m, k, n } = settings;
  const [os, ws] = (["os", "ws"] as const).map((dataflow) =>
    estimate({ ...settings, dataflow }, m, k, n),
  );
  return `${NAMES.os}: ${os.cycles} cycles. ${NAMES.ws}: ${ws.cycles} cycles. ${explain(settings, os, ws)}`;
}
