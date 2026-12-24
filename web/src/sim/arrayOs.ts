import { bitsFromLeft, busFromLeft, busFromTop, count, emptyBus, Feed, slotsRemain } from "./pe";
import type { Bus } from "./pe";
import type { Registers, Trace } from "./trace";
import type { ArrayConfig, Matrix } from "./types";

/** Output-stationary array: partial sums stay put, A moves right, B moves down. */
export class OSArray {
  private a: Bus;
  private b: Bus;
  private acc: Bus;
  private chain: Bus;
  /** One token per row of finished results still inside the drain chain. */
  private chainFull: Uint8Array;
  private exit: { readonly out: Int32Array; row: number; readonly n: number; readonly stride: number } =
    { out: new Int32Array(0), row: 0, n: 0, stride: 0 };

  constructor(
    private readonly config: ArrayConfig,
    private readonly trace: Trace,
  ) {
    this.a = this.b = this.acc = this.chain = this.empty();
    this.chainFull = new Uint8Array(config.rows);
  }

  /**
   * Compute the tile of out = a @ b whose first element is (m, n).
   *
   * With shadow registers the results leave during later cycles, so call finish() at the end.
   */
  fold(a: Matrix, b: Matrix, out: Int32Array, m: number, n: number): void {
    this.trace.startFold(m, 0, n);
    this.compute(a, b, m, n);
    if (this.draining) throw new Error("the previous fold is still draining");
    this.chain = this.acc;
    this.acc = this.empty();
    this.chainFull = new Uint8Array(this.config.rows).fill(1);
    this.exit = { out, row: m + this.config.rows - 1, n, stride: b.cols };
    if (this.config.overlap === "none") this.finish();
  }

  /** Drain whatever is left while no fold is computing. */
  finish(): void {
    while (this.draining) {
      this.shiftDrain();
      this.trace.tick("drain", null, () => this.registers(true));
    }
  }

  private get draining(): boolean {
    return this.chainFull.includes(1);
  }

  private empty(): Bus {
    return emptyBus(this.config.rows * this.config.cols);
  }

  private registers(draining: boolean): Registers {
    const { a, b, acc, chain } = this;
    if (this.config.overlap === "shadow") return { a, b, acc, shadow: chain };
    // The accumulators themselves form the drain chain, so only one of the two is ever live.
    return { a, b, acc: draining ? chain : acc };
  }

  private compute(a: Matrix, b: Matrix, m: number, n: number): void {
    const { rows, cols } = this.config;
    const steps = a.cols;
    const west = new Feed(steps, Math.min(rows, a.rows - m), rows, (k, i) => a.data[(m + i) * steps + k]);
    const north = new Feed(steps, Math.min(cols, b.cols - n), cols, (k, j) => b.data[k * b.cols + n + j]);
    let slot: Uint8Array = new Uint8Array(rows * cols);
    this.trace.startCompute();
    // Keep clocking while an operand slot is still outside, or has another PE to reach.
    for (let cycle = 0; cycle < west.cycles || slotsRemain(slot, cols); cycle++) {
      const aEdge = west.at(cycle);
      const bEdge = north.at(cycle);
      const aIn = busFromLeft(aEdge, this.a);
      const bIn = busFromTop(bEdge, this.b);
      const fire = aIn.valid.map((valid, pe) => valid & bIn.valid[pe]);
      const acc: Bus = {
        data: this.acc.data.map((sum, pe) => sum + aIn.data[pe] * bIn.data[pe] * fire[pe]),
        valid: this.acc.valid.map((valid, pe) => valid | fire[pe]),
      };

      slot = bitsFromLeft(aEdge.slot, slot);
      this.a = aIn;
      this.b = bIn;
      this.acc = acc;
      if (this.draining) this.shiftDrain();
      this.trace.aReads += count(aEdge.valid);
      this.trace.bReads += count(bEdge.valid);
      this.trace.hops += count(aIn.valid) + count(bIn.valid);
      this.trace.tick("compute", fire, () => this.registers(false));
    }
    this.trace.endCompute();
    // Only the far-edge PEs still hold operands, and those leave on the next clock edge.
    this.a = this.b = this.empty();
  }

  /** Write the bottom row to the output buffer and move the other rows down one PE. */
  private shiftDrain(): void {
    const { rows, cols } = this.config;
    const { out, row, n, stride } = this.exit;
    const bottom = (rows - 1) * cols;
    for (let j = 0; j < cols; j++) {
      if (!this.chain.valid[bottom + j]) continue;
      out[row * stride + n + j] = this.chain.data[bottom + j];
      this.trace.cWrites++;
    }
    this.exit.row--;
    this.chain = busFromTop(emptyBus(cols), this.chain);
    this.chainFull = Uint8Array.from([0, ...this.chainFull.subarray(0, rows - 1)]);
    this.trace.psumHops += count(this.chain.valid);
  }
}
