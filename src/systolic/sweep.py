"""Experiments: simulate every case and write results/. Nothing here uses the closed forms."""

import csv
import os
from collections.abc import Collection, Mapping, Sequence
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from typing import NamedTuple

import numpy as np

from systolic.config import ArrayConfig, Dataflow, Overlap
from systolic.energy import EnergyCosts, relative_energy
from systolic.scheduler import run

Summary = dict[str, int | float]

SCENARIOS = {
    "default": EnergyCosts(),
    "wide_psums": EnergyCosts(psum_scale=4),
    "cheap_hops": EnergyCosts(hop=0.2),
    "costly_buffer": EnergyCosts(buffer=25),
}


class Case(NamedTuple):
    rows: int
    cols: int
    dataflow: Dataflow
    overlap: Overlap
    m: int
    k: int
    n: int


def summarize(case: Case) -> Summary:
    """Simulate one case. Counts depend only on shapes, so fixed random operands are enough."""
    rng = np.random.default_rng(0)
    a = rng.integers(-128, 128, (case.m, case.k), dtype=np.int8)
    b = rng.integers(-128, 128, (case.k, case.n), dtype=np.int8)
    trace = run(ArrayConfig(case.rows, case.cols, case.dataflow, case.overlap), a, b).trace
    pe_cycles = case.rows * case.cols * trace.cycles
    return {
        "cycles": trace.cycles,
        "useful": round(trace.macs / pe_cycles, 6),
        "lost_skew": round(trace.lost_skew / pe_cycles, 6),
        "lost_load_drain": round(trace.lost_load_drain / pe_cycles, 6),
        "lost_unfilled": round(trace.lost_unfilled / pe_cycles, 6),
        "a_reads": trace.a_reads,
        "b_reads": trace.b_reads,
        "c_writes": trace.c_writes,
        "psum_reads": trace.psum_reads,
        "buffer_accesses": trace.a_reads + trace.b_reads + trace.c_writes + trace.psum_reads,
        "hops": trace.hops,
        "psum_hops": trace.psum_hops,
    } | {
        f"energy_estimate_{name}": round(relative_energy(trace, costs), 1)
        for name, costs in SCENARIOS.items()
    }


def simulate_all(cases: Collection[Case]) -> dict[Case, Summary]:
    # Longest first, so the pool does not end up waiting on one late, slow case.
    ordered = sorted(cases, key=lambda c: c.m * c.k * c.n / (c.rows * c.cols), reverse=True)
    workers = min(len(ordered), max(1, (os.cpu_count() or 1) - 2))
    with ProcessPoolExecutor(workers) as pool:
        return dict(zip(ordered, pool.map(summarize, ordered), strict=True))


def write_csv(path: Path, cases: Sequence[Case], data: Mapping[Case, Summary]) -> None:
    with path.open("w", encoding="utf-8", newline="") as file:
        writer = csv.writer(file, lineterminator="\n")
        writer.writerow([*Case._fields, *data[cases[0]]])
        for case in cases:
            settings = [case.dataflow.value, case.overlap.value]
            writer.writerow([case.rows, case.cols, *settings, *case[4:], *data[case].values()])


def experiments() -> dict[str, list[Case]]:
    """Cases for each results/<name>.csv, in the order of the Phase 4 list in PLAN.md."""
    # Powers of two, then sizes around the crossover and just past a full 32-row fold.
    batches = sorted({2**i for i in range(12)} | {513, 641, 960, 992, 1056, 1088})
    # (rows, cols, M, K, N)
    shapes: dict[str, list[tuple[int, int, int, int, int]]] = {
        "crossover": [(8, 8, m, k, 8) for m in range(1, 33) for k in range(1, 33)],
        "array_size": [(size, size, 128, 128, 128) for size in (4, 8, 16, 32, 64)],
        "array_shape": [(rows, 256 // rows, 128, 128, 128) for rows in (4, 8, 16, 32, 64)],
        "edge_waste": [(8, 8, 64, 32, n) for n in range(1, 33)],
        "batch_size": [(32, 32, m, 784, 128) for m in batches],
        "traffic": [(8, 8, m, k, 8) for m in range(8, 129, 8) for k in range(8, 129, 8)],
        "energy": [
            (8, 8, *workload)
            for workload in ((256, 8, 64), (256, 32, 64), (64, 64, 64), (32, 256, 64))
        ],
    }
    return {
        name: [
            Case(rows, cols, dataflow, overlap, m, k, n)
            for overlap in Overlap
            for rows, cols, m, k, n in points
            for dataflow in Dataflow
        ]
        for name, points in shapes.items()
    }


def sweep(results: Path) -> None:
    # Imported here so the worker processes do not each load matplotlib.
    from systolic.figures import draw_all

    results.mkdir(exist_ok=True)
    plan = experiments()
    data = simulate_all({case for cases in plan.values() for case in cases})
    for name, cases in plan.items():
        write_csv(results / f"{name}.csv", cases, data)
    draw_all(results, plan, data)
