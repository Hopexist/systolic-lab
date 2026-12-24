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

export interface Chain {
  readonly bus: "acc" | "weight" | "shadow";
  /** The register each value comes from, one PE up, or null when only the edge supplies values. */
  readonly source: "acc" | "weight" | "shadow" | null;
  readonly slides: boolean;
}

/** How the load and drain chains move between `cycle` and the next one. */
export function chainsAfter(run: Recording, cycle: number): Chain[] {
  const { rows, dataflow, overlap } = run.config;
  const next = Math.min(cycle + 1, run.busy.length - 1);
  const fold = foldAt(run, next);
  const swaps = cycle + 1 === fold.start;
  const phase = run.phases[next];
  const held = dataflow === "os" ? "acc" : "weight";
  if (overlap === "none") {
    // A fold's first weights push nothing down: they overwrite the old ones.
    return [{ bus: held, source: swaps ? null : held, slides: phase !== "compute" }];
  }
  // The shadow chain moves for one cycle per row, beside the compute phase or on its own.
  const slides = phase !== "compute" || cycle + 1 - fold.computeStart < rows;
  // Finished sums drop into the OS shadow bank as they start to drain. The WS bank empties into the
  // weight registers as each compute phase starts, which for the first fold is after its load.
  const drains = dataflow === "os" && (swaps || (phase === "drain" && run.phases[cycle] === "compute"));
  const source = drains ? "acc" : dataflow === "ws" && cycle + 1 === fold.computeStart ? null : "shadow";
  return [
    { bus: held, source: held, slides: false },
    { bus: "shadow", source, slides },
  ];
}
