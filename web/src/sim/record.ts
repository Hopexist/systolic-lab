import { run } from "./scheduler";
import type { Fold, Registers } from "./trace";
import type { ArrayConfig, Counters, Matrix, Phase } from "./types";

/** Everything needed to redraw any cycle, packed so a worker can hand it over without copying. */
export interface Recording {
  readonly config: ArrayConfig;
  readonly counters: Counters;
  readonly busy: number[];
  readonly phases: Phase[];
  readonly folds: Fold[];
  readonly product: Int32Array;
  /** Register names. Values sit at [(cycle * buses.length + bus) * rows * cols + pe]. */
  readonly buses: string[];
  readonly data: Int32Array;
  readonly valid: Uint8Array;
}

export function record(config: ArrayConfig, a: Matrix, b: Matrix): Recording {
  const frames: Registers[] = [];
  const { product, trace } = run(config, a, b, (registers) => frames.push(registers));
  const buses = Object.keys(frames[0]);
  const size = config.rows * config.cols;
  const data = new Int32Array(frames.length * buses.length * size);
  const valid = new Uint8Array(data.length);
  frames.forEach((frame, cycle) =>
    buses.forEach((bus, index) => {
      const start = (cycle * buses.length + index) * size;
      data.set(frame[bus].data, start);
      valid.set(frame[bus].valid, start);
    }),
  );
  const { busy, phases, folds } = trace;
  return { config, counters: trace.counters(), busy, phases, folds, product, buses, data, valid };
}
