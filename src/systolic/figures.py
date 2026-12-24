"""Figures for the sweep. Every plotted number comes from the simulated cases passed in."""

from collections.abc import Mapping, Sequence
from pathlib import Path

import matplotlib

matplotlib.use("Agg")

import matplotlib.pyplot as plt
import numpy as np
from matplotlib.axes import Axes
from matplotlib.colors import LinearSegmentedColormap
from matplotlib.figure import Figure

from systolic.config import Dataflow, Overlap
from systolic.sweep import SCENARIOS, Case, Summary

Data = Mapping[Case, Summary]

INK, MUTED, GRID = "#191919", "#666666", "#e7e7e7"
COLORS = {Dataflow.OS: "#257de0", Dataflow.WS: "#f47230"}
NAMES = {Dataflow.OS: "Output-stationary", Dataflow.WS: "Weight-stationary"}
PARTS = {
    "useful": ("Useful MACs", "#00b894"),
    "lost_skew": ("Skew", "#6a4ce2"),
    "lost_load_drain": ("Load or drain", "#f2a600"),
    "lost_unfilled": ("Unfilled PEs", "#c2c2c2"),
}
# Blue where OS is lower, orange where WS is lower, grey at a tie.
RATIO_MAP = LinearSegmentedColormap.from_list("ratio", ["#1757ac", "#efefef", "#c04a10"])

plt.rcParams.update(
    {
        "font.size": 10,
        "text.color": INK,
        "axes.labelcolor": MUTED,
        "axes.edgecolor": "#c2c2c2",
        "axes.spines.top": False,
        "axes.spines.right": False,
        "axes.axisbelow": True,
        "axes.titlesize": 10,
        "grid.color": GRID,
        "xtick.color": MUTED,
        "ytick.color": MUTED,
        "legend.frameon": False,
    }
)


def draw_all(results: Path, plan: Mapping[str, Sequence[Case]], data: Data) -> None:
    for overlap in Overlap:

        def cases(name: str, mode: Overlap = overlap) -> list[Case]:
            return [case for case in plan[name] if case.overlap is mode]

        figures = {
            "crossover": _ratio_map(cases("crossover"), data, "cycles", "Cycles, OS / WS"),
            "array_size": _loss_bars(
                cases("array_size"), data, "Where PE-cycles go as the array grows"
            ),
            "array_shape": _loss_bars(
                cases("array_shape"), data, "Where PE-cycles go for 256 PEs in different shapes"
            ),
            "edge_waste": _utilization_lines(cases("edge_waste"), data, "n", "N (output columns)"),
            "batch_size": _utilization_lines(cases("batch_size"), data, "m", "M (batch size)"),
            "traffic": _ratio_map(
                cases("traffic"), data, "buffer_accesses", "Buffer accesses, OS / WS"
            ),
            "energy": _energy_bars(cases("energy"), data),
        }
        for name, figure in figures.items():
            figure.savefig(
                results / f"{name}_overlap-{overlap.value}.png",
                dpi=130,
                bbox_inches="tight",
                metadata={"Software": None},
            )
            plt.close(figure)


def _title(figure: Figure, text: str, case: Case, detail: str) -> None:
    figure.suptitle(
        f"{text}\n{detail}, simulated, overlap={case.overlap.value}", fontsize=11, y=1.06
    )


def _ratio_map(cases: Sequence[Case], data: Data, metric: str, label: str) -> Figure:
    ms, ks = sorted({c.m for c in cases}), sorted({c.k for c in cases})
    grid = np.empty((len(ms), len(ks)))
    for case in cases:
        if case.dataflow is Dataflow.OS:
            other = case._replace(dataflow=Dataflow.WS)
            ratio = data[case][metric] / data[other][metric]
            grid[ms.index(case.m), ks.index(case.k)] = np.log2(ratio)
    limit = float(np.abs(grid).max()) or 1.0
    step = ms[1] - ms[0]
    edges = (ks[0] - step / 2, ks[-1] + step / 2, ms[0] - step / 2, ms[-1] + step / 2)
    figure, axes = plt.subplots(figsize=(6, 5))
    image = axes.imshow(
        grid, origin="lower", cmap=RATIO_MAP, vmin=-limit, vmax=limit, extent=edges, aspect="equal"
    )
    axes.plot(edges[:2], edges[2:], color=INK, linewidth=1, linestyle="--")
    axes.annotate("M = K", (ks[-1], ms[-1]), (-46, -8), textcoords="offset points", color=INK)
    axes.set(xlabel="K (inner dimension)", ylabel="M (rows of A)")
    bar = figure.colorbar(image, shrink=0.8)
    ticks = np.linspace(-limit, limit, 5)
    bar.set_ticks(ticks.tolist(), labels=[f"{2**t:.2f}x" for t in ticks])
    bar.set_label("blue: OS lower    orange: WS lower")
    first = cases[0]
    _title(figure, label, first, f"{first.rows}x{first.cols} array, N={first.n}")
    return figure


def _loss_bars(cases: Sequence[Case], data: Data, title: str) -> Figure:
    figure, panels = plt.subplots(1, 2, figsize=(9, 3.6), sharey=True)
    for axes, dataflow in zip(panels, Dataflow, strict=True):
        own = [case for case in cases if case.dataflow is dataflow]
        base = np.zeros(len(own))
        for part, (name, color) in PARTS.items():
            share = np.array([100 * data[case][part] for case in own])
            axes.bar(range(len(own)), share, 0.62, base, color=color, label=name, edgecolor="white")
            base += share
        for x, case in enumerate(own):
            useful = 100 * data[case]["useful"]
            axes.text(x, 101.5, f"{useful:.0f}% useful", ha="center", color=MUTED, fontsize=8)
        axes.set_xticks(range(len(own)), [f"{case.rows}x{case.cols}" for case in own])
        axes.set(title=NAMES[dataflow], xlabel="Array, rows x cols", ylim=(0, 108))
    panels[0].set_ylabel("Share of PE-cycles (%)")
    handles, labels = panels[0].get_legend_handles_labels()
    figure.legend(handles, labels, loc="lower center", ncol=4, bbox_to_anchor=(0.5, -0.12))
    first = cases[0]
    _title(figure, title, first, f"M={first.m}, K={first.k}, N={first.n}")
    return figure


def _utilization_lines(cases: Sequence[Case], data: Data, axis: str, label: str) -> Figure:
    figure, axes = plt.subplots(figsize=(7, 3.6))
    for dataflow in Dataflow:
        own = [case for case in cases if case.dataflow is dataflow]
        x = [getattr(case, axis) for case in own]
        y = [100 * data[case]["useful"] for case in own]
        style = "-" if dataflow is Dataflow.OS else "--"
        axes.plot(x, y, style, color=COLORS[dataflow], linewidth=2, label=NAMES[dataflow])
        if axis == "m":
            axes.plot(x, y, ".", color=COLORS[dataflow], markersize=5)
    first = cases[0]
    if axis == "m":
        axes.set_xscale("log", base=2)
        ticks = sorted({case.m for case in cases if case.m.bit_count() == 1})
        axes.set_xticks(ticks, [str(tick) for tick in ticks])
        fixed = f"K={first.k}, N={first.n}"
    else:
        axes.set_xticks(range(0, max(case.n for case in cases) + 1, first.cols))
        fixed = f"M={first.m}, K={first.k}"
    axes.set(xlabel=label, ylabel="PE utilization (%)", ylim=(0, 100))
    axes.grid(axis="y")
    axes.legend(loc="lower right")
    _title(figure, "PE utilization", first, f"{first.rows}x{first.cols} array, {fixed}")
    return figure


def _energy_bars(cases: Sequence[Case], data: Data) -> Figure:
    figure, panels = plt.subplots(1, len(SCENARIOS), figsize=(12, 3.6))
    for axes, (scenario, costs) in zip(panels, SCENARIOS.items(), strict=True):
        _energy_panel(axes, cases, data, scenario)
        axes.set_title(
            f"{scenario.replace('_', ' ')}\nhop {costs.hop:g}, buffer {costs.buffer:g}, "
            f"partial sums x{costs.psum_scale:g}"
        )
    panels[0].set_ylabel("Estimated energy per MAC\n(1 = the MAC itself)")
    handles, labels = panels[0].get_legend_handles_labels()
    figure.legend(handles, labels, loc="lower center", ncol=2, bbox_to_anchor=(0.5, -0.2))
    first = cases[0]
    _title(
        figure,
        "Relative energy ESTIMATE under four cost assumptions, not measured power",
        first,
        f"{first.rows}x{first.cols} array",
    )
    figure.subplots_adjust(top=0.8)
    return figure


def _energy_panel(axes: Axes, cases: Sequence[Case], data: Data, scenario: str) -> None:
    for offset, dataflow in zip((-0.2, 0.2), Dataflow, strict=True):
        own = [case for case in cases if case.dataflow is dataflow]
        per_mac = [
            data[case][f"energy_estimate_{scenario}"] / (case.m * case.k * case.n) for case in own
        ]
        x = np.arange(len(own)) + offset
        axes.bar(x, per_mac, 0.36, color=COLORS[dataflow], label=NAMES[dataflow])
        axes.set_xticks(
            range(len(own)), [f"{case.m},{case.k},{case.n}" for case in own], rotation=30
        )
    axes.set_xlabel("M,K,N")
    axes.grid(axis="y")
