"""Export simulated cases as JSON, so the TypeScript port can be tested against Python."""

import json
from pathlib import Path

import numpy as np

from systolic.config import ArrayConfig, Dataflow, Overlap
from systolic.pe import Bus
from systolic.scheduler import run
from systolic.trace import Registers, Trace

COUNTERS = [
    "cycles",
    "macs",
    "hops",
    "psum_hops",
    "a_reads",
    "b_reads",
    "c_writes",
    "psum_reads",
    "lost_skew",
    "lost_load_drain",
    "lost_unfilled",
]

# rows, cols, M, K, N: PLAN.md's golden table, then thin arrays and awkward sizes.
SHAPES = [
    (2, 2, 2, 2, 2),
    (4, 4, 4, 4, 4),
    (4, 4, 16, 4, 4),
    (4, 4, 4, 16, 4),
    (4, 4, 5, 7, 6),
    (8, 8, 64, 64, 64),
    (8, 8, 256, 32, 64),
    (8, 8, 32, 256, 64),
    (1, 1, 3, 4, 2),
    (1, 5, 4, 3, 7),
    (5, 1, 7, 6, 2),
    (3, 4, 1, 1, 1),
    (3, 2, 5, 300, 3),
]

# Registers are exported only for runs this small, to keep the files readable in size.
MAX_REGISTER_VALUES = 1000


def export_golden(folder: Path, shape: tuple[int, int, int, int, int]) -> Path:
    rows, cols, m, k, n = shape
    rng = np.random.default_rng(0)
    a = rng.integers(-128, 128, (m, k), dtype=np.int8)
    b = rng.integers(-128, 128, (k, n), dtype=np.int8)
    if k == 300:
        # The longest accumulation doubles as the int8 extreme case.
        a[:], b[:] = -128, -128
        b[:, 1] = 127

    runs = []
    for dataflow in Dataflow:
        for overlap in Overlap:
            frames: list[dict[str, list[int | None]]] = []

            def record(
                registers: Registers,
                trace: Trace,
                frames: list[dict[str, list[int | None]]] = frames,
            ) -> None:
                if trace.cycles * rows * cols <= MAX_REGISTER_VALUES:
                    frames.append({name: _cells(bus) for name, bus in registers.items()})

            result = run(ArrayConfig(rows, cols, dataflow, overlap), a, b, record)
            trace = result.trace
            runs.append(
                {
                    "dataflow": dataflow.value,
                    "overlap": overlap.value,
                    "counters": {name: getattr(trace, name) for name in COUNTERS},
                    "busy": trace.busy,
                    "phases": trace.phases,
                    "registers": frames if len(frames) == trace.cycles else None,
                }
            )

    case = {
        "rows": rows,
        "cols": cols,
        "m": m,
        "k": k,
        "n": n,
        "a": a.ravel().tolist(),
        "b": b.ravel().tolist(),
        "product": result.product.ravel().tolist(),
        "runs": runs,
    }
    path = folder / f"{rows}x{cols}_m{m}_k{k}_n{n}.json"
    path.write_text(json.dumps(case, separators=(",", ":")) + "\n", "utf-8", newline="\n")
    return path


def _cells(bus: Bus) -> list[int | None]:
    pairs = zip(bus.data.ravel().tolist(), bus.valid.ravel().tolist(), strict=True)
    return [value if ok else None for value, ok in pairs]
