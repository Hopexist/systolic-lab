from dataclasses import dataclass
from enum import Enum


class Dataflow(Enum):
    OS = "os"
    WS = "ws"


class Overlap(Enum):
    """What the array does while weights load or results drain."""

    NONE = "none"  # nothing else
    SHADOW = "shadow"  # computes; a second register per PE holds the moving values


@dataclass(frozen=True)
class ArrayConfig:
    rows: int
    cols: int
    dataflow: Dataflow
    overlap: Overlap = Overlap.NONE

    def __post_init__(self) -> None:
        for name, size in (("rows", self.rows), ("cols", self.cols)):
            # bool is an int subclass, so isinstance would accept True as a size of 1.
            if type(size) is not int:
                raise TypeError(f"{name} must be an int, got {size!r}")
            if size < 1:
                raise ValueError(f"{name} must be at least 1, got {size}")
        if not isinstance(self.dataflow, Dataflow):
            raise TypeError(f"dataflow must be a Dataflow, got {self.dataflow!r}")
        if not isinstance(self.overlap, Overlap):
            raise TypeError(f"overlap must be an Overlap, got {self.overlap!r}")
