# systolic-lab

Cycle-accurate simulator of a TPU-style systolic matrix multiplier. It compares weight-stationary (WS) and output-stationary (OS) dataflows on cycles, PE utilization, buffer traffic and estimated energy.

- **Python** (`src/systolic/`): the reference simulator and all analysis. Source of truth.
- **TypeScript** (`web/`): a port that runs in the browser and animates the array. Static site on GitHub Pages; visitors install nothing.

Read `PLAN.md` before starting work. Do one phase at a time, and stop at each phase's exit check.

## Commands

```bash
python -m pip install -e ".[dev]"          # setup (inside a venv)
python -m pytest -q                        # all Python tests
python -m pytest -q -k golden              # golden cases only
python -m ruff check . && python -m mypy src
python -m systolic run --rows 8 --cols 8 --m 64 --k 64 --n 64 --dataflow ws
python -m systolic sweep                   # rebuild results/
python -m systolic export-golden           # rebuild web/tests/golden/*.json

cd web && npm install
npm run dev        # local site
npm test           # vitest, including parity with Python
npm run build      # must pass before any commit touching web/
```

These are the target commands. If one does not exist yet, the phase that adds it is in `PLAN.md`.

## Conventions (never change these silently)

- Product: `C[M×N] = A[M×K] @ B[K×N]`. A = inputs, B = weights, C = outputs.
- Array: `R` rows × `C` columns. In code use `rows`/`cols` so `C` never means both the output and the column count.
- Data: int8 operands, int32 accumulators.
- Indices are 0-based. Cycle 0 is the first cycle of a fold.

| | Output-stationary | Weight-stationary |
|---|---|---|
| Stays in the PE | partial sum of `C[m][n]` | weight `B[k][n]` |
| Array rows hold | M | K |
| Array columns hold | N | N |
| Streams over time (T) | K | M |
| A moves | left → right | left → right |
| Moves top → bottom | weights | partial sums |
| Phases | compute, then drain | load weights, then compute |
| PE(i,j) does its MAC at | `t = i + j + k` | `t = i + j + m` (after load) |

## Timing model

Default mode is `overlap=none`. Every fold costs the full array latency, even when the tile only partly fills it:

```
cycles_per_fold = 2*rows + cols + T - 2
folds_OS = ceil(M/rows) * ceil(N/cols)      T = K
folds_WS = ceil(K/rows) * ceil(N/cols)      T = M
utilization = M*K*N / (rows * cols * total_cycles)
```

`rows` cycles are the WS weight load or the OS drain. The other `T + rows + cols - 2` are compute, including skew.

Buffer accesses, in elements:

| | OS | WS |
|---|---|---|
| A reads | `M*K*ceil(N/cols)` | `M*K*ceil(N/cols)` |
| B reads | `K*N*ceil(M/rows)` | `K*N` |
| C writes | `M*N` | `M*N*ceil(K/rows)` |
| C partial-sum reads | 0 | `M*N*(ceil(K/rows)-1)` |

## Rules

1. **Simulate, don't calculate.** The simulator counts cycles, MACs and accesses by moving values between registers. It must never call the formulas above. The formulas live in `analytical.py`, and tests check that the two agree.
2. **Two-phase clocking.** Compute every next-state value from current state, then commit all at once. Never let a value cross two PEs in one cycle.
3. **Valid bits travel with data.** A MAC counts only when both operands are valid. A valid operand equal to zero is still a MAC; padding never is.
4. **Correct product first.** Every run is compared with `A @ B` in NumPy. A wrong product fails before any performance number is reported.
5. **Don't edit a golden value to make a test pass.** Find the bug. If the model really changed, update `PLAN.md`, Python and TypeScript in the same commit and say why.
6. **Python leads.** Model changes land in Python first, then regenerate the golden JSON, then port to TypeScript.
7. **Label estimates.** Energy is a relative estimate from configurable per-access costs. Say so wherever it appears. Never call it measured power.
8. **State the timing mode** beside every published cycle or utilization number.
9. **No invented results.** Every number in the README or site comes from a file in `results/` or a live simulation.

## Layout

```
src/systolic/
  config.py       ArrayConfig, Dataflow, Overlap
  pe.py           registers and one-cycle PE update
  array_os.py     one OS fold
  array_ws.py     one WS fold
  scheduler.py    tiling, partial-sum accumulation
  trace.py        per-cycle records and counters
  analytical.py   closed-form model (imported by tests and analysis only)
  energy.py       relative energy estimate
  sweep.py        experiments -> results/
  __main__.py     CLI
tests/
results/          committed CSV and figures
web/src/sim/      TypeScript port, no DOM access
web/src/ui/       rendering and controls
web/tests/golden/ JSON exported from Python
```

## Style

- Python 3.11+, type hints everywhere, frozen dataclasses for config. NumPy only at runtime; matplotlib only in analysis.
- TypeScript strict mode, no `any`. Vite, no UI framework, Canvas for the array. Ask before adding a dependency.
- `web/src/sim/` stays pure so it can run in a Web Worker.
- Comments explain hardware reasoning (why this skew, why this register), not syntax.

## Tests that must always exist

- Golden table from `PLAN.md`
- Random shapes, including 1×N, N×1, 1×1 arrays, and sizes that don't divide the array
- Extreme int8 values (-128, 127)
- Simulated cycles, MACs and accesses equal the closed forms
- TypeScript results equal the Python golden JSON

## Git

- One branch per phase: `phase-N-short-name`. Small commits.
- Run Python and web checks before committing. Don't push or merge unless asked.
