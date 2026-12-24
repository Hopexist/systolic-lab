import pytest

from systolic.energy import EnergyCosts, relative_energy
from systolic.trace import Trace

TRACE = Trace(macs=100, hops=10, psum_hops=5, a_reads=1, b_reads=2, c_writes=3, psum_reads=4)


def test_default_costs_weight_each_event() -> None:
    # 100 MACs x 1 + 15 hops x 2 + 10 buffer accesses x 6
    assert relative_energy(TRACE, EnergyCosts()) == 100 + 30 + 60


def test_wide_partial_sums_cost_more_per_hop_and_access() -> None:
    # Partial sums: 5 hops x 2 x 4 + 7 accesses x 6 x 4. Operands: 10 x 2 + 3 x 6.
    assert relative_energy(TRACE, EnergyCosts(psum_scale=4)) == 100 + 40 + 168 + 20 + 18


def test_rejects_negative_costs() -> None:
    with pytest.raises(ValueError, match="hop"):
        EnergyCosts(hop=-1)
