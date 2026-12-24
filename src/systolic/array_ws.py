"""Weight-stationary array: weights stay put, A moves right, partial sums move down."""

import numpy as np

from systolic.config import ArrayConfig, Overlap
from systolic.pe import (
    Bus,
    Int8Matrix,
    Int32Matrix,
    bus_from_left,
    bus_from_top,
    empty_bus,
    from_left,
    skew,
)
from systolic.trace import Registers, Trace


class WSArray:
    def __init__(self, config: ArrayConfig, trace: Trace) -> None:
        self.shape = (config.rows, config.cols)
        self.overlap = config.overlap
        self.trace = trace
        self.a = self.psum = self.weight = self.chain = empty_bus(*self.shape)
        # One token per row of weights that has entered the load chain.
        self.chain_full = np.zeros(config.rows, dtype=np.bool_)

    def fold(
        self,
        a: Int8Matrix,
        b: Int8Matrix,
        out: Int32Matrix,
        accumulate: bool,
        next_b: Int8Matrix | None = None,
    ) -> None:
        """Compute out = a @ b for one tile, or out += a @ b when `accumulate` is set.

        With shadow registers, `next_b` loads during this fold and is used by the next one.
        """
        if not self.chain_full[-1]:
            self._start_load(b)
        while not self.chain_full[-1]:
            self._shift_load()
            self.trace.tick("load", np.zeros(self.shape, dtype=np.bool_), self.registers)
        self.weight = self.chain
        self.chain_full = np.zeros(self.shape[0], dtype=np.bool_)
        self.chain = empty_bus(*self.shape)
        preload = False
        if self.overlap is Overlap.SHADOW and next_b is not None:
            preload = True
            self._start_load(next_b)
        self._compute(a, out, accumulate, preload)
        if preload and not self.chain_full[-1]:
            raise RuntimeError("the next fold's weights are not in the shadow registers yet")

    def registers(self) -> Registers:
        if self.overlap is Overlap.SHADOW:
            return {"a": self.a, "psum": self.psum, "weight": self.weight, "shadow": self.chain}
        # The weight registers themselves form the load chain, so only one of the two is ever live.
        return {
            "a": self.a,
            "psum": self.psum,
            "weight": self.chain if self.trace.phases[-1] == "load" else self.weight,
        }

    def _start_load(self, b: Int8Matrix) -> None:
        self.chain = empty_bus(*self.shape)
        self.chain_full = np.zeros(self.shape[0], dtype=np.bool_)
        self.chain_in = b
        # The bottom row's weights have furthest to travel, so they enter first.
        self.next_row = self.shape[0] - 1

    def _shift_load(self) -> None:
        """Move every weight down one PE and feed the next row in at the top."""
        edge = empty_bus(self.shape[1])
        if self.next_row < len(self.chain_in):
            tile_cols = self.chain_in.shape[1]
            edge.data[:tile_cols] = self.chain_in[self.next_row]
            edge.valid[:tile_cols] = True
        self.next_row -= 1
        self.chain = bus_from_top(edge, self.chain)
        self.chain_full = np.concatenate(([True], self.chain_full[:-1]))
        self.trace.b_reads += int(np.count_nonzero(edge.valid))
        self.trace.hops += int(np.count_nonzero(self.chain.valid))

    def _compute(self, a: Int8Matrix, out: Int32Matrix, accumulate: bool, preload: bool) -> None:
        rows, cols = self.shape
        # skew() copies `out`, so this fold's writes cannot disturb the partial sums it reads.
        west, north = skew(a, rows), skew(out if accumulate else np.zeros_like(out), cols)
        slot = np.zeros(self.shape, dtype=np.bool_)
        # De-skew: column j starts j cycles late, so each column keeps its own output row.
        out_row = np.zeros(cols, dtype=np.intp)
        cycle = 0
        # Keep clocking while an operand slot is still outside, or has another PE to reach.
        while cycle < len(west.slot) or slot[:, :-1].any():
            a_edge, slot_edge = west.at(cycle)
            psum_edge, _ = north.at(cycle)
            a_in = bus_from_left(a_edge, self.a)
            psum_in = bus_from_top(psum_edge, self.psum)
            fire = a_in.valid & self.weight.valid
            # Rows without a weight pass the partial sum through unchanged.
            psum = Bus(psum_in.data + a_in.data * self.weight.data * fire, psum_in.valid)
            next_slot = from_left(slot_edge, slot)

            self.a, self.psum, slot = a_in, psum, next_slot
            if preload and not self.chain_full[-1]:
                self._shift_load()
            columns = np.flatnonzero(psum.valid[-1])
            out[out_row[columns], columns] = psum.data[-1, columns]
            out_row[columns] += 1
            self.trace.a_reads += int(np.count_nonzero(a_edge.valid))
            if accumulate:
                self.trace.psum_reads += int(np.count_nonzero(psum_edge.valid))
            self.trace.c_writes += columns.size
            self.trace.hops += int(np.count_nonzero(a_in.valid))
            self.trace.psum_hops += int(np.count_nonzero(psum_in.valid))
            self.trace.tick("compute", fire, self.registers)
            cycle += 1
        self.trace.end_compute()
        # Only the far-edge PEs still hold values, and those leave on the next clock edge.
        self.a = self.psum = empty_bus(rows, cols)
