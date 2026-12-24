"""Registers and one-cycle updates for the whole PE grid.

Every function returns new arrays built from the current ones, so a caller that computes all
next-state values before assigning any of them gets two-phase clocking.
"""

from typing import NamedTuple, TypeVar

import numpy as np
from numpy.typing import NDArray

Int8Matrix = NDArray[np.int8]
Int32Matrix = NDArray[np.int32]
BoolArray = NDArray[np.bool_]
T = TypeVar("T", bound=np.generic)


class Bus(NamedTuple):
    """Values with the valid bits that travel beside them."""

    data: Int32Matrix
    valid: BoolArray


class Feed(NamedTuple):
    """Skewed edge input, indexed [cycle, lane]. `slot` marks real time slots, padding included."""

    data: Int32Matrix
    valid: BoolArray
    slot: BoolArray

    def at(self, cycle: int) -> tuple[Bus, BoolArray]:
        if cycle < len(self.slot):
            return Bus(self.data[cycle], self.valid[cycle]), self.slot[cycle]
        lanes = self.slot.shape[1]
        return empty_bus(lanes), np.zeros(lanes, dtype=np.bool_)


def empty_bus(*shape: int) -> Bus:
    return Bus(np.zeros(shape, dtype=np.int32), np.zeros(shape, dtype=np.bool_))


def skew(stream: Int8Matrix | Int32Matrix, lanes: int) -> Feed:
    """Delay lane i by i cycles, so operands that belong together meet inside the array.

    `stream` is indexed [step, lane]. Lanes it does not cover carry slots without valid data.
    """
    steps, used = stream.shape
    shape = (steps + lanes - 1, lanes)
    feed = Feed(np.zeros(shape, np.int32), np.zeros(shape, np.bool_), np.zeros(shape, np.bool_))
    for lane in range(lanes):
        feed.slot[lane : lane + steps, lane] = True
        if lane < used:
            feed.data[lane : lane + steps, lane] = stream[:, lane]
            feed.valid[lane : lane + steps, lane] = True
    return feed


def from_left(edge: NDArray[T], regs: NDArray[T]) -> NDArray[T]:
    """What each PE sees on its west wire: the edge, or its left neighbour's current register."""
    return np.concatenate((edge[:, None], regs[:, :-1]), axis=1)


def from_top(edge: NDArray[T], regs: NDArray[T]) -> NDArray[T]:
    """What each PE sees on its north wire: the edge, or the current register of the PE above."""
    return np.concatenate((edge[None, :], regs[:-1]), axis=0)


def bus_from_left(edge: Bus, regs: Bus) -> Bus:
    return Bus(from_left(edge.data, regs.data), from_left(edge.valid, regs.valid))


def bus_from_top(edge: Bus, regs: Bus) -> Bus:
    return Bus(from_top(edge.data, regs.data), from_top(edge.valid, regs.valid))
