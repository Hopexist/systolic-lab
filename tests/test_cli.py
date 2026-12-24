import pytest

from systolic.__main__ import main

RUN = ["run", "--rows", "4", "--cols", "4", "--m", "5", "--k", "7", "--n", "6", "--dataflow", "ws"]


def test_run_reports_cycles_with_the_timing_mode(capsys: pytest.CaptureFixture[str]) -> None:
    main(RUN)

    out = capsys.readouterr().out
    assert "overlap=none" in out
    assert "60" in out
    assert "21.88%" in out


def test_run_can_print_registers_every_cycle(capsys: pytest.CaptureFixture[str]) -> None:
    main(
        [
            "run",
            "--rows",
            "2",
            "--cols",
            "2",
            "--m",
            "2",
            "--k",
            "2",
            "--n",
            "2",
            "--dataflow",
            "os",
            "--trace",
        ]
    )

    out = capsys.readouterr().out
    assert "cycle 5 drain" in out


def test_run_rejects_a_zero_dimension(capsys: pytest.CaptureFixture[str]) -> None:
    with pytest.raises(SystemExit):
        main([*RUN, "--m", "0"])

    assert "at least 1" in capsys.readouterr().err


def test_run_can_overlap_folds(capsys: pytest.CaptureFixture[str]) -> None:
    main([*RUN, "--overlap", "shadow"])

    assert "overlap=shadow" in capsys.readouterr().out
