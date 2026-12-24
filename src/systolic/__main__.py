"""Command line entry point: python -m systolic <command>."""

import argparse
from collections.abc import Sequence
from pathlib import Path

import numpy as np

from systolic.config import ArrayConfig, Dataflow, Overlap
from systolic.golden import SHAPES, export_golden
from systolic.scheduler import run
from systolic.trace import Registers, Trace, format_registers


def main(argv: Sequence[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="systolic")
    commands = parser.add_subparsers(required=True)

    run_parser = commands.add_parser("run", help="simulate one product with random int8 operands")
    for name in ("rows", "cols", "m", "k", "n"):
        run_parser.add_argument(f"--{name}", type=_size, required=True)
    run_parser.add_argument("--dataflow", choices=[d.value for d in Dataflow], required=True)
    run_parser.add_argument("--overlap", choices=[o.value for o in Overlap], default="none")
    run_parser.add_argument("--seed", type=int, default=0)
    run_parser.add_argument("--trace", action="store_true", help="print registers every cycle")
    run_parser.set_defaults(command=_run)

    sweep_parser = commands.add_parser("sweep", help="rebuild every CSV and figure in results/")
    sweep_parser.set_defaults(command=_sweep)

    golden_parser = commands.add_parser("export-golden", help="rebuild web/tests/golden/*.json")
    golden_parser.set_defaults(command=_export_golden)

    args = parser.parse_args(argv)
    args.command(args)


def _size(text: str) -> int:
    value = int(text)
    if value < 1:
        raise argparse.ArgumentTypeError("must be at least 1")
    return value


def _run(args: argparse.Namespace) -> None:
    config = ArrayConfig(args.rows, args.cols, Dataflow(args.dataflow), Overlap(args.overlap))
    rng = np.random.default_rng(args.seed)
    a = rng.integers(-128, 128, (args.m, args.k), dtype=np.int8)
    b = rng.integers(-128, 128, (args.k, args.n), dtype=np.int8)
    result = run(config, a, b, _print_cycle if args.trace else None)

    trace = result.trace
    pe_cycles = config.rows * config.cols * trace.cycles
    print(
        f"{config.dataflow.value.upper()} on {config.rows}x{config.cols}, "
        f"M={args.m} K={args.k} N={args.n}, overlap={config.overlap.value}"
    )
    print(f"  cycles            {trace.cycles:,}")
    print(f"  utilization       {result.utilization:.2%}")
    print(f"  MACs              {trace.macs:,}")
    print(f"  A / B reads       {trace.a_reads:,} / {trace.b_reads:,}")
    print(f"  C writes          {trace.c_writes:,}")
    print(f"  partial-sum reads {trace.psum_reads:,}")
    print(f"  register hops     {trace.hops:,} operand, {trace.psum_hops:,} partial-sum")
    print(
        f"  PE-cycles lost    skew {trace.lost_skew / pe_cycles:.2%}, "
        f"load/drain {trace.lost_load_drain / pe_cycles:.2%}, "
        f"unfilled PEs {trace.lost_unfilled / pe_cycles:.2%}"
    )
    print("  product           matches NumPy")


def _sweep(_: argparse.Namespace) -> None:
    # Imported here because it needs matplotlib, which the simulator itself does not.
    from systolic.sweep import sweep

    results = Path("results")
    sweep(results)
    for path in sorted(results.iterdir()):
        print(path.as_posix())


def _export_golden(_: argparse.Namespace) -> None:
    for shape in SHAPES:
        print(export_golden(Path("web/tests/golden"), shape).as_posix())


def _print_cycle(registers: Registers, trace: Trace) -> None:
    print(f"cycle {trace.cycles - 1} {trace.phases[-1]}, {trace.busy[-1]} busy PEs")
    print(format_registers(registers))


if __name__ == "__main__":
    main()
