import csv
from pathlib import Path

import pytest

from systolic.config import Dataflow, Overlap
from systolic.sweep import Case, simulate_all, summarize, write_csv

RESULTS = Path(__file__).parent.parent / "results"
LOSSES = ["useful", "lost_skew", "lost_load_drain", "lost_unfilled"]


def test_csv_row_describes_the_case_and_accounts_for_every_pe_cycle(tmp_path: Path) -> None:
    case = Case(4, 4, Dataflow.WS, Overlap.NONE, 5, 7, 6)

    write_csv(tmp_path / "one.csv", [case], simulate_all({case}))

    with (tmp_path / "one.csv").open(encoding="utf-8", newline="") as file:
        (row,) = csv.DictReader(file)
    assert (row["dataflow"], row["overlap"], row["m"], row["cycles"]) == ("ws", "none", "5", "60")
    assert sum(float(row[name]) for name in LOSSES) == pytest.approx(1, abs=1e-5)


@pytest.mark.parametrize("path", sorted(RESULTS.glob("*.csv")), ids=lambda path: path.stem)
def test_committed_results_can_be_simulated_again(path: Path) -> None:
    with path.open(encoding="utf-8", newline="") as file:
        rows = list(csv.DictReader(file))
    # A spread of rows, skipping the few that take seconds each.
    quick = [row for row in rows if int(row["cycles"]) < 20_000]
    assert quick
    for row in quick[:: max(1, len(quick) // 12)]:
        shape = (int(row[name]) for name in ("m", "k", "n"))
        dataflow, overlap = Dataflow(row["dataflow"]), Overlap(row["overlap"])
        case = Case(int(row["rows"]), int(row["cols"]), dataflow, overlap, *shape)
        fresh = {name: str(value) for name, value in summarize(case).items()}
        assert {name: row[name] for name in fresh} == fresh
