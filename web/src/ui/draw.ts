import type { Recording } from "../sim/record";

const CELL = 64;
/** Below this many pixels a cell cannot hold readable numbers. */
const MIN_TEXT_CELL = 44;

/** Draw the registers as they stand after `cycle`. A run that has ended keeps its last frame. */
export function drawArray(canvas: HTMLCanvasElement, run: Recording, cycle: number): void {
  const { rows, cols, dataflow } = run.config;
  const at = Math.min(cycle, run.busy.length - 1);
  const cell = Math.min(CELL, Math.max(24, Math.floor(560 / cols)));
  const scale = window.devicePixelRatio || 1;
  canvas.width = (cols * cell + 1) * scale;
  canvas.height = (rows * cell + 1) * scale;
  canvas.style.width = `${cols * cell + 1}px`;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.scale(scale, scale);

  const read = (bus: string, pe: number): number | null => {
    const start = (at * run.buses.length + run.buses.indexOf(bus)) * rows * cols;
    return run.valid[start + pe] ? run.data[start + pe] : null;
  };
  const [held, down] = dataflow === "os" ? ["acc", "b"] : ["weight", "psum"];
  const meets = dataflow === "os" ? "b" : "weight";

  for (let pe = 0; pe < rows * cols; pe++) {
    const x = (pe % cols) * cell;
    const y = Math.floor(pe / cols) * cell;
    const busy = run.phases[at] === "compute" && read("a", pe) !== null && read(meets, pe) !== null;
    context.fillStyle = busy ? "#cce3fd" : "#ffffff";
    context.fillRect(x + 0.5, y + 0.5, cell, cell);
    context.strokeStyle = "#767676";
    context.lineWidth = 1;
    context.strokeRect(x + 0.5, y + 0.5, cell, cell);
    if (busy) {
      // A second border, so busy PEs do not depend on colour alone.
      context.strokeStyle = "#0f4a96";
      context.lineWidth = 2;
      context.strokeRect(x + 3, y + 3, cell - 5, cell - 5);
    }
    if (cell < MIN_TEXT_CELL) continue;

    const write = (value: number | null, dy: number, font: string, align: CanvasTextAlign) => {
      if (value === null) return;
      context.fillStyle = "#191919";
      context.font = font;
      context.textAlign = align;
      context.fillText(String(value), align === "center" ? x + cell / 2 : x + 7, y + dy, cell - 12);
    };
    write(read(down, pe), 16, "11px sans-serif", "center");
    write(read(held, pe), cell / 2 + 5, "bold 13px sans-serif", "center");
    write(read("a", pe), cell - 8, "11px sans-serif", "left");
  }
}
