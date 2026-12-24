/**
 * Registers and one-cycle moves for the whole PE grid, stored row by row.
 *
 * Every function returns new arrays built from the current ones, so a caller that computes all
 * next-state values before assigning any of them gets two-phase clocking.
 */

/** Values with the valid bits that travel beside them. */
export interface Bus {
  readonly data: Int32Array;
  readonly valid: Uint8Array;
}

export interface Edge extends Bus {
  /** Real time slots, padding included. */
  readonly slot: Uint8Array;
}

export const emptyBus = (size: number): Bus => ({
  data: new Int32Array(size),
  valid: new Uint8Array(size),
});

export function count(bits: Uint8Array): number {
  let total = 0;
  for (const bit of bits) total += bit;
  return total;
}

/** Skewed edge input: lane i is delayed by i cycles, so matching operands meet inside the array. */
export class Feed {
  readonly cycles: number;
  private readonly data: Int32Array;
  private readonly valid: Uint8Array;
  private readonly slot: Uint8Array;

  /** Lanes from `used` upward carry slots without valid data. */
  constructor(
    steps: number,
    used: number,
    private readonly lanes: number,
    value: (step: number, lane: number) => number,
  ) {
    this.cycles = steps + lanes - 1;
    this.data = new Int32Array(this.cycles * lanes);
    this.valid = new Uint8Array(this.cycles * lanes);
    this.slot = new Uint8Array(this.cycles * lanes);
    for (let lane = 0; lane < lanes; lane++) {
      for (let step = 0; step < steps; step++) {
        const at = (step + lane) * lanes + lane;
        this.slot[at] = 1;
        if (lane < used) {
          this.data[at] = value(step, lane);
          this.valid[at] = 1;
        }
      }
    }
  }

  at(cycle: number): Edge {
    if (cycle >= this.cycles) return { ...emptyBus(this.lanes), slot: new Uint8Array(this.lanes) };
    const start = cycle * this.lanes;
    const end = start + this.lanes;
    return {
      data: this.data.subarray(start, end),
      valid: this.valid.subarray(start, end),
      slot: this.slot.subarray(start, end),
    };
  }
}

function shiftRight<T extends Int32Array | Uint8Array>(edge: T, regs: T, next: T): T {
  const rows = edge.length;
  const cols = regs.length / rows;
  for (let row = 0; row < rows; row++) {
    const start = row * cols;
    next[start] = edge[row];
    for (let col = 1; col < cols; col++) next[start + col] = regs[start + col - 1];
  }
  return next;
}

function shiftDown<T extends Int32Array | Uint8Array>(edge: T, regs: T, next: T): T {
  next.set(edge);
  next.set(regs.subarray(0, regs.length - edge.length), edge.length);
  return next;
}

/** What each PE sees on its west wire: the edge, or its left neighbour's current register. */
export const busFromLeft = (edge: Bus, regs: Bus): Bus => ({
  data: shiftRight(edge.data, regs.data, new Int32Array(regs.data.length)),
  valid: bitsFromLeft(edge.valid, regs.valid),
});

/** What each PE sees on its north wire: the edge, or the current register of the PE above. */
export const busFromTop = (edge: Bus, regs: Bus): Bus => ({
  data: shiftDown(edge.data, regs.data, new Int32Array(regs.data.length)),
  valid: shiftDown(edge.valid, regs.valid, new Uint8Array(regs.valid.length)),
});

export const bitsFromLeft = (edge: Uint8Array, regs: Uint8Array): Uint8Array =>
  shiftRight(edge, regs, new Uint8Array(regs.length));

/** True while some slot still has another PE to reach on its way right. */
export function slotsRemain(slot: Uint8Array, cols: number): boolean {
  return slot.some((bit, pe) => bit === 1 && pe % cols !== cols - 1);
}
