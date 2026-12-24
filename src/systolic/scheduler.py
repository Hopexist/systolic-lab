"""Split a product into array-sized folds and run them in order."""

from collections.abc import Callable
from dataclasses import dataclass
from itertools import zip_longest

import numpy as np

from systolic.array_os import OSArray
from systolic.array_ws import WSArray
from systolic.config import ArrayConfig, Dataflow
from systolic.pe import Int8Matrix, Int32Matrix
from systolic.trace import Registers, Trace


class ProductMismatchError(RuntimeError):
    """The simulated product differs from NumPy, so its performance numbers mean nothing."""


@dataclass(frozen=True)
class Result:
    config: ArrayConfig
    product: Int32Matrix
    trace: Trace

    @property
    def utilization(self) -> float:
        return self.trace.macs / (self.config.rows * self.config.cols * self.trace.cycles)


def run(
    config: ArrayConfig,
    a: Int8Matrix,
    b: Int8Matrix,
    on_cycle: Callable[[Registers, Trace], None] | None = None,
) -> Result:
    """Simulate a @ b. `on_cycle` receives the registers after every clock edge."""
    _check_operands(a, b)
    trace = Trace()
    if on_cycle:
        trace.on_cycle = lambda registers: on_cycle(registers, trace)
    out = np.zeros((a.shape[0], b.shape[1]), dtype=np.int32)
    if config.dataflow is Dataflow.OS:
        _run_os(config, a, b, out, trace)
    else:
        _run_ws(config, a, b, out, trace)
    if not np.array_equal(out, a.astype(np.int64) @ b.astype(np.int64)):
        raise ProductMismatchError(f"wrong product for {config}, A{a.shape} @ B{b.shape}")
    return Result(config, out, trace)


def _run_os(
    config: ArrayConfig, a: Int8Matrix, b: Int8Matrix, out: Int32Matrix, trace: Trace
) -> None:
    array = OSArray(config, trace)
    for m in range(0, a.shape[0], config.rows):
        for n in range(0, b.shape[1], config.cols):
            rows, cols = slice(m, m + config.rows), slice(n, n + config.cols)
            array.fold(a[rows], b[:, cols], out[rows, cols])
    array.finish()


def _run_ws(
    config: ArrayConfig, a: Int8Matrix, b: Int8Matrix, out: Int32Matrix, trace: Trace
) -> None:
    array = WSArray(config, trace)
    tiles = [
        (slice(k, k + config.rows), slice(n, n + config.cols))
        for n in range(0, b.shape[1], config.cols)
        for k in range(0, b.shape[0], config.rows)
    ]
    for (rows, cols), following in zip_longest(tiles, tiles[1:]):
        next_b = b[following] if following else None
        array.fold(a[:, rows], b[rows, cols], out[:, cols], rows.start > 0, next_b)


def _check_operands(a: Int8Matrix, b: Int8Matrix) -> None:
    if a.dtype != np.int8 or b.dtype != np.int8:
        raise TypeError(f"operands must be int8, got {a.dtype} and {b.dtype}")
    if a.ndim != 2 or b.ndim != 2 or a.shape[1] != b.shape[0] or 0 in a.shape + b.shape:
        raise ValueError(f"cannot multiply shapes {a.shape} and {b.shape}")
