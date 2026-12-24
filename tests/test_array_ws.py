import numpy as np
import pytest

from systolic.array_ws import WSArray
from systolic.config import ArrayConfig, Dataflow
from systolic.trace import Trace

RNG = np.random.default_rng(1)


def run_fold(
    a: np.ndarray, b: np.ndarray, rows: int, cols: int, earlier: np.ndarray | None = None
) -> tuple[np.ndarray, Trace, list[dict[str, np.ndarray]]]:
    frames: list[dict[str, np.ndarray]] = []
    trace = Trace(on_cycle=lambda regs: frames.append({k: v.data for k, v in regs.items()}))
    out = np.zeros((a.shape[0], b.shape[1]), dtype=np.int32) if earlier is None else earlier.copy()
    array = WSArray(ArrayConfig(rows, cols, Dataflow.WS), trace)
    array.fold(a, b, out, accumulate=earlier is not None)
    return out, trace, frames


def test_2x2_register_states_match_hand_calculation() -> None:
    a = np.array([[1, 2], [3, 4]], dtype=np.int8)
    b = np.array([[5, 6], [7, 8]], dtype=np.int8)

    out, trace, frames = run_fold(a, b, 2, 2)

    assert [f["weight"].tolist() for f in frames] == [
        [[7, 8], [0, 0]],
        *[[[5, 6], [7, 8]]] * 5,
    ]
    assert [f["psum"].tolist() for f in frames[2:]] == [
        [[5, 0], [0, 0]],
        [[15, 6], [19, 0]],
        [[0, 18], [43, 22]],
        [[0, 0], [0, 50]],
    ]
    assert trace.busy == [0, 0, 1, 3, 3, 1]
    assert trace.phases == ["load"] * 2 + ["compute"] * 4
    # Load: row 0 latches one weight per column, row 1 two. A: 4 x 2 columns. Psums: 4 x 2 rows.
    assert (trace.hops, trace.psum_hops) == (6 + 8, 8)
    assert out.tolist() == [[19, 22], [43, 50]]


@pytest.mark.parametrize("rows,cols", [(1, 1), (1, 5), (5, 1), (4, 4), (3, 6)])
def test_random_tiles_match_numpy(rows: int, cols: int) -> None:
    for _ in range(20):
        m, k, n = RNG.integers(1, 9), RNG.integers(1, rows + 1), RNG.integers(1, cols + 1)
        a = RNG.integers(-128, 128, (m, k), dtype=np.int8)
        b = RNG.integers(-128, 128, (k, n), dtype=np.int8)

        out, trace, _ = run_fold(a, b, rows, cols)

        assert np.array_equal(out, a.astype(np.int64) @ b.astype(np.int64))
        assert trace.macs == m * k * n
        assert trace.cycles == 2 * rows + cols + m - 2
        assert trace.psum_reads == 0


def test_adds_to_partial_sums_from_an_earlier_fold() -> None:
    a = np.array([[1, 2], [3, 4], [5, 6]], dtype=np.int8)
    b = np.array([[5, 6], [7, 8]], dtype=np.int8)
    earlier = np.array([[100, 200], [300, 400], [500, 600]], dtype=np.int32)

    out, trace, _ = run_fold(a, b, 3, 3, earlier)

    assert out.tolist() == [[119, 222], [343, 450], [567, 678]]
    assert trace.psum_reads == trace.c_writes == 6


def test_int8_extremes_do_not_wrap() -> None:
    a = np.full((3, 50), -128, dtype=np.int8)
    b = np.full((50, 2), -128, dtype=np.int8)
    b[:, 1] = 127

    out, _, _ = run_fold(a, b, 50, 2)

    assert out.tolist() == [[819200, -812800]] * 3


def test_valid_zeros_are_macs_and_padding_is_not() -> None:
    zeros = np.zeros((2, 2), dtype=np.int8)

    _, trace, _ = run_fold(zeros, zeros, 4, 4)

    assert trace.macs == 8
