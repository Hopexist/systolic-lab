import type { ArrayConfig, Counters } from "./types";

/** Closed-form model, for runs too large to animate. The simulator never uses it. */
export function estimate(config: ArrayConfig, m: number, k: number, n: number): Counters {
  const { rows, cols } = config;
  const isOs = config.dataflow === "os";
  const [held, steps] = isOs ? [m, k] : [k, m];
  const rowFolds = Math.ceil(held / rows);
  const colFolds = Math.ceil(n / cols);
  const folds = rowFolds * colFolds;
  const skew = rows + cols - 2;
  const compute = steps + skew;
  // Shadow registers hide every load but the first, or every drain but the last.
  const loadDrain = rows * (config.overlap === "none" ? folds : 1);
  // Summed over folds, the PEs that hold work are exactly the elements that stay put.
  const occupied = held * n;

  // A crosses every column, the other moving value crosses every row.
  const aHops = m * k * cols * colFolds;
  const crossingRows = steps * n * rows * rowFolds;
  let shifts = 0;
  for (let i = 0; i < held; i++) shifts += isOs ? rows - 1 - (i % rows) : 1 + (i % rows);

  return {
    cycles: folds * compute + loadDrain,
    macs: m * k * n,
    hops: aHops + (isOs ? crossingRows : n * shifts),
    psumHops: isOs ? n * shifts : crossingRows,
    aReads: m * k * colFolds,
    bReads: k * n * (isOs ? rowFolds : 1),
    cWrites: m * n * (isOs ? 1 : rowFolds),
    psumReads: isOs ? 0 : m * n * (rowFolds - 1),
    lostSkew: occupied * skew,
    lostLoadDrain: loadDrain * rows * cols,
    lostUnfilled: (folds * rows * cols - occupied) * compute,
  };
}
