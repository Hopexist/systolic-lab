from pathlib import Path

import pytest

from systolic.golden import SHAPES, export_golden

COMMITTED = Path(__file__).parent.parent / "web" / "tests" / "golden"


@pytest.mark.parametrize("shape", SHAPES, ids=str)
def test_golden_json_is_up_to_date(shape: tuple[int, int, int, int, int], tmp_path: Path) -> None:
    path = export_golden(tmp_path, shape)

    assert path.read_text("utf-8") == (COMMITTED / path.name).read_text("utf-8")


def test_no_stale_golden_files() -> None:
    assert len(list(COMMITTED.glob("*.json"))) == len(SHAPES)
