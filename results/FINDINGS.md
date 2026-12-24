# Findings

Every number below is simulated and comes from the file named beside it. Rebuild them all with `python -m systolic sweep`.

All results on this page use **`overlap=none`**: weights load, or results drain, while the array does nothing else.

## 1. The longer dimension should stream, when sizes divide evenly

OS is faster when K > M, WS is faster when M > K, and they tie when M = K. That held for all 16 evenly divided points on an 8x8 array with N=8.

It breaks for uneven sizes: 232 of the other 1,008 points disagree, 230 of them with the winner reversed. When M and K need the same number of folds, the fold count cancels out and only the streaming length is left. OS streams K, so the *smaller* K now wins. The worst case is M=1, K=8: OS takes 30 cycles, WS takes 23.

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

## 5. Small batches of a dense layer favour OS

For a 784 to 128 layer on 32x32, OS at batch 1 takes 3,512 cycles and WS takes 9,500. WS only pulls ahead at batch 1024, the largest tested: 111,800 cycles against 112,384. OS costs the same 3,512 cycles for any batch up to 32, because the batch fills array rows.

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
- Charging partial sums for being four times as wide makes OS win all four cases.
- Faster does not mean cheaper: for 256, 32, 64, WS is faster in PLAN.md's golden table, but OS has the lower estimate.

Source: `energy.csv`, `energy_overlap-none.png`
