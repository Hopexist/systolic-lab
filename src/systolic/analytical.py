"""Closed-form model, written separately from the simulator so the two can check each other.

Only tests and analysis may import this module.
"""

from dataclasses import dataclass
from math import ceil

from systolic.config import ArrayConfig, Dataflow, Overlap


@dataclass(frozen=True)
class Estimate:
    """Field names match the counters in `Trace`."""

    cycles: int
    macs: int
    hops: int
    psum_hops: int
    a_reads: int
    b_reads: int
    c_writes: int
    psum_reads: int
    lost_skew: int
    lost_load_drain: int
    lost_unfilled: int


def estimate(config: ArrayConfig, m: int, k: int, n: int) -> Estimate:
    rows, cols = config.rows, config.cols
    is_os = config.dataflow is Dataflow.OS
    held, steps = (m, k) if is_os else (k, m)
    row_folds, col_folds = ceil(held / rows), ceil(n / cols)
    folds = row_folds * col_folds
    skew = rows + cols - 2
    compute = steps + skew
    # Shadow registers hide every load but the first, or every drain but the last.
    load_drain = rows * (folds if config.overlap is Overlap.NONE else 1)
    # Summed over folds, the PEs that hold work are exactly the elements that stay put.
    occupied = held * n

    # A crosses every column, the other moving value crosses every row.
    hops = m * k * cols * col_folds
    crossing_rows = steps * n * rows * row_folds
    if is_os:
        hops += crossing_rows
        psum_hops = n * sum(rows - 1 - i % rows for i in range(held))
    else:
        hops += n * sum(1 + i % rows for i in range(held))
        psum_hops = crossing_rows

    return Estimate(
        cycles=folds * compute + load_drain,
        macs=m * k * n,
        hops=hops,
        psum_hops=psum_hops,
        a_reads=m * k * col_folds,
        b_reads=k * n * (row_folds if is_os else 1),
        c_writes=m * n * (1 if is_os else row_folds),
        psum_reads=0 if is_os else m * n * (row_folds - 1),
        lost_skew=occupied * skew,
        lost_load_drain=load_drain * rows * cols,
        lost_unfilled=(folds * rows * cols - occupied) * compute,
    )
