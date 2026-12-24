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

const randomMatrix = (rows: number, cols: number): Matrix => ({
  rows,
  cols,
  data: Int8Array.from({ length: rows * cols }, () => Math.floor(Math.random() * 256) - 128),
});

self.onmessage = ({ data }: MessageEvent<Request>) => {
  const { id, rows, cols, m, k, n, overlap } = data;
  try {
    const a = randomMatrix(m, k);
    const b = randomMatrix(k, n);
    const os = record({ rows, cols, overlap, dataflow: "os" }, a, b);
    const ws = record({ rows, cols, overlap, dataflow: "ws" }, a, b);
    const transfer = [os, ws].flatMap((r) => [r.data.buffer, r.valid.buffer]);
    self.postMessage({ id, os, ws } satisfies Response, { transfer });
  } catch (error) {
    self.postMessage({ id, error: String(error) } satisfies Response);
  }
};
