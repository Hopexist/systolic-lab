from dataclasses import FrozenInstanceError
from typing import Any

import pytest

from systolic.config import ArrayConfig, Dataflow, Overlap


def test_holds_shape_and_dataflow_and_defaults_to_no_overlap() -> None:
    config = ArrayConfig(rows=4, cols=8, dataflow=Dataflow.WS)

    assert (config.rows, config.cols, config.dataflow) == (4, 8, Dataflow.WS)
    assert config.overlap is Overlap.NONE


def test_accepts_single_pe_array() -> None:
    config = ArrayConfig(rows=1, cols=1, dataflow=Dataflow.OS)

    assert (config.rows, config.cols) == (1, 1)


@pytest.mark.parametrize("field", ["rows", "cols"])
@pytest.mark.parametrize("size", [0, -1])
def test_rejects_non_positive_size(field: str, size: int) -> None:
    kwargs: dict[str, Any] = {"rows": 4, "cols": 4, "dataflow": Dataflow.OS, field: size}

    with pytest.raises(ValueError, match=field):
        ArrayConfig(**kwargs)


@pytest.mark.parametrize("field", ["rows", "cols"])
@pytest.mark.parametrize("size", [2.0, "4", True])
def test_rejects_non_integer_size(field: str, size: object) -> None:
    kwargs: dict[str, Any] = {"rows": 4, "cols": 4, "dataflow": Dataflow.OS, field: size}

    with pytest.raises(TypeError, match=field):
        ArrayConfig(**kwargs)


@pytest.mark.parametrize("field", ["dataflow", "overlap"])
def test_rejects_plain_string_for_enum_field(field: str) -> None:
    kwargs: dict[str, Any] = {"rows": 4, "cols": 4, "dataflow": Dataflow.OS, field: "ws"}

    with pytest.raises(TypeError, match=field):
        ArrayConfig(**kwargs)


def test_is_immutable() -> None:
    config = ArrayConfig(rows=4, cols=4, dataflow=Dataflow.OS)

    with pytest.raises(FrozenInstanceError):
        config.rows = 8  # type: ignore[misc]
