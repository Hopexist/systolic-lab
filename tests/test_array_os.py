import numpy as np
import pytest

from systolic.array_os import OSArray
from systolic.config import ArrayConfig, Dataflow
from systolic.trace import Trace

RNG = np.random.default_rng(0)


def run_fold(
    a: np.ndarray, b: np.ndarray, rows: int, cols: int
) -> tuple[np.ndarray, Trace, list[dict[str, np.ndarray]]]:
    frames: list[dict[str, np.ndarray]] = []
    trace = Trace(on_cycle=lambda regs: frames.append({k: v.data for k, v in regs.items()}))
    out = np.zeros((a.shape[0], b.shape[1]), dtype=np.int32)
    OSArray(ArrayConfig(rows, cols, Dataflow.OS), trace).fold(a, b, out)
    return out, trace, frames


def test_2x2_register_states_match_hand_calculation() -> None:
    a = np.array([[1, 2], [3, 4]], dtype=np.int8)
    b = np.array([[5, 6], [7, 8]], dtype=np.int8)

    out, trace, frames = run_fold(a, b, 2, 2)

    assert [f["acc"].tolist() for f in frames] == [
        [[5, 0], [0, 0]],
        [[19, 6], [15, 0]],
        [[19, 22], [43, 18]],
        [[19, 22], [43, 50]],
        [[0, 0], [19, 22]],
        [[0, 0], [0, 0]],
    ]
    assert frames[0]["a"].tolist() == [[1, 0], [0, 0]]
    assert frames[1]["a"].tolist() == [[2, 1], [3, 0]]
    assert frames[1]["b"].tolist() == [[7, 6], [5, 0]]
    assert trace.busy == [1, 3, 3, 1, 0, 0]
    assert trace.phases == ["compute"] * 4 + ["drain"] * 2
    # A: 4 values x 2 columns, B: 4 values x 2 rows, drain: the top row moves down once.
    assert (trace.hops, trace.psum_hops) == (8 + 8, 2)
    assert out.tolist() == [[19, 22], [43, 50]]


@pytest.mark.parametrize("rows,cols", [(1, 1), (1, 5), (5, 1), (4, 4), (3, 6)])
def test_random_tiles_match_numpy(rows: int, cols: int) -> None:
    for _ in range(20):
        m, k, n = RNG.integers(1, rows + 1), RNG.integers(1, 9), RNG.integers(1, cols + 1)
        a = RNG.integers(-128, 128, (m, k), dtype=np.int8)
        b = RNG.integers(-128, 128, (k, n), dtype=np.int8)

        out, trace, _ = run_fold(a, b, rows, cols)

        assert np.array_equal(out, a.astype(np.int64) @ b.astype(np.int64))
        assert trace.macs == m * k * n
        assert trace.cycles == 2 * rows + cols + k - 2


def test_int8_extremes_do_not_wrap() -> None:
    a = np.full((2, 50), -128, dtype=np.int8)
    b = np.full((50, 2), -128, dtype=np.int8)
    b[:, 1] = 127

    out, _, _ = run_fold(a, b, 2, 2)

    assert out.tolist() == [[819200, -812800]] * 2


def test_valid_zeros_are_macs_and_padding_is_not() -> None:
    zeros = np.zeros((2, 2), dtype=np.int8)

    _, trace, _ = run_fold(zeros, zeros, 4, 4)

    assert trace.macs == 8


def test_operands_have_left_the_array_when_drain_starts() -> None:
    ones = np.ones((2, 2), dtype=np.int8)

    _, trace, frames = run_fold(ones, ones, 2, 2)

    first_drain = frames[trace.phases.index("drain")]
    assert not first_drain["a"].any()
    assert not first_drain["b"].any()
