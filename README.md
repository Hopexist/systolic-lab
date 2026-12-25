# systolic-lab

A cycle-accurate simulator of the grid of multipliers inside a TPU-style chip. It answers one
question: should the weights stay still, or the outputs?

**[Open the live site](https://hopexist.github.io/systolic-lab/)**. It runs in the browser, with
nothing to install.

![Two 4x4 arrays multiply the same matrices. The one that holds its weights finishes in 26 cycles, the one that holds its outputs in 56, both with overlap=none.](docs/tall-batch.gif)

*The Tall batch preset: a 4x4 array, M=16, K=4, N=4, `overlap=none`. Weight-stationary finishes in
26 cycles, output-stationary in 56.*

The array computes `C[M×N] = A[M×K] @ B[K×N]`, where A holds inputs, B weights and C outputs.

- **Output-stationary (OS):** each processing element (PE) keeps one output and adds to it.
- **Weight-stationary (WS):** each PE keeps one weight, and partial sums move down through it.

The simulator moves every value from register to register and counts what happens. Each product is
checked against NumPy. The Python version is the reference, and the browser version is a TypeScript
port tested against its results.

## Three findings

Percentages are PE utilization: the share of PE-cycles that do a multiply-add.

1. **The longer of M and K should stream, if the sizes divide evenly.** OS wins when K > M, WS wins
   when M > K. That held at all 16 evenly divided points on an 8x8 array with N=8
   (`overlap=none`). Uneven sizes can reverse it: 232 of the other 1,008 points disagree
   (`overlap=none`). Source: [crossover.csv](results/crossover.csv)
2. **One extra column can double the time.** On 8x8 with M=64, K=32, going from N=8 to N=9 takes WS
   from 344 to 688 cycles and from 74.4% to 41.9% (`overlap=none`). OS goes from 432 to 864 cycles
   and from 59.3% to 33.3% (`overlap=none`). Source: [edge_waste.csv](results/edge_waste.csv)
3. **A dense layer favors OS until the batch is large.** For 784 inputs and 128 outputs on 32x32, OS
   leads by 40 cycles at batch 960 and WS leads by 272 at batch 992 (`overlap=none`). Hiding load
   and drain time moves that crossover to between batch 1,056 and 1,088 (`overlap=shadow`). This
   compares batches that are multiples of 32. Source: [batch_size.csv](results/batch_size.csv)

[results/FINDINGS.md](results/FINDINGS.md) has four more, including energy. All energy figures are
**relative estimates** from assumed costs per access, not measured power.

## Timing model

A matrix larger than the array is cut into folds. T is the length that streams: K for OS, M for WS.

| | OS | WS |
|---|---|---|
| Folds | `ceil(M/rows) * ceil(N/cols)` | `ceil(K/rows) * ceil(N/cols)` |
| Computing, per fold | `T + rows + cols - 2` | `T + rows + cols - 2` |
| Extra, per fold | `rows` to drain outputs | `rows` to load weights |

- `overlap=none`: folds run one after another, `folds * (2*rows + cols + T - 2)` cycles.
- `overlap=shadow`: a second register in each PE hides the extra time, except once per run:
  `folds * (T + rows + cols - 2) + rows` cycles.

These formulas only check the simulator, which never uses them. Each of our cycle counts and
utilizations in this README names its mode.

## Comparison with SCALE-Sim

[SCALE-Sim](https://github.com/scalesim-project/SCALE-Sim) 3.0.0 is a separate systolic array
simulator. With matching assumptions, its WS cycles equal ours in all 8 cases tested
(`overlap=none`). Its OS cycles are lower than ours by exactly `rows` per fold (`overlap=none`),
because it does not charge for draining. Four of the cases:

| Array | M, K, N | OS: SCALE-Sim | OS: ours, `overlap=none` | Folds x rows | WS: SCALE-Sim | WS: ours, `overlap=none` |
|---|---|---:|---:|---:|---:|---:|
| 4x4 | 16, 4, 4 | 40 | 56 | 16 | 26 | 26 |
| 4x4 | 5, 7, 6 | 52 | 68 | 16 | 60 | 60 |
| 8x8 | 64, 64, 64 | 4,992 | 5,504 | 512 | 5,504 | 5,504 |
| 8x8 | 32, 256, 64 | 8,640 | 8,896 | 256 | 13,824 | 13,824 |

[A 2024 paper](https://arxiv.org/abs/2410.22595) (equation 2) credits SCALE-Sim with
`2*rows + cols + T - 2` cycles for every dataflow, which is our `overlap=none` count per fold for
both OS and WS.

[results/scale_sim](results/scale_sim/README.md) has every case, the exact configs and the reasons.

## Limitations

- Buffers always keep up. There is no DRAM, stall or bandwidth limit.
- A fold costs its full time even when it fills only part of the array.
- Energy is a relative estimate. It leaves out register use inside a PE and the cost of the shadow
  registers.
- Only OS and WS are modeled, for dense int8 matrices with int32 sums. There is no sparsity.
- The site was tested in Edge only. It animates arrays up to 16x16.

## Reproduce it

You need Git, Python 3.11 or newer, and Node 22.12 or newer.

```bash
git clone https://github.com/Hopexist/systolic-lab.git
cd systolic-lab
python -m venv .venv
source .venv/bin/activate        # Windows PowerShell: .venv\Scripts\Activate.ps1
python -m pip install -e ".[dev]"
python -m pytest -q
python -m systolic sweep         # rebuilds results/
git diff --stat -- "*.csv"       # prints nothing: the numbers are identical
```

If PowerShell blocks the activation script, skip it and type `.venv\Scripts\python` in place of
`python`.

The figures are redrawn too, and may differ by a few bytes between matplotlib versions.

For the site:

```bash
cd web
npm ci
npm test
npm run build
npm run dev                      # serves a local copy and prints its address
```

One run of your own:

```bash
python -m systolic run --rows 8 --cols 8 --m 64 --k 64 --n 64 --dataflow ws
```

## License

[MIT](LICENSE)
