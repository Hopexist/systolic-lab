import type { Recording } from "../sim/record";
import type { Fold } from "../sim/trace";

/** One register after `cycle`, or null when it holds nothing valid. */
export function read(run: Recording, bus: string, cycle: number, pe: number): number | null {
  const { rows, cols } = run.config;
  const at = (cycle * run.buses.length + run.buses.indexOf(bus)) * rows * cols + pe;
  return run.valid[at] ? run.data[at] : null;
}

export function foldAt(run: Recording, cycle: number): Fold {
  let index = run.folds.length - 1;
  while (run.folds[index].start > cycle) index--;
  return run.folds[index];
}

/** A multiplies the value passing down on one array, and the value held in place on the other. */
const partner = (run: Recording) => (run.config.dataflow === "os" ? "b" : "weight");

export function isBusy(run: Recording, cycle: number, pe: number): boolean {
  return (
    run.phases[cycle] === "compute" &&
    read(run, "a", cycle, pe) !== null &&
    read(run, partner(run), cycle, pe) !== null
  );
}

export interface Mac {
  /** This MAC adds A[m][k] x B[k][n]. */
  readonly m: number;
  readonly k: number;
  readonly n: number;
  readonly a: number;
  readonly b: number;
  readonly before: number;
  readonly after: number;
}

/** The MAC one PE does in `cycle`, or null when it is idle. */
export function macAt(run: Recording, cycle: number, row: number, col: number): Mac | null {
  const pe = row * run.config.cols + col;
  if (!isBusy(run, cycle, pe)) return null;
  const isOs = run.config.dataflow === "os";
  const fold = foldAt(run, cycle);
  const step = cycle - fold.computeStart - row - col;
  const a = read(run, "a", cycle, pe) ?? 0;
  const b = read(run, partner(run), cycle, pe) ?? 0;
  const after = read(run, isOs ? "acc" : "psum", cycle, pe) ?? 0;
  return {
    m: isOs ? fold.m + row : step,
    k: isOs ? step : fold.k + row,
    n: fold.n + col,
    ...{ a, b, after, before: after - a * b },
  };
}
