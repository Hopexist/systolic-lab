import type { Recording } from "../sim/record";
import { chainsAfter, isBusy, read } from "./frame";
import { prepare, theme } from "./theme";

/** Width of the buffer blocks on the edges of the die. */
const BUFFER = 26;
const GAP = 8;
const MARGIN = BUFFER + GAP;
/** Two buffers feed the top of the weight-stationary array, each across every column. */
const TOP_BUFFER = 21;
const TOP = 2 * TOP_BUFFER + 2 + GAP;
export const MIN_CELL = 28;
const MAX_CELL = 96;
const MAX_ARRAY_HEIGHT = 480;
/** Stacked arrays stay short enough for a phone to show both, so you see which finishes first. */
const MAX_STACKED_HEIGHT = 208;
/** Smaller cells show marks without numbers; the inspector still gives the values. */
const MIN_NUMBER_CELL = 52;

type Axis = "x" | "y";

/** How one kind of value looks. Its shapes share a path, because 768 separate fills cost frames. */
interface Mark {
  readonly trace: (x: number, y: number) => void;
  readonly color: string;
  readonly outlined: boolean;
  readonly textSize: number;
  readonly textWidth: number;
  /** From the centre of the shape to the centre of its number. */
  readonly textOffset: readonly [number, number];
}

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
    this.context = prepare(this.canvas, width, TOP + rows * this.cell + MARGIN);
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
    const row = Math.floor((event.clientY - box.top - TOP) / this.cell);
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

    context.clearRect(0, 0, MARGIN + cols * cell + 2, TOP + rows * cell + MARGIN);
    this.drawBuffers(context, run);
    context.fillStyle = theme.die;
    context.fillRect(MARGIN, TOP, cols * cell, rows * cell);
    context.beginPath();
    for (let pe = 0; pe < rows * cols; pe++) {
      if (!isBusy(run, cycle, pe)) continue;
      const x = MARGIN + (pe % cols) * cell;
      const y = TOP + Math.floor(pe / cols) * cell;
      context.rect(x + 3, y + 3, cell - 5, cell - 5);
    }
    // A heavy border too, so a working PE does not depend on colour alone.
    context.fillStyle = theme.lit;
    context.fill();
    context.strokeStyle = theme.ink;
    context.lineWidth = Math.max(1.5, cell / 38);
    context.stroke();
    context.beginPath();
    for (let col = 0; col <= cols; col++) {
      context.moveTo(MARGIN + col * cell + 0.5, TOP);
      context.lineTo(MARGIN + col * cell + 0.5, TOP + rows * cell);
    }
    for (let row = 0; row <= rows; row++) {
      context.moveTo(MARGIN, TOP + row * cell + 0.5);
      context.lineTo(MARGIN + cols * cell, TOP + row * cell + 0.5);
    }
    context.strokeStyle = theme.line;
    context.lineWidth = 1;
    context.stroke();

    const isOs = dataflow === "os";
    const across = this.tag(context, "x", theme.a);
    const down = this.tag(context, "y", isOs ? theme.b : theme.c);
    this.flow(run, "a", "a", cycle, moved, "x", [0.16, 0.5], across);
    const passing = isOs ? "b" : "psum";
    this.flow(run, passing, passing, cycle, moved, "y", [0.5, 0.15], down);

    const stays = isOs ? theme.c : theme.b;
    const square = this.square(context, stays);
    const chip = this.chip(context, stays);
    for (const { bus, source, slides } of chainsAfter(run, cycle)) {
      // Weights are still in their PEs once the array has finished.
      const at = bus === "weight" ? Math.min(cycle, last) : cycle;
      const inShadow = bus === "shadow";
      const place = inShadow ? ([0.85, 0.22] as const) : ([0.5, 0.5] as const);
      this.flow(run, bus, source, at, slides ? moved : 0, "y", place, inShadow ? chip : square);
    }

    context.strokeStyle = theme.ink;
    context.lineWidth = 2;
    context.setLineDash([5, 3]);
    const { row, col } = selected;
    context.strokeRect(MARGIN + col * cell + 1, TOP + row * cell + 1, cell - 1, cell - 1);
    context.setLineDash([]);
  }

  /**
   * Paint one register bank, part of the way to its next cycle.
   *
   * Values of `source` slide one PE along `axis`, and the edge sends in what the first PE will hold
   * next. With a null source the old values wait in place for the clock edge that replaces them.
   */
  private flow(
    run: Recording,
    bus: string,
    source: string | null,
    cycle: number,
    moved: number,
    axis: Axis,
    [dx, dy]: readonly [number, number],
    mark: Mark,
  ): void {
    const { rows, cols } = run.config;
    type Value = [x: number, y: number, value: number];
    const [solid, leaving, entering]: Value[][] = [[], [], []];
    const place = (row: number, col: number, shift: number, value: number): Value => [
      MARGIN + (col + dx + (axis === "x" ? shift : 0)) * this.cell,
      TOP + (row + dy + (axis === "y" ? shift : 0)) * this.cell,
      value,
    ];
    const from = moved > 0 ? (source ?? bus) : bus;
    const shift = source ? moved : 0;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const pe = row * cols + col;
        const value = read(run, from, cycle, pe);
        const leaves = shift > 0 && (axis === "x" ? col === cols - 1 : row === rows - 1);
        if (value !== null) (leaves ? leaving : solid).push(place(row, col, shift, value));
        if (moved > 0 && (axis === "x" ? col : row) === 0) {
          const next = read(run, bus, cycle + 1, pe);
          if (next === null) continue;
          const arriving = bus === "psum" ? beforeMac(run, cycle + 1, pe) : next;
          entering.push(place(row, col, moved - 1, arriving));
        }
      }
    }
    this.paint(mark, solid, 1);
    this.paint(mark, leaving, 1 - moved);
    this.paint(mark, entering, moved);
  }

  private paint(mark: Mark, values: readonly [number, number, number][], alpha: number): void {
    const context = this.context;
    if (!context || values.length === 0) return;
    context.globalAlpha = alpha;
    context.beginPath();
    for (const [x, y] of values) mark.trace(x, y);
    context.fillStyle = mark.outlined ? theme.die : mark.color;
    context.fill();
    if (mark.outlined) {
      context.strokeStyle = mark.color;
      context.lineWidth = 1.5;
      context.stroke();
    }
    if (this.showsNumbers) {
      const color = mark.outlined ? mark.color : theme.die;
      const [dx, dy] = mark.textOffset;
      for (const [x, y, value] of values) {
        const size = Math.max(11, mark.textSize);
        this.text(context, String(value), x + dx, y + dy, size, mark.textWidth, color);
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
    block(0, TOP, BUFFER, height, theme.a, "Inputs A");
    if (dataflow === "os") {
      block(MARGIN, 0, width, TOP - GAP, theme.b, "Weights B");
    } else {
      block(MARGIN, 0, width, TOP_BUFFER, theme.b, "Weights B");
      block(MARGIN, TOP_BUFFER + 2, width, TOP_BUFFER, theme.c, "Partial sums");
    }
    block(MARGIN, TOP + height + GAP, width, BUFFER, theme.c, "Outputs C");
  }

  /** A moving value: a tag that points the way it travels. */
  private tag(context: CanvasRenderingContext2D, axis: Axis, color: string): Mark {
    const { cell } = this;
    const point = cell * 0.07;
    const [w, h] = [cell * (axis === "x" ? 0.3 : 0.4), cell * 0.24];
    const right = (x: number, y: number) => {
      context.moveTo(x - w / 2, y - h / 2);
      context.lineTo(x + w / 2 - point, y - h / 2);
      context.lineTo(x + w / 2, y);
      context.lineTo(x + w / 2 - point, y + h / 2);
      context.lineTo(x - w / 2, y + h / 2);
      context.closePath();
    };
    const down = (x: number, y: number) => {
      context.moveTo(x - w / 2, y - h / 2);
      context.lineTo(x + w / 2, y - h / 2);
      context.lineTo(x + w / 2, y + h / 2 - point);
      context.lineTo(x, y + h / 2);
      context.lineTo(x - w / 2, y + h / 2 - point);
      context.closePath();
    };
    return {
      trace: axis === "x" ? right : down,
      color,
      outlined: false,
      textSize: cell * 0.17,
      textWidth: w - 4,
      textOffset: axis === "x" ? [-point / 3, 0] : [0, -point / 3],
    };
  }

  /** A value that stays put. */
  private square(context: CanvasRenderingContext2D, color: string): Mark {
    const size = this.cell * 0.36;
    return {
      trace: (x, y) => context.rect(x - size / 2, y - size / 2, size, size),
      color,
      outlined: false,
      textSize: this.cell * 0.21,
      textWidth: size - 3,
      textOffset: [0, 0],
    };
  }

  /**
   * A shadow register: outlined, because it takes no part in this fold's MACs, and in the corner
   * that no moving value crosses.
   */
  private chip(context: CanvasRenderingContext2D, color: string): Mark {
    const [w, h] = [this.cell * 0.27, this.cell * 0.22];
    return {
      trace: (x, y) => context.rect(x - w / 2, y - h / 2, w, h),
      color,
      outlined: true,
      textSize: this.cell * 0.16,
      textWidth: w - 4,
      textOffset: [0, 0],
    };
  }

  private text(
    context: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    size: number,
    room: number,
    color = theme.die,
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
