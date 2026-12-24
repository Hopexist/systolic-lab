import { describe, expect, test } from "vitest";
import { estimate } from "../src/sim/analytical";
import { record } from "../src/sim/record";
import { run } from "../src/sim/scheduler";
import type { ArrayConfig, Dataflow, Matrix, Overlap } from "../src/sim/types";

interface GoldenRun {
  dataflow: Dataflow;
  overlap: Overlap;
  counters: Record<string, number>;
  busy: number[];
  phases: string[];
  registers: Record<string, (number | null)[]>[] | null;
}

interface GoldenCase {
  rows: number;
  cols: number;
  m: number;
  k: number;
  n: number;
  a: number[];
  b: number[];
  product: number[];
  runs: GoldenRun[];
}

const files = import.meta.glob<GoldenCase>("./golden/*.json", { eager: true, import: "default" });

// Python spells counters in snake_case.
const camel = (name: string) => name.replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase());

test("golden files are present", () => {
  expect(Object.keys(files).length).toBe(13);
});

describe.each(Object.entries(files))("%s", (_, golden) => {
  const a: Matrix = { rows: golden.m, cols: golden.k, data: Int8Array.from(golden.a) };
  const b: Matrix = { rows: golden.k, cols: golden.n, data: Int8Array.from(golden.b) };

  test.each(golden.runs)("$dataflow, overlap=$overlap equals Python", (expected) => {
    const config: ArrayConfig = {
      rows: golden.rows,
      cols: golden.cols,
      dataflow: expected.dataflow,
      overlap: expected.overlap,
    };
    const { product, trace } = run(config, a, b);
    const closedForm = estimate(config, golden.m, golden.k, golden.n);

    expect(Array.from(product)).toEqual(golden.product);
    expect(trace.busy).toEqual(expected.busy);
    expect(trace.phases).toEqual(expected.phases);
    const counters = Object.entries(expected.counters).map(([name, value]) => [camel(name), value]);
    expect(trace.counters()).toEqual(Object.fromEntries(counters));
    expect(closedForm).toEqual(Object.fromEntries(counters));
  });

  test.each(golden.runs.filter((r) => r.registers))(
    "$dataflow, overlap=$overlap has the same registers every cycle",
    (expected) => {
      const { dataflow, overlap, registers } = expected;
      const recording = record({ rows: golden.rows, cols: golden.cols, dataflow, overlap }, a, b);
      const size = golden.rows * golden.cols;

      const frames = expected.busy.map((_, cycle) =>
        Object.fromEntries(
          recording.buses.map((bus, index) => {
            const start = (cycle * recording.buses.length + index) * size;
            const cells = Array.from({ length: size }, (_, pe) =>
              recording.valid[start + pe] ? recording.data[start + pe] : null,
            );
            return [bus, cells];
          }),
        ),
      );

      expect(frames).toEqual(registers);
    },
  );
});
