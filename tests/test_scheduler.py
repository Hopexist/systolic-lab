import re
from dataclasses import asdict
from pathlib import Path

import numpy as np
import pytest

import systolic
from systolic.analytical import estimate
from systolic.array_os import OSArray
from systolic.config import ArrayConfig, Dataflow
from systolic.scheduler import ProductMismatchError, Result, run

GOLDEN = [
    # rows, cols, (M, K, N), OS cycles, OS util %, WS cycles, WS util %   (overlap=none)
    (2, 2, (2, 2, 2), 6, 33.33, 6, 33.33),
    (4, 4, (4, 4, 4), 14, 28.57, 14, 28.57),
    (4, 4, (16, 4, 4), 56, 28.57, 26, 61.54),
    (4, 4, (4, 16, 4), 26, 61.54, 56, 28.57),
    (4, 4, (5, 7, 6), 68, 19.30, 60, 21.88),
    (8, 8, (64, 64, 64), 5504, 74.42, 5504, 74.42),
    (8, 8, (256, 32, 64), 13824, 59.26, 8896, 92.09),
    (8, 8, (32, 256, 64), 8896, 92.09, 13824, 59.26),
]


def simulate(config: ArrayConfig, m: int, k: int, n: int, seed: int = 0) -> Result:
    rng = np.random.default_rng(seed)
    a = rng.integers(-128, 128, (m, k), dtype=np.int8)
    b = rng.integers(-128, 128, (k, n), dtype=np.int8)
    return run(config, a, b)


def assert_matches_closed_forms(result: Result, m: int, k: int, n: int) -> None:
    expected = asdict(estimate(result.config, m, k, n))
    simulated = {name: getattr(result.trace, name) for name in expected}
    assert simulated == expected, (result.config, m, k, n)


@pytest.mark.parametrize("rows,cols,shape,os_cycles,os_util,ws_cycles,ws_util", GOLDEN)
def test_golden_cycles_and_utilization(
    rows: int,
    cols: int,
    shape: tuple[int, int, int],
    os_cycles: int,
    os_util: float,
    ws_cycles: int,
    ws_util: float,
) -> None:
    os_run = simulate(ArrayConfig(rows, cols, Dataflow.OS), *shape)
    ws_run = simulate(ArrayConfig(rows, cols, Dataflow.WS), *shape)

    assert (os_run.trace.cycles, round(100 * os_run.utilization, 2)) == (os_cycles, os_util)
    assert (ws_run.trace.cycles, round(100 * ws_run.utilization, 2)) == (ws_cycles, ws_util)


@pytest.mark.parametrize(
    "dataflow,accesses", [(Dataflow.OS, (70, 84, 30, 0)), (Dataflow.WS, (70, 42, 60, 30))]
)
def test_golden_buffer_accesses(dataflow: Dataflow, accesses: tuple[int, ...]) -> None:
    trace = simulate(ArrayConfig(4, 4, dataflow), 5, 7, 6).trace

    assert (trace.a_reads, trace.b_reads, trace.c_writes, trace.psum_reads) == accesses


@pytest.mark.parametrize("dataflow", Dataflow)
def test_random_shapes_match_closed_forms(dataflow: Dataflow) -> None:
    rng = np.random.default_rng(3)
    for seed in range(1200):
        rows, cols = (int(x) for x in rng.integers(1, 7, 2))
        m, k, n = (int(x) for x in rng.integers(1, 13, 3))
        result = simulate(ArrayConfig(rows, cols, dataflow), m, k, n, seed)

        assert_matches_closed_forms(result, m, k, n)
        assert sum(result.trace.busy) == result.trace.macs


@pytest.mark.parametrize("dataflow", Dataflow)
@pytest.mark.parametrize("rows,cols", [(1, 1), (1, 7), (7, 1)])
def test_thin_arrays_match_closed_forms(dataflow: Dataflow, rows: int, cols: int) -> None:
    for shape in [(1, 1, 1), (1, 9, 5), (9, 1, 5), (9, 5, 1), (8, 9, 10)]:
        assert_matches_closed_forms(simulate(ArrayConfig(rows, cols, dataflow), *shape), *shape)


@pytest.mark.parametrize("dataflow", Dataflow)
def test_losses_and_useful_work_cover_every_pe_cycle(dataflow: Dataflow) -> None:
    trace = simulate(ArrayConfig(4, 3, dataflow), 5, 7, 8).trace

    lost = trace.lost_skew + trace.lost_load_drain + trace.lost_unfilled
    assert trace.macs + lost == 4 * 3 * trace.cycles


@pytest.mark.parametrize("dataflow", Dataflow)
def test_int8_extremes_across_folds(dataflow: Dataflow) -> None:
    a = np.full((5, 300), -128, dtype=np.int8)
    b = np.full((300, 5), -128, dtype=np.int8)
    b[:, ::2] = 127

    product = run(ArrayConfig(3, 2, dataflow), a, b).product

    assert product[0].tolist() == [-4876800, 4915200, -4876800, 4915200, -4876800]


def test_wrong_product_raises_instead_of_returning_numbers(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    real_fold = OSArray.fold

    def broken_fold(self: OSArray, a: np.ndarray, b: np.ndarray, out: np.ndarray) -> None:
        real_fold(self, a, b, out)
        out[0, 0] += 1

    monkeypatch.setattr(OSArray, "fold", broken_fold)

    with pytest.raises(ProductMismatchError):
        simulate(ArrayConfig(2, 2, Dataflow.OS), 2, 2, 2)


@pytest.mark.parametrize(
    "a_shape,b_shape,dtype,error",
    [
        ((2, 3), (2, 3), np.int8, ValueError),
        ((0, 3), (3, 2), np.int8, ValueError),
        ((3,), (3, 2), np.int8, ValueError),
        ((2, 3), (3, 2), np.int32, TypeError),
    ],
)
def test_rejects_operands_the_hardware_cannot_take(
    a_shape: tuple[int, ...], b_shape: tuple[int, ...], dtype: type, error: type[Exception]
) -> None:
    with pytest.raises(error):
        run(ArrayConfig(2, 2, Dataflow.OS), np.ones(a_shape, dtype), np.ones(b_shape, dtype))


def test_simulator_never_uses_the_closed_forms() -> None:
    package = Path(systolic.__file__).parent
    for name in ["config", "pe", "trace", "array_os", "array_ws", "scheduler"]:
        assert not re.search("analytical", (package / f"{name}.py").read_text("utf-8")), name
