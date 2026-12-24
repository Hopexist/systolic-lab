# Findings

Every number below is simulated and comes from the file named beside it. Rebuild them all with `python -m systolic sweep`.

Findings 1 to 7 use **`overlap=none`**: weights load, or results drain, while the array does nothing else. The last section rechecks them with **`overlap=shadow`**, where a second register per PE hides that time. Every CSV holds both modes.

## 1. The longer dimension should stream, when sizes divide evenly

OS is faster when K > M, WS is faster when M > K, and they tie when M = K. That held for all 16 evenly divided points on an 8x8 array with N=8.

It breaks for uneven sizes: 232 of the other 1,008 points disagree, 230 of them with the winner reversed. In 224 of them M and K need the same number of folds, so the fold count cancels out and only the streaming length is left. OS streams K, so the *smaller* K now wins. The worst case is M=1, K=8: OS takes 30 cycles, WS takes 23.

Source: `crossover.csv`, `crossover_overlap-none.png`

## 2. Bigger arrays finish sooner but waste more

On M=K=N=128, going from 4x4 to 64x64 cuts cycles from 141,312 to 1,272. Useful work falls from 92.8% to 40.3% of PE-cycles. Skew costs more than load or drain at every size, and at 64x64 skew (39.6%) nearly equals useful work.

Source: `array_size.csv`, `array_size_overlap-none.png`

## 3. With 256 PEs, wide beats tall

For M=K=N=128, 8x32 and 16x16 tie at 11,136 cycles. 4x64 takes 12,672, but its mirror image 64x4 takes 16,512. Rows are paid for twice, once in skew and once in load or drain; columns only once.

Source: `array_shape.csv`, `array_shape_overlap-none.png`

## 4. One column too many costs a whole fold

On 8x8 with M=64, K=32, going from N=8 to N=9 doubles the cycles in both dataflows. WS utilization drops from 74.4% to 41.9%, and OS from 59.3% to 33.3%.

Source: `edge_waste.csv`, `edge_waste_overlap-none.png`

## 5. A dense layer favours OS until the batch is large

For a 784 to 128 layer on 32x32, OS at batch 1 takes 3,512 cycles and WS takes 9,500. OS costs the same 3,512 cycles for any batch up to 32, because the batch fills array rows.

WS catches up slowly, because a longer batch spreads its weight loads over more work. Among batches that fill the OS array exactly (multiples of 32), OS still leads by 40 cycles at 960 and WS leads by 272 at 992. By 2048 WS is well ahead, 214,200 cycles against 224,768.

WS can also win earlier, when the last OS fold is mostly empty. Batch 641 is 20 full folds of 32 plus one row, and that one row costs OS a full set of folds. WS wins there by 252 cycles, 73,500 against 73,752, although it loses at 960. Batch 513 has the same one-row remainder, but WS is still too far behind to profit: OS leads by 996.

Source: `batch_size.csv`, `batch_size_overlap-none.png`

## 6. WS only saves buffer traffic when all the weights fit

On 8x8 with N=8, and M and K in multiples of 8 up to 128, WS makes fewer buffer accesses at 15 of 256 points. All 15 have K=8, where the weights fit in one fold. M=K=8 is a tie. At M=128, K=8, WS needs 2,112 accesses against 3,072. At K=16 it already loses, 5,248 to 5,120, because re-reading and re-writing partial sums outweighs the saved weight reads.

These are counts of elements. A partial sum is four times as wide as a weight, so counting bytes would favour OS further.

Source: `traffic.csv`, `traffic_overlap-none.png`

## 7. The energy winner depends on how wide partial sums are charged

These are **relative estimates from assumed costs, not measured power**. Default costs (MAC 1, register hop 2, buffer access 6) are read from Fig. 22 of [Sze et al., arXiv 1703.09039v2](https://arxiv.org/abs/1703.09039). That figure describes a different chip, so its hop cost is probably too high for a plain systolic hop.

Estimated energy per MAC on 8x8:

| M, K, N | OS, default | WS, default | OS, psums x4 | WS, psums x4 |
|---|---:|---:|---:|---:|
| 256, 8, 64 | 8.125 | 6.559 | 13.000 | 14.809 |
| 256, 32, 64 | 6.906 | 7.121 | 8.125 | 17.059 |
| 64, 64, 64 | 6.703 | 7.391 | 7.312 | 17.609 |
| 32, 256, 64 | 6.551 | 7.695 | 6.703 | 18.125 |

- With default costs WS wins only when its weights fit in one fold (K=8).
- Making hops ten times cheaper, or buffer accesses about four times dearer, does not change any winner.
- Charging partial sums for being four times as wide makes OS win all four cases in this model. Treat the 256, 8, 64 result as unsettled, for the reason below.
- Faster does not mean cheaper: for 256, 32, 64, WS is faster in PLAN.md's golden table, but OS has the lower estimate.

**The model leaves something out that favours OS.** It charges MACs, hops and buffer accesses, but not register use inside a PE. OS updates a 32-bit accumulator on every MAC, while WS only reads an 8-bit weight. Charging for that would narrow OS's lead everywhere and could hand 256, 8, 64 back to WS.

Source: `energy.csv`, `energy_overlap-none.png`

## Rechecked with overlapped folds

These use **`overlap=shadow`**. PLAN.md's hand-derived formula, `folds * (T + rows + cols - 2) + rows`, matched the simulation in every tested case. For 8x8 with M=K=N=64 it gives 5,000 cycles at 81.92%, against 5,504 at 74.42% with `overlap=none` (`energy.csv`).

| Finding | With `overlap=shadow` |
|---|---|
| 1. Crossover | **Holds** at all 16 evenly divided points. 270 of the 1,008 uneven points disagree, up from 232. |
| 2. Array size | **Holds.** Useful work still falls, from 95.5% at 4x4 to 47.4% at 64x64. Skew is now nearly all of the loss. |
| 3. Array shape | **Changes.** 16x16 is now the clear best at 10,128 cycles, and wide barely beats tall: 10,632 for 8x32 against 10,656 for 32x8. The advantage of wide arrays came from load and drain time. |
| 4. Edge waste | **Holds.** N=8 to N=9 takes WS from 80.0% to 45.6% and OS from 68.1% to 38.7%. |
| 5. Batch size | **Holds, but the crossover moves.** For multiples of 32 it shifts from between 960 and 992 to between 1056 and 1088: OS leads by 128 cycles at 1056, WS by 56 at 1088. By 2048 WS leads 211,032 to 216,608. The mostly empty last OS fold now decides both 513, where WS wins by 28, and 641, where it wins by 764. At batch 1 the gap narrows, 3,416 against 6,332. |
| 6. Buffer traffic | **Identical.** Overlap changes when values move, not how many. |
| 7. Energy estimate | **Identical**, for the same reason. The model leaves out the cost of the shadow registers themselves, so it flatters this mode. |

A 1x1 array is an exception to finding 1. It has no skew, so once load and drain are hidden the two dataflows always tie (`tests/test_scheduler.py`).

Source: the same CSV files, and the figures ending in `overlap-shadow.png`
