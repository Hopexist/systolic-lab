"""Counters filled in by the simulator as values move, plus per-cycle records."""

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Literal

import numpy as np

from systolic.pe import BoolArray, Bus

Phase = Literal["load", "compute", "drain"]
Registers = dict[str, Bus]


@dataclass
class Trace:
    on_cycle: Callable[[Registers], None] | None = None
    busy: list[int] = field(default_factory=list)
    phases: list[Phase] = field(default_factory=list)
    macs: int = 0
    hops: int = 0  # int8 operands
    psum_hops: int = 0  # int32 partial sums
    a_reads: int = 0
    b_reads: int = 0
    c_writes: int = 0
    psum_reads: int = 0
    lost_skew: int = 0
    lost_load_drain: int = 0
    lost_unfilled: int = 0
    _fold_fires: list[BoolArray] = field(default_factory=list)

    @property
    def cycles(self) -> int:
        return len(self.busy)

    def tick(self, phase: Phase, fire: BoolArray, registers: Callable[[], Registers]) -> None:
        """Record one clock cycle. `fire` marks the PEs that did a MAC in it."""
        busy = int(np.count_nonzero(fire))
        self.busy.append(busy)
        self.phases.append(phase)
        self.macs += busy
        if phase == "compute":
            self._fold_fires.append(fire)
        else:
            self.lost_load_drain += fire.size
        if self.on_cycle:
            self.on_cycle(registers())

    def end_compute(self) -> None:
        """Split this fold's idle PE-cycles between skew and PEs that held no work."""
        fires = np.stack(self._fold_fires)
        unused = np.count_nonzero(~fires.any(axis=0)) * len(fires)
        self.lost_unfilled += int(unused)
        self.lost_skew += int(np.count_nonzero(~fires) - unused)
        self._fold_fires.clear()


def format_registers(registers: Registers) -> str:
    """Registers side by side, one text row per array row; invalid values print as a dot."""
    cells = {
        name: np.where(bus.valid, bus.data.astype(str), ".") for name, bus in registers.items()
    }
    rows = len(next(iter(cells.values())))
    return "\n".join(
        "   ".join(
            f"{name if i == 0 else '':>6} " + " ".join(f"{value:>6}" for value in grid[i])
            for name, grid in cells.items()
        )
        for i in range(rows)
    )
