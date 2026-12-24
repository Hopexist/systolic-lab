import { OSArray } from "./arrayOs";
import { WSArray, type WeightTile } from "./arrayWs";
import { Trace, type Registers } from "./trace";
import type { ArrayConfig, Matrix } from "./types";

/** The simulated product is wrong, so its performance numbers mean nothing. */
export class ProductMismatchError extends Error {}

export interface Result {
  readonly product: Int32Array;
  readonly trace: Trace;
}

/** Simulate a @ b. `onCycle` receives the registers after every clock edge. */
export function run(
  config: ArrayConfig,
  a: Matrix,
  b: Matrix,
  onCycle?: (registers: Registers) => void,
): Result {
  check(config, a, b);
  const trace = new Trace(config.rows * config.cols, onCycle);
  const out = new Int32Array(a.rows * b.cols);
  if (config.dataflow === "os") {
    const array = new OSArray(config, trace);
    for (let m = 0; m < a.rows; m += config.rows) {
      for (let n = 0; n < b.cols; n += config.cols) array.fold(a, b, out, m, n);
    }
    array.finish();
  } else {
    const array = new WSArray(config, trace, b);
    const tiles: WeightTile[] = [];
    for (let n = 0; n < b.cols; n += config.cols) {
      for (let k = 0; k < b.rows; k += config.rows) tiles.push({ k, n });
    }
    tiles.forEach((tile, i) => array.fold(a, out, tile, tiles[i + 1]));
  }
  const reference = multiply(a, b);
  if (out.some((value, i) => value !== reference[i])) {
    throw new ProductMismatchError("the simulated product does not match direct multiplication");
  }
  return { product: out, trace };
}

/** Plain matrix product in float64, which is exact here and cannot wrap like an int32. */
function multiply(a: Matrix, b: Matrix): Float64Array {
  const out = new Float64Array(a.rows * b.cols);
  for (let m = 0; m < a.rows; m++) {
    for (let k = 0; k < a.cols; k++) {
      const value = a.data[m * a.cols + k];
      for (let n = 0; n < b.cols; n++) out[m * b.cols + n] += value * b.data[k * b.cols + n];
    }
  }
  return out;
}

function check(config: ArrayConfig, a: Matrix, b: Matrix): void {
  for (const name of ["rows", "cols"] as const) {
    if (!Number.isInteger(config[name]) || config[name] < 1) {
      throw new RangeError(`${name} must be a whole number of at least 1, got ${config[name]}`);
    }
  }
  const filled = [a, b].every((x) => x.data.length > 0 && x.data.length === x.rows * x.cols);
  if (!filled || a.cols !== b.rows) {
    throw new RangeError(`cannot multiply ${a.rows}x${a.cols} by ${b.rows}x${b.cols}`);
  }
}
