import { bitsFromLeft, busFromLeft, busFromTop, count, emptyBus, Feed, slotsRemain } from "./pe";
import type { Bus } from "./pe";
import type { Registers, Trace } from "./trace";
import type { ArrayConfig, Matrix } from "./types";

/** First inner index and first output column of the weights one fold holds. */
export interface WeightTile {
  readonly k: number;
  readonly n: number;
}

/** Weight-stationary array: weights stay put, A moves right, partial sums move down. */
export class WSArray {
  private a: Bus;
  private psum: Bus;
  private weight: Bus;
  private chain: Bus;
  /** One token per row of weights that has entered the load chain. */
  private chainFull: Uint8Array;
  private entry: WeightTile & { row: number } = { k: 0, n: 0, row: 0 };

  constructor(
    private readonly config: ArrayConfig,
    private readonly trace: Trace,
    private readonly b: Matrix,
  ) {
    this.a = this.psum = this.weight = this.chain = this.empty();
    this.chainFull = new Uint8Array(config.rows);
  }

  /**
   * Add one tile's share of a @ b to `out`. Folds with k > 0 read their partial sums back first.
   *
   * With shadow registers, `next` loads during this fold and is used by the next one.
   */
  fold(a: Matrix, out: Int32Array, tile: WeightTile, next?: WeightTile): void {
    this.trace.startFold(0, tile.k, tile.n);
    if (!this.loaded) this.startLoad(tile);
    while (!this.loaded) {
      this.shiftLoad();
      this.trace.tick("load", null, () => this.registers(true));
    }
    this.weight = this.chain;
    this.chain = this.empty();
    this.chainFull = new Uint8Array(this.config.rows);
    const preload = this.config.overlap === "shadow" && next !== undefined;
    if (preload) this.startLoad(next);
    this.compute(a, out, tile, preload);
    if (preload && !this.loaded) throw new Error("the next fold's weights have not arrived yet");
  }

  private get loaded(): boolean {
    return this.chainFull[this.config.rows - 1] === 1;
  }

  private empty(): Bus {
    return emptyBus(this.config.rows * this.config.cols);
  }

  private registers(loading: boolean): Registers {
    const { a, psum, weight, chain } = this;
    if (this.config.overlap === "shadow") return { a, psum, weight, shadow: chain };
    // The weight registers themselves form the load chain, so only one of the two is ever live.
    return { a, psum, weight: loading ? chain : weight };
  }

  private startLoad(tile: WeightTile): void {
    this.chain = this.empty();
    this.chainFull = new Uint8Array(this.config.rows);
    // The bottom row's weights have furthest to travel, so they enter first.
    this.entry = { ...tile, row: tile.k + this.config.rows - 1 };
  }

  /** Move every weight down one PE and feed the next row in at the top. */
  private shiftLoad(): void {
    const { rows, cols } = this.config;
    const { row, n } = this.entry;
    const edge = emptyBus(cols);
    if (row < this.b.rows) {
      for (let j = 0; j < Math.min(cols, this.b.cols - n); j++) {
        edge.data[j] = this.b.data[row * this.b.cols + n + j];
        edge.valid[j] = 1;
      }
    }
    this.entry.row--;
    this.chain = busFromTop(edge, this.chain);
    this.chainFull = Uint8Array.from([1, ...this.chainFull.subarray(0, rows - 1)]);
    this.trace.bReads += count(edge.valid);
    this.trace.hops += count(this.chain.valid);
  }

  private compute(a: Matrix, out: Int32Array, { k, n }: WeightTile, preload: boolean): void {
    const { rows, cols } = this.config;
    const stride = this.b.cols;
    const accumulate = k > 0;
    const west = new Feed(a.rows, Math.min(rows, a.cols - k), rows, (m, i) => a.data[m * a.cols + k + i]);
    // Feed copies `out`, so this fold's writes cannot disturb the partial sums it reads.
    const north = new Feed(a.rows, Math.min(cols, stride - n), cols, (m, j) =>
      accumulate ? out[m * stride + n + j] : 0,
    );
    let slot: Uint8Array = new Uint8Array(rows * cols);
    // De-skew: column j starts j cycles late, so each column keeps its own output row.
    const outRow = new Int32Array(cols);
    const bottom = (rows - 1) * cols;
    this.trace.startCompute();
    // Keep clocking while an operand slot is still outside, or has another PE to reach.
    for (let cycle = 0; cycle < west.cycles || slotsRemain(slot, cols); cycle++) {
      const aEdge = west.at(cycle);
      const psumEdge = north.at(cycle);
      const aIn = busFromLeft(aEdge, this.a);
      const psumIn = busFromTop(psumEdge, this.psum);
      const { data: weight, valid: hasWeight } = this.weight;
      const fire = aIn.valid.map((valid, pe) => valid & hasWeight[pe]);
      // Rows without a weight pass the partial sum through unchanged.
      const psum: Bus = {
        data: psumIn.data.map((sum, pe) => sum + aIn.data[pe] * weight[pe] * fire[pe]),
        valid: psumIn.valid,
      };

      slot = bitsFromLeft(aEdge.slot, slot);
      this.a = aIn;
      this.psum = psum;
      if (preload && !this.loaded) this.shiftLoad();
      for (let j = 0; j < cols; j++) {
        if (!psum.valid[bottom + j]) continue;
        out[outRow[j] * stride + n + j] = psum.data[bottom + j];
        outRow[j]++;
        this.trace.cWrites++;
      }
      this.trace.aReads += count(aEdge.valid);
      if (accumulate) this.trace.psumReads += count(psumEdge.valid);
      this.trace.hops += count(aIn.valid);
      this.trace.psumHops += count(psumIn.valid);
      this.trace.tick("compute", fire, () => this.registers(false));
    }
    this.trace.endCompute();
    // Only the far-edge PEs still hold values, and those leave on the next clock edge.
    this.a = this.psum = this.empty();
  }
}
