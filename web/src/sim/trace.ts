import { count, type Bus } from "./pe";
import type { Counters, Phase } from "./types";

export type Registers = Record<string, Bus>;

export interface Fold {
  /** First output row, inner index and output column that this fold's tile covers. */
  readonly m: number;
  readonly k: number;
  readonly n: number;
  readonly start: number;
  /** PE(i,j) does its MAC for stream step t in cycle computeStart + i + j + t. */
  computeStart: number;
}

/** Counters filled in by the simulator as values move, plus per-cycle records. */
export class Trace {
  readonly busy: number[] = [];
  readonly phases: Phase[] = [];
  readonly folds: Fold[] = [];
  macs = 0;
  hops = 0;
  psumHops = 0;
  aReads = 0;
  bReads = 0;
  cWrites = 0;
  psumReads = 0;
  lostSkew = 0;
  lostLoadDrain = 0;
  lostUnfilled = 0;
  private firesPerPe: Int32Array;
  private computeCycles = 0;

  constructor(
    private readonly size: number,
    private readonly onCycle?: (registers: Registers) => void,
  ) {
    this.firesPerPe = new Int32Array(size);
  }

  get cycles(): number {
    return this.busy.length;
  }

  counters(): Counters {
    const { cycles, macs, hops, psumHops, aReads, bReads, cWrites, psumReads } = this;
    const { lostSkew, lostLoadDrain, lostUnfilled } = this;
    return {
      ...{ cycles, macs, hops, psumHops, aReads, bReads, cWrites, psumReads },
      ...{ lostSkew, lostLoadDrain, lostUnfilled },
    };
  }

  startFold(m: number, k: number, n: number): void {
    this.folds.push({ m, k, n, start: this.cycles, computeStart: this.cycles });
  }

  startCompute(): void {
    this.folds[this.folds.length - 1].computeStart = this.cycles;
  }

  /** Record one clock cycle. `fire` marks the PEs that did a MAC in it. */
  tick(phase: Phase, fire: Uint8Array | null, registers: () => Registers): void {
    const busy = fire ? count(fire) : 0;
    this.busy.push(busy);
    this.phases.push(phase);
    this.macs += busy;
    if (fire) {
      this.computeCycles++;
      for (let pe = 0; pe < fire.length; pe++) this.firesPerPe[pe] += fire[pe];
    } else {
      this.lostLoadDrain += this.size;
    }
    this.onCycle?.(registers());
  }

  /** Split this fold's idle PE-cycles between skew and PEs that held no work. */
  endCompute(): void {
    for (const fires of this.firesPerPe) {
      if (fires === 0) this.lostUnfilled += this.computeCycles;
      else this.lostSkew += this.computeCycles - fires;
    }
    this.firesPerPe.fill(0);
    this.computeCycles = 0;
  }
}
