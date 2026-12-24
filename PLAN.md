# systolic-lab: project plan

## The question

For a given matrix multiply and array shape, should the weights or the outputs stay still, and why?

The project answers it three ways: a register-level simulator, a closed-form model that must agree with it, and a website where anyone can watch the array run.

**Done means:** simulator and formulas agree on random shapes, the site matches Python exactly, and the README reports findings backed by committed data.

**Not in scope for v1:** DRAM timing, sparsity, input-stationary dataflow, floating point, RTL.

## Phases

| # | Phase | Result |
|---|---|---|
| 0 | Setup | Repo, tooling, CI |
| 1 | OS array | One correct OS fold |
| 2 | WS array | One correct WS fold |
| 3 | Tiling and counters | Any matrix size, golden table passes |
| 4 | Analysis | Sweeps, plots, findings |
| 5 | Overlapped folds | More realistic hardware mode |
| 6 | Browser port | TypeScript simulator, plain UI, deployed |
| 7 | UI/UX with plugins | Polished site |
| 8 | Release | README and write-up |

### Phase 0: Setup
- `pyproject.toml`, ruff, mypy, pytest, GitHub Actions
- `ArrayConfig(rows, cols, dataflow, overlap)` with validation

**Exit check:** CI is green with one trivial test.

### Phase 1: Output-stationary array
- PE holds an accumulator plus registers for A (moving right) and B (moving down), each with a valid bit
- Feed row `i` delayed by `i` cycles and column `j` delayed by `j` cycles
- After compute, shift results down and out over `rows` cycles
- Print the array state each cycle for a 2×2 case and check it by hand

**Exit check:** a 2×2×2 product on a 2×2 array takes 6 cycles and matches NumPy.

### Phase 2: Weight-stationary array
- Shift weights in from the top over `rows` cycles; the bottom row's weights go first
- Stream skewed A from the left; partial sums move down
- De-skew outputs at the bottom: column `j` arrives `j` cycles late

**Exit check:** same 2×2×2 case, also 6 cycles, matches NumPy.

### Phase 3: Tiling and counters
- Split large products into folds. OS tiles M and N. WS tiles K and N and accumulates partial sums between K folds
- Count cycles, valid MACs, busy PEs per cycle, and buffer reads and writes
- Write `analytical.py` separately, then compare on 1,000+ random cases
- CLI `run` command

**Exit check:** this golden table passes, using `overlap=none`.

| Array | M, K, N | OS cycles | OS util. | WS cycles | WS util. |
|---|---|---:|---:|---:|---:|
| 2×2 | 2, 2, 2 | 6 | 33.33% | 6 | 33.33% |
| 4×4 | 4, 4, 4 | 14 | 28.57% | 14 | 28.57% |
| 4×4 | 16, 4, 4 | 56 | 28.57% | 26 | 61.54% |
| 4×4 | 4, 16, 4 | 26 | 61.54% | 56 | 28.57% |
| 4×4 | 5, 7, 6 | 68 | 19.30% | 60 | 21.88% |
| 8×8 | 64, 64, 64 | 5,504 | 74.42% | 5,504 | 74.42% |
| 8×8 | 256, 32, 64 | 13,824 | 59.26% | 8,896 | 92.09% |
| 8×8 | 32, 256, 64 | 8,896 | 92.09% | 13,824 | 59.26% |

Access counts for the 4×4 array with M, K, N = 5, 7, 6:

| | A reads | B reads | C writes | C partial-sum reads |
|---|---:|---:|---:|---:|
| OS | 70 | 84 | 30 | 0 |
| WS | 70 | 42 | 60 | 30 |

### Phase 4: Analysis

A result to test: when M, K and N all divide evenly into the array,

```
OS_cycles - WS_cycles  has the same sign as  M - K
```

So **OS is faster when K > M, WS is faster when M > K**, and they tie when M = K. The simulator should confirm this, then show where uneven sizes break it.

Experiments:

1. **Crossover map:** heatmap of OS/WS cycles over M and K, with the M = K line drawn
2. **Array size:** 4×4 up to 64×64 on a fixed workload. Where does skew overhead take over?
3. **Array shape:** a fixed 256 PEs as 4×64, 8×32, 16×16, 32×8 and 64×4
4. **Edge waste:** N from 1 to 4×cols, to show the sawtooth from partly filled folds
5. **Batch size:** a 784→128 dense layer (K=784, N=128) with M from 1 to 1024
6. **Traffic:** WS saves weight reads but pays in partial-sum traffic. Where does each win?
7. **Relative energy:** configurable cost per MAC, register hop and buffer access. Cite a published source for the defaults and check it before publishing. Test how conclusions change when the costs change

Split lost utilization into three causes: skew, load or drain, and unfilled PEs. The parts must sum to 100% with useful work.

**Exit check:** `python -m systolic sweep` rebuilds every CSV and figure, and each finding cites one.

### Phase 5: Overlapped folds
Real designs hide load and drain time with a second register per PE: the next weights load during compute (WS), or results drain while the next fold starts (OS). Hand-derived prediction:

```
total = folds * (T + rows + cols - 2) + rows
```

For 8×8 with M=K=N=64 that is 5,000 cycles (81.92%) instead of 5,504. Phase 5 confirmed this formula by simulating shadow registers (`overlap=shadow`): it matched this case and 2,400 random ones in the two dataflows.

**Exit check:** correct products, formula confirmed or corrected, and the Phase 4 conclusions rechecked in this mode.

### Phase 6: Browser port
- Port the simulator to TypeScript with no DOM access; run it in a Web Worker
- Test against JSON exported from Python: product, cycles, MACs, accesses and busy PEs per cycle
- Plain working UI: controls, array canvas, play/pause/step/scrub, OS and WS side by side
- Animate small arrays (up to about 16×16). Use the formulas for larger ones and label them "analytical"
- Deploy with GitHub Actions; set Vite's `base` to `/systolic-lab/`

**Exit check:** parity tests pass and the live URL works. Do not polish yet.

### Phase 7: UI/UX with plugins
See the next section.

### Phase 8: Release
- README: animated GIF, three headline findings, timing model, limitations, how to reproduce
- Compare a few cases with SCALE-Sim. Match its assumptions first and explain any difference
- Tag `v1.0.0`

**Exit check:** a fresh clone reproduces the results by following only the README.

## Phase 7 in detail

### Install the plugins

Terminal:

```text
/plugin install frontend-design@claude-plugins-official
/plugin install playwright@claude-plugins-official
/reload-plugins
```

In VS Code, type `/plugins` and install the same two from the **Plugins** tab.

- **frontend-design** sets the visual direction and builds the interface
- **playwright** opens the site in a real browser so Claude can see and fix it

If an install fails, search the name in the plugin browser and use the listing there.

### What the site needs

**Main view:** OS and WS arrays side by side, on one shared clock, running the same product. The faster one visibly finishes first. This is the centrepiece; everything else supports it.

- **PE cell:** stationary value fixed in the centre, moving values entering and leaving at the edges, clear busy/idle state
- **Timeline:** scrubber with load, compute and drain marked, above a busy-PEs-per-cycle chart
- **Inspector:** click a PE to see its registers and its current MAC written out, such as `acc += A[1][2] × B[2][0]`
- **Result strip:** cycles, utilization, buffer accesses, and a one-line reason for the winner
- **Lost-cycle bar:** useful work, skew, load/drain, unfilled PEs
- **Explore tab:** crossover heatmap; clicking a point loads that case into the main view
- **Presets:** Square, Tall batch (WS wins), Deep inner dimension (OS wins), Awkward fit, Batch of one
- **Share:** settings stored in the URL

**Quality bar:**
- First visit starts on a small preset that already shows a difference, with no setup
- Space plays, arrow keys step, every control works by keyboard with visible focus
- Never rely on colour alone; text contrast meets WCAG AA
- `prefers-reduced-motion` steps between states with no sliding
- Works at 375 px wide; arrays stack instead of shrinking until unreadable
- 60 fps at 16×16 on a normal laptop
- No console errors

### Prompts

**7a. Direction**
> Use the frontend-design skill. Read CLAUDE.md and Phase 7 of PLAN.md. Propose two distinct visual directions for this site, grounded in chip floorplans and timing diagrams rather than a generic dashboard. For each give type, palette, how a PE cell looks, and how motion shows dataflow. Don't write code yet. Recommend one.

**7b. Build**
> Build the direction I picked. Start with design tokens, then the PE cell, the side-by-side arrays, the timeline, the inspector, and the Explore tab. Don't change anything in web/src/sim/. Run npm test after each part.

**7c. Look and fix**
> Use Playwright to open the site at 1440, 768 and 375 px wide. Play every preset, step with the keyboard, scrub, and click a PE. Take screenshots, list the problems from worst to least, fix them, then check again. Also test with reduced motion on.

**7d. Final check**
> Compare the numbers on screen with web/tests/golden for each preset that has a golden case. Then check contrast, focus order and frame rate against the Phase 7 quality bar, and report pass or fail for each item.

**Exit check:** every quality-bar item passes, parity tests still pass, and the live site is updated.

## Prompt for each earlier phase

> Read CLAUDE.md and PLAN.md. Do Phase N only. Start in plan mode: list the files, the tests you'll write first, and anything unclear. After I approve, build it, run all checks, show me the exit check passing, and stop.

Start a fresh session (`/clear`) between phases.

## Likely bugs

| Symptom | Probable cause |
|---|---|
| Right product, too few cycles | Values cross two PEs per cycle; two-phase update is broken |
| Works for squares only | M and K swapped in the WS mapping |
| WS columns are rotated or shifted | Outputs not de-skewed at the bottom |
| WS rows are upside down | Weights loaded in the wrong order |
| Wrong only when K > rows | Partial sums overwritten between folds |
| Utilization too high on uneven sizes | Dividing by occupied PEs, not all PEs |
| MAC count changes with the data | Checking for non-zero instead of valid |

## References

- Jouppi et al., *In-Datacenter Performance Analysis of a Tensor Processing Unit*, ISCA 2017
- Samajdar et al., *SCALE-Sim: Systolic CNN Accelerator Simulator*, https://arxiv.org/abs/1811.02883
- *ArrayFlex*, for the WS latency and tiling equations, https://arxiv.org/abs/2211.12600
- *Systolic Array Data Flows for Efficient Matrix Multiplication in Deep Neural Networks*, https://arxiv.org/abs/2410.22595
- Claude Code plugins, https://code.claude.com/docs/en/discover-plugins
