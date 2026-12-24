/** Where one kind of value sits in a PE, and its size, as fractions of the cell. */
export interface Lane {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly moves: "x" | "y" | null;
}

/**
 * The centre belongs to the value that stays. A travels along the top, partial sums or weights down
 * the left side, and shadow registers down the right side. The rest positions put crossing lanes
 * half a cycle apart at every corner, so nothing touches even in mid-flight.
 */
export const LANES = {
  right: { x: 0.65, y: 0.15, width: 0.28, height: 0.2, moves: "x" },
  down: { x: 0.16, y: 0.14, width: 0.28, height: 0.2, moves: "y" },
  still: { x: 0.5, y: 0.5, width: 0.36, height: 0.36, moves: null },
  shadow: { x: 0.86, y: 0.44, width: 0.26, height: 0.2, moves: "y" },
} as const satisfies Record<string, Lane>;
