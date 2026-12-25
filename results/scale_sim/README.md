# Comparison with SCALE-Sim

[SCALE-Sim](https://github.com/scalesim-project/SCALE-Sim) 3.0.0 is a separate systolic array
simulator. `compare.py` runs it on eight golden cases in both dataflows and writes
`comparison.csv`. Our counts come from the golden files, in `overlap=none` unless a column says
otherwise.

| Array | M, K, N | OS: SCALE-Sim | OS: ours, `overlap=none` | OS: difference | WS: SCALE-Sim | WS: ours, `overlap=none` |
|---|---|---|---|---|---|---|
| 4x4 | 4, 4, 4 | 10 | 14 | 4 = 1 fold x 4 rows | 14 | 14 |
| 4x4 | 16, 4, 4 | 40 | 56 | 16 = 4 x 4 | 26 | 26 |
| 4x4 | 4, 16, 4 | 22 | 26 | 4 = 1 x 4 | 56 | 56 |
| 4x4 | 5, 7, 6 | 52 | 68 | 16 = 4 x 4 | 60 | 60 |
| 8x8 | 64, 64, 64 | 4992 | 5504 | 512 = 64 x 8 | 5504 | 5504 |
| 8x8 | 256, 32, 64 | 11776 | 13824 | 2048 = 256 x 8 | 8896 | 8896 |
| 8x8 | 32, 256, 64 | 8640 | 8896 | 256 = 32 x 8 | 13824 | 13824 |
| 3x2 | 5, 300, 3 | 1212 | 1224 | 12 = 4 x 3 | 2200 | 2200 |

## Assumptions matched first

- The same array size, dataflow and matrix shapes, entered as matrix products, not convolutions.
- Memory never stalls the array: `InterfaceBandwidth = CALC` and 1024 kB buffers. SCALE-Sim
  reported 0 stall cycles in all 16 runs.
- One fold starts after the previous one ends, which is our `overlap=none`.
- No sparsity, and no custom memory layout.

## Every difference

1. **One cycle per run, both dataflows.** SCALE-Sim reports the number of the last cycle, counting
   from 0. A run that ends in cycle 13 took 14 cycles. The table adds the 1. The raw value is the
   `scale_sim_reported` column.
2. **`rows` cycles per fold, OS only.** Our OS fold computes for `T + rows + cols - 2` cycles, then
   drains the outputs for `rows` cycles. SCALE-Sim's OS fold takes only the first part. Its output
   schedule starts too early: in the 4x4, 4, 4, 4 case it writes `C[3][0]` in cycle 3, but reads
   `A[3][3]`, which that output needs, in cycle 6. An output that waits for its last input leaves
   `rows` cycles later, which gives our count.

WS has no second difference, because SCALE-Sim's WS fold does include the `rows` cycles of weight
loading. Nothing is left over: the `unexplained` column is 0 in all 16 rows.

This matters when comparing dataflows. SCALE-Sim charges WS for loading but not OS for draining, so
its counts favor OS by `rows` cycles per OS fold. Our model was not changed to match.

## The published formula

[Raja, arXiv 2410.22595](https://arxiv.org/abs/2410.22595), equation 2, credits SCALE-Sim with
`2*S_R + S_C + T - 2` cycles for all three dataflows: input, output and weight stationary. `S_R` and
`S_C` are the array's rows and columns, and `T` is the length that streams. Our `overlap=none` count
matches it per fold for both OS and WS. SCALE-Sim 3.0.0's OS count is `rows` per fold lower than
that formula. Its WS count matches.

## Files

- `comparison.csv`: every count, including our `overlap=shadow` cycles for reference.
- `*.cfg` and `*_layers.csv`: the exact SCALE-Sim inputs, written by `compare.py`.
- `compare.py`: the commands to run it are at the top of the file.
