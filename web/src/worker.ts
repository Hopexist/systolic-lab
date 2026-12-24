import { record, type Recording } from "./sim/record";
import type { Matrix, Overlap } from "./sim/types";

export interface Request {
  readonly id: number;
  readonly rows: number;
  readonly cols: number;
  readonly m: number;
  readonly k: number;
  readonly n: number;
  readonly overlap: Overlap;
}

export type Response =
  | { readonly id: number; readonly os: Recording; readonly ws: Recording }
  | { readonly id: number; readonly error: string };

/**
 * Fixed operands from -9 to 9: short enough to read inside a PE, and the same for everyone who opens
 * a shared link. Cycles and counts depend only on the shapes.
 */
function operands(rows: number, cols: number, seed: number): Matrix {
  const data = new Int8Array(rows * cols);
  let state = seed;
  for (let i = 0; i < data.length; i++) {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    data[i] = ((state >>> 16) % 19) - 9;
  }
  return { rows, cols, data };
}

self.onmessage = ({ data }: MessageEvent<Request>) => {
  const { id, rows, cols, m, k, n, overlap } = data;
  try {
    const a = operands(m, k, 1);
    const b = operands(k, n, 2);
    const os = record({ rows, cols, overlap, dataflow: "os" }, a, b);
    const ws = record({ rows, cols, overlap, dataflow: "ws" }, a, b);
    const transfer = [os, ws].flatMap((r) => [r.data.buffer, r.valid.buffer]);
    self.postMessage({ id, os, ws } satisfies Response, { transfer });
  } catch (error) {
    self.postMessage({ id, error: String(error) } satisfies Response);
  }
};
