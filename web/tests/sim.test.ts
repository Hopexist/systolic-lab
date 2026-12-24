import { expect, test, vi } from "vitest";
import { OSArray } from "../src/sim/arrayOs";
import { record } from "../src/sim/record";
import { ProductMismatchError, run } from "../src/sim/scheduler";
import type { ArrayConfig, Matrix } from "../src/sim/types";

const os: ArrayConfig = { rows: 2, cols: 2, dataflow: "os", overlap: "none" };
const ones = (rows: number, cols: number): Matrix => ({
  rows,
  cols,
  data: new Int8Array(rows * cols).fill(1),
});

test("a wrong product throws instead of returning numbers", () => {
  const realFold = OSArray.prototype.fold;
  const broken = vi.spyOn(OSArray.prototype, "fold").mockImplementation(function (
    this: OSArray,
    ...args
  ) {
    realFold.apply(this, args);
    args[2][0] += 1;
  });

  expect(() => run(os, ones(2, 2), ones(2, 2))).toThrow(ProductMismatchError);
  broken.mockRestore();
});

test("rejects shapes and sizes the array cannot take", () => {
  expect(() => run(os, ones(2, 3), ones(2, 2))).toThrow(/cannot multiply/);
  expect(() => run({ ...os, rows: 0 }, ones(2, 2), ones(2, 2))).toThrow(/rows/);
  expect(() => run({ ...os, cols: 1.5 }, ones(2, 2), ones(2, 2))).toThrow(/cols/);
});

test("a recording says which tile each fold holds and when its MACs begin", () => {
  const { folds } = record({ ...os, dataflow: "ws" }, ones(3, 4), ones(4, 2));

  // Each fold: 2 load cycles, then 3 + 2 + 2 - 2 compute cycles.
  expect(folds).toEqual([
    { m: 0, k: 0, n: 0, start: 0, computeStart: 2 },
    { m: 0, k: 2, n: 0, start: 7, computeStart: 9 },
  ]);
});
