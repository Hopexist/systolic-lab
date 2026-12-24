"""Relative energy ESTIMATE from configurable per-event costs. This is not measured power."""

from dataclasses import dataclass, fields

from systolic.trace import Trace


@dataclass(frozen=True)
class EnergyCosts:
    """Cost per event, relative to one MAC.

    Defaults are read from Fig. 22 of Sze et al., "Efficient Processing of Deep Neural Networks",
    https://arxiv.org/abs/1703.09039 (v2): 1x for a MAC, 2x to fetch from a neighbouring PE and
    6x from a 100-500 kB buffer. That figure describes a different chip, whose on-chip network is
    more elaborate than a plain register hop, so treat the hop cost as an upper estimate.

    Register use inside a PE is not charged: OS updates an int32 accumulator on every MAC, WS reads
    an int8 weight. Leaving that out favours OS, most of all when partial sums are scaled up.
    """

    mac: float = 1.0
    hop: float = 2.0
    buffer: float = 6.0
    # int32 partial sums are four times as wide as int8 operands; 1.0 charges both the same.
    psum_scale: float = 1.0

    def __post_init__(self) -> None:
        for field in fields(self):
            if getattr(self, field.name) < 0:
                raise ValueError(f"{field.name} cost must not be negative")


def relative_energy(trace: Trace, costs: EnergyCosts) -> float:
    operands = costs.hop * trace.hops + costs.buffer * (trace.a_reads + trace.b_reads)
    psums = costs.hop * trace.psum_hops + costs.buffer * (trace.c_writes + trace.psum_reads)
    return costs.mac * trace.macs + operands + costs.psum_scale * psums
