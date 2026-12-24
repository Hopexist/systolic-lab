"""Output-stationary array: partial sums stay put, A moves right, B moves down."""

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


class OSArray:
    def __init__(self, config: ArrayConfig, trace: Trace) -> None:
        self.shape = (config.rows, config.cols)
        self.overlap = config.overlap
        self.trace = trace
        self.a = self.b = self.acc = self.chain = empty_bus(*self.shape)
        # One token per row of finished results still inside the drain chain.
        self.chain_full = np.zeros(config.rows, dtype=np.bool_)

    def fold(self, a: Int8Matrix, b: Int8Matrix, out: Int32Matrix) -> None:
        """Compute out = a @ b for one tile no larger than the array.

        With shadow registers the results leave during later cycles, so call finish() at the end.
        """
        self._compute(a, b)
        if self.chain_full.any():
            raise RuntimeError("the previous fold is still draining from the shadow registers")
        self._start_drain(out)
        if self.overlap is Overlap.NONE:
            self.finish()

    def finish(self) -> None:
        """Drain whatever is left while no fold is computing."""
        while self.chain_full.any():
            self._shift_drain()
            self.trace.tick("drain", np.zeros(self.shape, dtype=np.bool_), self.registers)

    def registers(self) -> Registers:
        if self.overlap is Overlap.SHADOW:
            return {"a": self.a, "b": self.b, "acc": self.acc, "shadow": self.chain}
        # The accumulators themselves form the drain chain, so only one of the two is ever live.
        return {
            "a": self.a,
            "b": self.b,
            "acc": self.chain if self.trace.phases[-1] == "drain" else self.acc,
        }

    def _compute(self, a: Int8Matrix, b: Int8Matrix) -> None:
        rows, cols = self.shape
        west, north = skew(a.T, rows), skew(b, cols)
        slot = np.zeros(self.shape, dtype=np.bool_)
        cycle = 0
        # Keep clocking while an operand slot is still outside, or has another PE to reach.
        while cycle < len(west.slot) or slot[:, :-1].any():
            a_edge, slot_edge = west.at(cycle)
            b_edge, _ = north.at(cycle)
            a_in = bus_from_left(a_edge, self.a)
            b_in = bus_from_top(b_edge, self.b)
            fire = a_in.valid & b_in.valid
            acc = Bus(self.acc.data + a_in.data * b_in.data * fire, self.acc.valid | fire)
            next_slot = from_left(slot_edge, slot)

            self.a, self.b, self.acc, slot = a_in, b_in, acc, next_slot
            if self.chain_full.any():
                self._shift_drain()
            self.trace.a_reads += int(np.count_nonzero(a_edge.valid))
            self.trace.b_reads += int(np.count_nonzero(b_edge.valid))
            self.trace.hops += int(np.count_nonzero(a_in.valid) + np.count_nonzero(b_in.valid))
            self.trace.tick("compute", fire, self.registers)
            cycle += 1
        self.trace.end_compute()
        # Only the far-edge PEs still hold operands, and those leave on the next clock edge.
        self.a = self.b = empty_bus(rows, cols)

    def _start_drain(self, out: Int32Matrix) -> None:
        self.chain, self.acc = self.acc, empty_bus(*self.shape)
        self.chain_full[:] = True
        self.chain_out = out
        self.exit_row = self.shape[0] - 1

    def _shift_drain(self) -> None:
        """Write the bottom row to the output buffer and move the other rows down one PE."""
        leaving = Bus(self.chain.data[-1], self.chain.valid[-1])
        columns = np.flatnonzero(leaving.valid)
        if columns.size:
            self.chain_out[self.exit_row, columns] = leaving.data[columns]
        self.exit_row -= 1
        self.chain = bus_from_top(empty_bus(self.shape[1]), self.chain)
        self.chain_full = np.concatenate(([False], self.chain_full[:-1]))
        self.trace.c_writes += columns.size
        self.trace.psum_hops += int(np.count_nonzero(self.chain.valid))
