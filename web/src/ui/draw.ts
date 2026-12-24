import type { Recording } from "../sim/record";
import { foldAt, isBusy, read } from "./frame";
import { prepare, theme } from "./theme";

/** Width of the buffer blocks on the edges of the die. */
const BUFFER = 26;
const GAP = 8;
const MARGIN = BUFFER + GAP;
export const MIN_CELL = 28;
const MAX_CELL = 96;
const MAX_ARRAY_HEIGHT = 480;
/** Stacked arrays stay short enough for a phone to show both, so you see which finishes first. */
const MAX_STACKED_HEIGHT = 240;
/** Smaller cells show marks without numbers; the inspector still gives the values. */
const MIN_NUMBER_CELL = 56;

type Axis = "x" | "y";
type Paint = (x: number, y: number, value: number) => void;

/** One array drawn as a die: squares stay in their PE, arrow tags travel between PEs. */
export class ArrayView {
  private context: CanvasRenderingContext2D | null = null;
  private cell = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {}

  get showsNumbers(): boolean {
    return this.cell >= MIN_NUMBER_CELL;
  }

  static widthFor(cols: number, cell: number): number {
    return MARGIN + cols * cell + 2;
  }

  layout(run: Recording, available: number, stacked: boolean): void {
    const { rows, cols } = run.config;
    const height = stacked ? MAX_STACKED_HEIGHT : MAX_ARRAY_HEIGHT;
    const fit = Math.min((available - MARGIN - 2) / cols, height / rows);
    this.cell = Math.floor(Math.min(MAX_CELL, Math.max(MIN_CELL, fit)));
    const width = ArrayView.widthFor(cols, this.cell);
    this.context = prepare(this.canvas, width, 2 * MARGIN + rows * this.cell);
  }

  /** Scroll a column into view, where the array is wider than the screen. */
  reveal(col: number): void {
    const box = this.canvas.parentElement;
    if (box) box.scrollLeft = MARGIN + (col + 0.5) * this.cell - box.clientWidth / 2;
  }

  /** Row and column under a pointer, or null outside the array. */
  hit(event: MouseEvent, run: Recording): { row: number; col: number } | null {
    const box = this.canvas.getBoundingClientRect();
    const col = Math.floor((event.clientX - box.left - MARGIN) / this.cell);
    const row = Math.floor((event.clientY - box.top - MARGIN) / this.cell);
    const inside = row >= 0 && col >= 0 && row < run.config.rows && col < run.config.cols;
    return inside ? { row, col } : null;
  }

  /**
   * Draw the array at `position`; its fraction is how far values are towards the next cycle.
   *
   * One past the last cycle is the finished array: empty, except for weights still in their PEs.
   */
  draw(run: Recording, position: number, selected: { row: number; col: number }): void {
    const context = this.context;
    if (!context) return;
    const { cell } = this;
    const { rows, cols, dataflow } = run.config;
    const last = run.busy.length - 1;
    const cycle = Math.min(Math.floor(position), last + 1);
    const moved = cycle > last ? 0 : position - cycle;

    context.clearRect(0, 0, MARGIN + cols * cell + 2, 2 * MARGIN + rows * cell);
    this.drawBuffers(context, run);
    for (let pe = 0; pe < rows * cols; pe++) {
      const x = MARGIN + (pe % cols) * cell;
      const y = MARGIN + Math.floor(pe / cols) * cell;
      const busy = isBusy(run, cycle, pe);
      context.fillStyle = busy ? theme.lit : theme.die;
      context.fillRect(x, y, cell, cell);
      context.strokeStyle = theme.line;
      context.lineWidth = 1;
      context.strokeRect(x + 0.5, y + 0.5, cell, cell);
      if (busy) {
        // A heavy border too, so a working PE does not depend on colour alone.
        context.strokeStyle = theme.ink;
        context.lineWidth = Math.max(1.5, cell / 38);
        context.strokeRect(x + 3, y + 3, cell - 5, cell - 5);
      }
    }

    const isOs = dataflow === "os";
    const next = cycle + 1;
    const fold = foldAt(run, Math.min(next, last));
    const swaps = next === fold.start;
    const shadow = run.config.overlap === "shadow";
    // The load and drain chains move for one cycle per row, beside or between the compute phases.
    const phase = run.phases[Math.min(next, last)];
    const chainMoves = phase !== "compute" || (shadow && next - fold.computeStart < rows);
    const held = isOs ? "acc" : "weight";

    const down = isOs ? theme.b : theme.c;
    const tag = (axis: Axis, color: string): Paint => (x, y, value) =>
      this.tag(context, x, y, axis, color, value);
    this.flow(run, "a", "a", cycle, moved, "x", [0.16, 0.5], tag("x", theme.a));
    const passing = isOs ? "b" : "psum";
    this.flow(run, passing, passing, cycle, moved, "y", [0.5, 0.15], tag("y", down));

    const square: Paint = (x, y, value) => this.square(context, x, y, isOs ? theme.c : theme.b, value);
    if (!shadow && chainMoves && moved > 0) {
      this.flow(run, held, swaps ? null : held, cycle, moved, "y", [0.5, 0.5], square);
    } else {
      this.flow(run, held, held, isOs ? cycle : Math.min(cycle, last), 0, "y", [0.5, 0.5], square);
    }

    if (shadow) {
      const chip: Paint = (x, y, value) =>
        this.chip(context, x, y, isOs ? theme.c : theme.b, value);
      // At a swap, finished sums drop into the OS shadow bank; WS shadow weights move into place.
      const startsDrain = isOs && (swaps || (phase === "drain" && run.phases[cycle] === "compute"));
      const source = startsDrain ? "acc" : !isOs && swaps ? null : "shadow";
      this.flow(run, "shadow", source, cycle, chainMoves ? moved : 0, "y", [0.85, 0.22], chip);
    }

    context.strokeStyle = theme.ink;
    context.lineWidth = 2;
    context.setLineDash([5, 3]);
    const { row, col } = selected;
    context.strokeRect(MARGIN + col * cell + 1, MARGIN + row * cell + 1, cell - 1, cell - 1);
    context.setLineDash([]);
  }

  /**
   * Paint one register bank, part of the way to its next cycle.
   *
   * Values of `source` slide one PE along `axis`, and the edge sends in what the first PE will hold
   * next. A null source means the old values are gone, so only the edge moves.
   */
  private flow(
    run: Recording,
    bus: string,
    source: string | null,
    cycle: number,
    moved: number,
    axis: Axis,
    [dx, dy]: readonly [number, number],
    paint: Paint,
  ): void {
    const context = this.context;
    if (!context) return;
    const { rows, cols } = run.config;
    const paintAt = (row: number, col: number, shift: number, alpha: number, value: number) => {
      const x = MARGIN + (col + dx + (axis === "x" ? shift : 0)) * this.cell;
      const y = MARGIN + (row + dy + (axis === "y" ? shift : 0)) * this.cell;
      context.globalAlpha = alpha;
      paint(x, y, value);
    };
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const pe = row * cols + col;
        const value = read(run, moved > 0 ? (source ?? bus) : bus, cycle, pe);
        if (value !== null && (moved === 0 || source)) {
          const leaves = axis === "x" ? col === cols - 1 : row === rows - 1;
          paintAt(row, col, moved, leaves ? 1 - moved : 1, value);
        }
        if (moved > 0 && (axis === "x" ? col : row) === 0) {
          const entering = read(run, bus, cycle + 1, pe);
          if (entering === null) continue;
          paintAt(row, col, moved - 1, moved, bus === "psum" ? beforeMac(run, cycle + 1, pe) : entering);
        }
      }
    }
    context.globalAlpha = 1;
  }

  private drawBuffers(context: CanvasRenderingContext2D, run: Recording): void {
    const { rows, cols, dataflow } = run.config;
    const [width, height] = [cols * this.cell + 1, rows * this.cell + 1];
    const block = (x: number, y: number, w: number, h: number, color: string, label: string) => {
      context.fillStyle = color;
      context.fillRect(x, y, w, h);
      context.save();
      context.translate(x + w / 2, y + h / 2);
      if (h > w) context.rotate(-Math.PI / 2);
      this.text(context, label, 0, 0, 13, Math.max(w, h) - 8);
      context.restore();
    };
    block(0, MARGIN, BUFFER, height, theme.a, "Inputs A");
    if (dataflow === "os") {
      block(MARGIN, 0, width, BUFFER, theme.b, "Weights B");
    } else {
      block(MARGIN, 0, width / 2 - 2, BUFFER, theme.b, "Weights B");
      block(MARGIN + width / 2 + 2, 0, width / 2 - 2, BUFFER, theme.c, "Partial sums");
    }
    block(MARGIN, MARGIN + height + GAP, width, BUFFER, theme.c, "Outputs C");
  }

  /** A moving value: a tag that points the way it travels. */
  private tag(
    context: CanvasRenderingContext2D,
    x: number,
    y: number,
    axis: Axis,
    color: string,
    value: number,
  ): void {
    const { cell } = this;
    const [w, h] = axis === "x" ? [cell * 0.3, cell * 0.24] : [cell * 0.4, cell * 0.24];
    const point = cell * 0.07;
    context.fillStyle = color;
    context.beginPath();
    if (axis === "x") {
      context.moveTo(x - w / 2, y - h / 2);
      context.lineTo(x + w / 2 - point, y - h / 2);
      context.lineTo(x + w / 2, y);
      context.lineTo(x + w / 2 - point, y + h / 2);
      context.lineTo(x - w / 2, y + h / 2);
    } else {
      context.moveTo(x - w / 2, y - h / 2);
      context.lineTo(x + w / 2, y - h / 2);
      context.lineTo(x + w / 2, y + h / 2 - point);
      context.lineTo(x, y + h / 2);
      context.lineTo(x - w / 2, y + h / 2 - point);
    }
    context.fill();
    const nudge = axis === "x" ? -point / 3 : 0;
    this.number(context, value, x + nudge, y - (axis === "y" ? point / 3 : 0), cell * 0.17, w - 4);
  }

  /** A value that stays put. */
  private square(
    context: CanvasRenderingContext2D,
    x: number,
    y: number,
    color: string,
    value: number,
  ): void {
    const size = this.cell * 0.36;
    context.fillStyle = color;
    context.fillRect(x - size / 2, y - size / 2, size, size);
    this.number(context, value, x, y, this.cell * 0.21, size - 3);
  }

  /**
   * A shadow register: outlined, because it takes no part in this fold's MACs, and in the corner
   * that no moving value crosses.
   */
  private chip(
    context: CanvasRenderingContext2D,
    x: number,
    y: number,
    color: string,
    value: number,
  ): void {
    const [w, h] = [this.cell * 0.27, this.cell * 0.22];
    context.fillStyle = theme.die;
    context.fillRect(x - w / 2, y - h / 2, w, h);
    context.strokeStyle = color;
    context.lineWidth = 1.5;
    context.strokeRect(x - w / 2, y - h / 2, w, h);
    this.number(context, value, x, y, this.cell * 0.16, w - 4, color);
  }

  private number(
    context: CanvasRenderingContext2D,
    value: number,
    x: number,
    y: number,
    size: number,
    room: number,
    color = "#ffffff",
  ): void {
    if (this.showsNumbers) this.text(context, String(value), x, y, Math.max(11, size), room, color);
  }

  private text(
    context: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    size: number,
    room: number,
    color = "#ffffff",
  ): void {
    context.fillStyle = color;
    context.font = `600 ${size}px ${theme.font}`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(text, x, y + size * 0.06, room);
  }
}

/** The partial sum as it arrives at a PE, before that PE adds its product. */
function beforeMac(run: Recording, cycle: number, pe: number): number {
  const value = (bus: string) => read(run, bus, cycle, pe) ?? 0;
  return value("psum") - (isBusy(run, cycle, pe) ? value("a") * value("weight") : 0);
}
