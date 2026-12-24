"""Run SCALE-Sim 3.0.0 on golden cases and write its cycle counts beside ours.

This needs its own virtual environment, because SCALE-Sim is not a dependency of this project:

    python -m venv ../scalesim-venv
    ../scalesim-venv/Scripts/python -m pip install scalesim==3.0.0 numpy==2.2.6
    ../scalesim-venv/Scripts/python results/scale_sim/compare.py

On Linux and macOS use bin/python. SCALE-Sim 3.0.0 fails on NumPy 2.5, hence the pin.

Our counts are read from the golden files that the test suite checks, never recomputed here.
"""

import csv
import json
import tempfile
from pathlib import Path

from scalesim.scale_sim import scalesim

HERE = Path(__file__).resolve().parent
GOLDEN = HERE.parents[1] / "web" / "tests" / "golden"

# Array -> (M, K, N) golden cases. 3x2 is not square, so rows and columns cannot be confused.
CASES = {
    (4, 4): [(4, 4, 4), (16, 4, 4), (4, 16, 4), (5, 7, 6)],
    (8, 8): [(64, 64, 64), (256, 32, 64), (32, 256, 64)],
    (3, 2): [(5, 300, 3)],
}

# InterfaceBandwidth = CALC reports the bandwidth a layer needs instead of stalling for it. That,
# and buffers larger than any case, is our assumption that buffers always keep up.
CONFIG = """\
[general]
run_name = {name}

[architecture_presets]
ArrayHeight = {rows}
ArrayWidth = {cols}
IfmapSramSzkB = 1024
FilterSramSzkB = 1024
OfmapSramSzkB = 1024
IfmapOffset = 0
FilterOffset = 10000000
OfmapOffset = 20000000
Dataflow = {dataflow}
Bandwidth = 10
ReadRequestBuffer = 512
WriteRequestBuffer = 512

[layout]
IfmapCustomLayout = False
FilterCustomLayout = False
IfmapSRAMBankBandwidth = 10
IfmapSRAMBankNum = 10
IfmapSRAMBankPort = 2
FilterSRAMBankBandwidth = 10
FilterSRAMBankNum = 10
FilterSRAMBankPort = 2

[sparsity]
SparsitySupport = false
SparseRep = ellpack_block
OptimizedMapping = false
BlockSize = 8
RandomNumberGeneratorSeed = 40

[run_presets]
InterfaceBandwidth = CALC
UseRamulatorTrace = False
"""


def run_scale_sim(
    rows: int, cols: int, dataflow: str, cases: list[tuple[int, int, int]]
) -> list[dict[str, str]]:
    """Write SCALE-Sim's input files, run it, and return its compute report, one row per case."""
    name = f"{rows}x{cols}_{dataflow}"
    config = HERE / f"{name}.cfg"
    config.write_text(
        CONFIG.format(name=name, rows=rows, cols=cols, dataflow=dataflow), "utf-8", newline="\n"
    )
    # SCALE-Sim's matrix files list M, N, K in that order.
    layers = [f"m{m}_k{k}_n{n}, {m}, {n}, {k},\n" for m, k, n in cases]
    topology = HERE / f"{rows}x{cols}_layers.csv"
    topology.write_text("Layer, M, N, K,\n" + "".join(layers), "utf-8", newline="\n")
    with tempfile.TemporaryDirectory() as output:
        scalesim(
            save_disk_space=True,
            verbose=False,
            config=str(config),
            topology=str(topology),
            # Unused with custom layouts off, but SCALE-Sim insists on a readable file.
            layout=str(topology),
            input_type_gemm=True,
        ).run_scale(top_path=output)
        with (Path(output) / name / "COMPUTE_REPORT.csv").open() as report:
            return list(csv.DictReader(report, skipinitialspace=True))


def main() -> None:
    lines = []
    for (rows, cols), cases in CASES.items():
        for dataflow in ("os", "ws"):
            reports = run_scale_sim(rows, cols, dataflow, cases)
            for (m, k, n), report in zip(cases, reports, strict=True):
                golden = json.loads((GOLDEN / f"{rows}x{cols}_m{m}_k{k}_n{n}.json").read_text())
                ours = {
                    run["overlap"]: run["counters"]["cycles"]
                    for run in golden["runs"]
                    if run["dataflow"] == dataflow
                }
                held = m if dataflow == "os" else k
                folds = -(-held // rows) * -(-n // cols)
                # It reports the number of the last cycle, counting from 0.
                scale_sim = int(float(report["Total Cycles"])) + 1
                # Its OS folds have no drain phase. Its WS folds do include the weight load.
                missing_drain = folds * rows if dataflow == "os" else 0
                lines.append(
                    {
                        "dataflow": dataflow,
                        "rows": rows,
                        "cols": cols,
                        "m": m,
                        "k": k,
                        "n": n,
                        "folds": folds,
                        "scale_sim_reported": scale_sim - 1,
                        "scale_sim_cycles": scale_sim,
                        "scale_sim_stalls": int(float(report["Stall Cycles"])),
                        "missing_drain": missing_drain,
                        "ours_overlap_none": ours["none"],
                        "unexplained": ours["none"] - scale_sim - missing_drain,
                        "ours_overlap_shadow": ours["shadow"],
                    }
                )
    with (HERE / "comparison.csv").open("w", newline="", encoding="utf-8") as file:
        writer = csv.DictWriter(file, lines[0].keys(), lineterminator="\n")
        writer.writeheader()
        writer.writerows(lines)


if __name__ == "__main__":
    main()
