export type Dataflow = "os" | "ws";
export type Overlap = "none" | "shadow";
export type Phase = "load" | "compute" | "drain";

export interface ArrayConfig {
  readonly rows: number;
  readonly cols: number;
  readonly dataflow: Dataflow;
  readonly overlap: Overlap;
}

/** int8 operands in row-major order. */
export interface Matrix {
  readonly rows: number;
  readonly cols: number;
  readonly data: Int8Array;
}

export interface Counters {
  cycles: number;
  macs: number;
  /** int8 operands latched into a PE register. */
  hops: number;
  /** int32 partial sums latched into a PE register. */
  psumHops: number;
  aReads: number;
  bReads: number;
  cWrites: number;
  psumReads: number;
  lostSkew: number;
  lostLoadDrain: number;
  lostUnfilled: number;
}
