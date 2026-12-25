# Run log: Phases 1 to 6

Unattended run. START: Thu Dec 24 16:58:25 EST 2026.

Phase 0 CI was green at `cf4eb11` before it was merged into `main` (fast-forward).

## Decisions that apply to every phase

- **Phases end on control tokens, not loop bounds.** Every array row gets a `slot` bit with each operand, padding included. Compute ends when no slot can enter another PE. Load ends when the first token reaches the bottom row; drain ends when the chain is empty. The latency formula therefore never appears in the simulator, and partly filled tiles cost full latency without a special case.
- **A MAC uses the values arriving on the wires this cycle**, then the PE latches them. That is what makes PE(i,j) fire at `i + j + t`.
- **State is whole-array NumPy registers.** Each cycle builds new arrays from old ones and then swaps them in, which is two-phase clocking.
- **Register hop:** one valid value latched into a PE register from a neighbour or the array edge. Load and drain shifts count.
- **Lost PE-cycles:** load/drain is every PE during load-only or drain-only cycles. During compute, idle PEs that do at least one MAC in the fold are skew; PEs that never do one are unfilled.

## Phase 1: output-stationary array

- **Files:** `pe.py` (buses and shifting), `trace.py` (counters, state printing), `array_os.py` (one fold).
- **Tests:** hand-derived 2x2 register states for each cycle, random tiles against NumPy, partial tiles, int8 extremes, zeros still count as MACs.
- **Risks:** values crossing two PEs per cycle; int8 products wrapping before accumulation.

**Exit check: passed.** 2x2x2 on a 2x2 array takes 6 cycles (`overlap=none`) and matches NumPy. Every register state also matches the hand-worked table in `tests/test_array_os.py`.

## Phase 2: weight-stationary array

- **Files:** `array_ws.py` (one fold); `array_os.py` (operands now visibly leave the edge registers before drain; display only, no count changes).
- **Tests:** hand-derived 2x2 states, random tiles against NumPy, partial tiles, partial sums carried in from an earlier fold, int8 extremes.
- **Risks:** weights loaded upside down; outputs not de-skewed; M and K swapped (non-square random tiles catch this).
- **Decision:** partial sums from an earlier K fold re-enter at the top of the array, skewed like any other input, and each one counts as a buffer read. The first K fold injects zeros and reads nothing.

**Exit check: passed.** The same 2x2x2 case takes 6 cycles (`overlap=none`) and matches NumPy.

## Phase 3: tiling and counters

- **Files:** `scheduler.py` (folds, product check, public `run`), `analytical.py` (closed forms), `__main__.py` (CLI `run`).
- **Tests:** golden table and access table from PLAN.md, 1,200 random shapes in both dataflows against the closed forms, a corrupted product must raise, simulator modules must not import `analytical`.
- **Risks:** partial sums overwritten between K folds; utilization divided by occupied PEs instead of all PEs.
- **Decision:** the closed forms also cover register hops and the three loss categories, so every counter the simulator reports has an independent check.
- **Decision:** `run` checks the product against NumPy in int64, so an int32 accumulator overflow is reported as a wrong product instead of passing silently.

**Exit check: passed.** All 8 golden rows and both access rows match (`overlap=none`). Cycles, MACs, accesses, hops and losses equal the closed forms on 2,400 random cases.

## Phase 4: analysis

- **Files:** `energy.py`, `sweep.py`, CLI `sweep`, `results/*.csv`, `results/*.png`, `results/FINDINGS.md`. Matplotlib joins the `dev` extra so the documented setup can run `sweep`.
- **Tests:** energy arithmetic by hand; a tiny sweep writes a CSV whose loss shares sum to 100%; committed CSV rows are re-simulated.
- **Risks:** slow sweeps (largest cases timed first, then run in a process pool); findings drifting from the data.
- **Decision:** every swept point is simulated; no result comes from the closed forms.
- **Decision:** int32 partial-sum hops are counted apart from int8 operand hops, so the energy study can test the cost of wider values.
- **Energy source, opened and read:** Sze et al., arXiv 1703.09039v2, Fig. 22 (credited there to the Eyeriss paper, ISCA 2016): MAC 1x, neighbouring PE 2x, 100-500 kB buffer 6x. The numbers exist only in the image, so I read them from it.
- **Decision:** the dense-layer experiment uses a 32x32 array, the crossover map 8x8 with N=8.

**Exit check: passed.** `python -m systolic sweep` rebuilds 7 CSVs and 7 figures in about 17 s, and each finding in `results/FINDINGS.md` names its source file.

## Phase 5: overlapped folds

- **Files:** `config.py` (`Overlap.SHADOW`), both arrays (a second register per PE), `scheduler.py`, `analytical.py`, CLI `--overlap`, results rebuilt in both modes.
- **Tests:** the predicted 5,000 cycles for 8x8 with M=K=N=64; the 1,200-case random comparison in both modes; register states showing the shadow bank moving while MACs run.
- **Risks:** swapping before the shadow bank is ready. The arrays raise an error if that ever happens.
- **Decision:** the whole array swaps banks at once at a fold boundary, as PLAN.md's prediction assumes. A swap that follows the wavefront could also hide the skew, but that is a different design and is not modelled.

**Exit check: passed.** Products are correct, the predicted formula is confirmed, and all seven Phase 4 findings were rechecked with `overlap=shadow`. Two change: array shape and the largest batch (see `results/FINDINGS.md`). The `overlap=none` rows did not change.

## Phase 6: browser port

- **Files:** `golden.py` and CLI `export-golden`; `web/src/sim/` (port, no DOM), `web/src/worker.ts`, `web/src/ui/` (plain controls and canvas), `web/tests/`, a web job in `ci.yml`, `deploy.yml`.
- **Tests:** TypeScript against the Python JSON for product, cycles, MACs, accesses, hops, losses, phases and busy PEs per cycle, plus every register on small cases. A Python test regenerates the JSON and compares it with the committed files.
- **Risks:** the wrong base path breaking the worker once deployed; a Windows lockfile missing Linux packages; long paths on this machine.
- **Decision:** arrays up to 16x16 whose run is at most 5,000 cycles are simulated and animated. Anything larger shows the closed-form numbers, labelled "analytical".

- **Decision:** `skipLibCheck` is on in `tsconfig.json`. Vite's own type files need `@types/node`, which this run was not cleared to install. Project code is still checked in strict mode.
- **Decision:** the golden JSON holds the operands themselves, so TypeScript never has to imitate NumPy's random numbers.

**Exit check: parity and local site passed; the live URL is left for the owner.** All 91 web tests pass, 52 of them comparing whole runs with Python and 35 comparing every register on every cycle. The production build was opened under `/systolic-lab/`: the worker loaded, play, pause, step and scrub worked, and the console was clean. The deploy workflow runs on `main` only and will fail until GitHub Pages is turned on.

## Final summary

| Phase | Exit check | CI |
|---|---|---|
| 1. OS array | Passed: 6 cycles, matches NumPy | [run](https://github.com/Hopexist/systolic-lab/actions/runs/51674851633) |
| 2. WS array | Passed: 6 cycles, matches NumPy | [run](https://github.com/Hopexist/systolic-lab/actions/runs/51675065758) |
| 3. Tiling and counters | Passed: whole golden table and access table | [run](https://github.com/Hopexist/systolic-lab/actions/runs/51675588917) |
| 4. Analysis | Passed: `sweep` rebuilds everything, findings cite files | [run](https://github.com/Hopexist/systolic-lab/actions/runs/51676388641) |
| 5. Overlapped folds | Passed: predicted formula confirmed, findings rechecked | [run](https://github.com/Hopexist/systolic-lab/actions/runs/51676822862) |
| 6. Browser port | Parity passed. **Live URL still open**, left for the owner | [run](https://github.com/Hopexist/systolic-lab/actions/runs/51677632993) |

Cycle counts for phases 1 to 3 use `overlap=none`.

**Mistake found in the final review and fixed.** In Phase 4 I limited the re-simulation test to rows under 5,000 cycles to save time, which left `array_shape.csv` with no rows to check. The limit is back to 20,000, and the test now fails if it selects nothing.

**Unfinished or uncertain**
- The site is not live. Turn Pages on first (Settings > Pages > Source: GitHub Actions), then merge `phase-6-browser-port` into `main`.
- The energy model leaves out register use inside a PE, which favours OS. See finding 7.
- The energy costs were read from a figure about a different chip.
- The site was checked in one desktop browser, not on a phone or for accessibility. In `overlap=shadow` mode the shadow registers are recorded but not drawn.
- Rows above 20,000 cycles in the CSVs are checked when the sweep runs, not by the test suite.

**Review first**
1. `results/FINDINGS.md`, above all the energy assumptions in finding 7.
2. The loops in `array_os.py` and `array_ws.py` that decide when a phase ends.

## Follow-up: batch sweep corrected

START: Thu Dec 24 17:51:41 EST 2026. The Phase 5 note above said overlap changes the conclusion for the largest batch. That was wrong: the sweep stopped at 1024, just short of the new crossover. Adding 513, 641, 960, 992, 1056, 1088 and 2048 shows that overlap moves the crossover from about 992 to about 1088. Finding 5 and its overlap row are corrected.

The merge into `main` succeeded, but the deploy failed because GitHub Pages is still off (`configure-pages`: "Get Pages site failed"). Changing repository settings was not allowed, so the live URL is unconfirmed.

## Phase 7: UI

**7a. Two directions were proposed.**

- **A, Floorplan.** Each array is a die with its buffers on the edges they feed. Colour follows the matrix: A blue `#2A62D9`, B magenta `#9A0F55`, C green `#2A8038`. Squares stay still, arrow-shaped tags move, and a working PE is lit yellow with a heavy border. DIN lettering from system fonts.
- **B, Logic analyzer.** One waveform lane per PE with a sweeping cursor. Shows when very well, but hides where, and needs 256 lanes at 16x16.

**Decision made without the owner:** the instructions said both "stop after proposing" and "build the direction I picked", and no pick had been made. A was recommended and built, on `phase-7-ui` only. Colours and type are CSS variables in one place, so a different choice costs the drawing code, not the rest. A's timeline borrows B's timing-diagram look.

- **Decision:** operands on the site are fixed small numbers (-9 to 9), so values fit inside a PE and a shared link shows the same numbers. Cycles and counts depend only on shapes, so nothing else changes.
- **Decision:** the Explore map uses the closed forms and says "analytical". Clicking a point simulates that case.
- **Decision:** the inspector picks a PE by clicking or by two select boxes, because the arrow keys already step the clock.

**7b and 7c. Built, then checked in Edge through Playwright at 1440, 768 and 375 px.** Problems found, worst first, all fixed except where noted:

1. With overlap=shadow, the first WS weight swap was drawn at the wrong cycle. A new test compares every drawn slide with the recorded registers and caught it.
2. A finished array still showed a working PE, and the slower array never reached a finished state.
3. The WS weight and partial-sum buffers each looked as if they fed half the columns.
4. Shadow registers sat in the path of moving values.
5. Live cycle counts did not state the timing mode.
6. On phones the two arrays did not fit on screen together, and the page jumped 24 px between cycles.
7. After clicking a preset, Space pressed the button again instead of playing.
8. Smaller ones: table headings collided at 768 px, and phase stripes looked like the skew pattern.

**7d. Measured on the final build.**

| Item | Result |
|---|---|
| First visit | plays by itself, cycle 3 after 1.0 to 1.2 s, 56 against 26 cycles (overlap=none) |
| Keyboard | 16 of 16 stops have a visible 3 px ring, none hidden, at 1440 and 375 px |
| Contrast | lowest page text 4.95, lowest canvas text 4.82 (needs 4.5); lowest control edge 3.54 (needs 3) |
| Reduced motion | no autoplay, exactly one picture per cycle |
| 375 px | no sideways scroll, no layout jumps over every cycle of three cases |
| 16x16 frame rate | 139 fps, 99% of frames within 7.1 ms |
| Console | 0 errors, 0 warnings |
| Golden | 176 numbers on screen compared, 0 wrong |

- **Not solved in three attempts:** with the CPU slowed 4x, 16x16 ran at 44 to 68 fps across runs. Drawing each kind of mark as one path helped (34 before). The rest is spread over drawing, paint and layout.
- **Not met:** "live site updated". Pages is off and this branch is not merged.
- **Decision:** tested in Edge, because Chrome is not installed and Playwright's own browser would have been a system-wide download. Firefox and Safari are untested.

## Phase 8

Start: Thu Dec 24 18:30:55 EST 2026. The owner confirmed direction A.

- **Phone readability.** Moving tags used to slide through the centre value. Each kind of value now has its own lane (`web/src/ui/lanes.ts`), and `lanes.test.ts` checks that no two marks touch at any point of a cycle. Cells at 375 px grew from 52 to 76 px. The two arrays no longer fit on a phone screen together, so the sticky controls now say what each is doing.
- **Phase 7 merged, still not live.** `main` was fast-forwarded to `83860ee` and CI passed, but the deploy failed again: GitHub's API reports no Pages site for this repository, and the live URL returns 404. As instructed, there is no tag.
- **Paused at 6 minutes, restarted Thu Dec 24 18:39:34 EST 2026** with the clock reset. Pages was still off then.
- **SCALE-Sim 3.0.0** ran on eight golden cases in both dataflows, in its own environment. It fails on NumPy 2.5, so that environment pins 2.2.6. WS cycles match in all 8 cases. OS cycles are `rows` per fold lower, because SCALE-Sim writes OS outputs before their last inputs arrive. Nothing is unexplained, and our model and golden values were not changed. See `results/scale_sim/`.
- **Decision:** SCALE-Sim's reported number is the index of the last cycle, so the table adds 1. The raw value is kept in the CSV.
- **GIF:** recorded from the local build with a stepped clock, 3 frames per cycle, with the PE panel and controls cut out. 1.1 MB.
- **Decision:** the package version is now 1.0.0, to match the planned tag.

**Exit check**, at `208e642`, in a new temp folder on Windows with Python 3.12.10 and Node 26.13.0, following the README (plus `-b phase-8-release`, because the branch was not merged yet):

| Step | Result |
|---|---|
| `python -m pytest -q` | 103 passed in 55 s |
| `python -m systolic sweep` | 30 s, all 7 sweep CSVs identical to the committed ones, figures too |
| `python -m systolic run ...` | 5,504 cycles, 74.42% (overlap=none), product matches NumPy |
| `npm ci`, `npm test`, `npm run build` | 126 passed, build passed |
| dev server | answers with status 200 |

- **Pages is still off.** GitHub's API still reports no Pages site and the live URL returns 404, checked again after the exit check. So the presets were not played live, and `v1.0.0` is not tagged.
- **Merging anyway**, as instructed for this case. The deploy on `main` will fail until Pages is on. Then: re-run it, play every preset at the live URL, and tag `v1.0.0`.
- After the exit check only wording changed in the README, so the fresh clone was not repeated.

**Pages turned on** on Thu Dec 24 2026 through GitHub's API, with the owner's permission for that one setting: `build_type` is `workflow`.

- **Published formula.** arXiv 2410.22595, equation 2, was opened and checked before it was cited. It gives our `overlap=none` cycles per fold for OS and WS.
- `v1.0.0` goes on this commit only if CI, the deploy and the live check of all five presets pass.
