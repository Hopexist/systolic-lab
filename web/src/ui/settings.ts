import { estimate } from "../sim/analytical";
import type { Overlap } from "../sim/types";

export interface Settings {
  readonly rows: number;
  readonly cols: number;
  readonly m: number;
  readonly k: number;
  readonly n: number;
  readonly overlap: Overlap;
}

/** Largest value each size field accepts. index.html repeats these on its inputs. */
const LIMITS = { rows: 256, cols: 256, m: 4096, k: 4096, n: 4096 };

export const MAX_ANIMATED_SIDE = 16;
export const MAX_ANIMATED_CYCLES = 5000;

const on4x4 = (m: number, k: number, n: number): Settings => ({
  ...{ rows: 4, cols: 4, m, k, n },
  overlap: "none",
});

export const PRESETS: readonly { readonly name: string; readonly settings: Settings }[] = [
  { name: "Tall batch", settings: on4x4(16, 4, 4) },
  { name: "Deep inner dimension", settings: on4x4(4, 16, 4) },
  { name: "Square", settings: on4x4(4, 4, 4) },
  { name: "Awkward fit", settings: on4x4(5, 7, 6) },
  { name: "Batch of one", settings: on4x4(1, 16, 4) },
];

/** Read settings from a shared link. Anything missing or out of range falls back to the default. */
export function fromQuery(query: string): Settings {
  const given = new URLSearchParams(query);
  const defaults = PRESETS[0].settings;
  const size = (name: keyof typeof LIMITS): number => {
    const value = Number(given.get(name) || NaN);
    return Number.isInteger(value) && value >= 1 && value <= LIMITS[name] ? value : defaults[name];
  };
  return {
    ...{ rows: size("rows"), cols: size("cols"), m: size("m"), k: size("k"), n: size("n") },
    overlap: given.get("overlap") === "shadow" ? "shadow" : "none",
  };
}

export function toQuery({ rows, cols, m, k, n, overlap }: Settings): string {
  return `?rows=${rows}&cols=${cols}&m=${m}&k=${k}&n=${n}&overlap=${overlap}`;
}

export function canAnimate(settings: Settings): boolean {
  const { rows, cols, m, k, n } = settings;
  const cycles = (["os", "ws"] as const).map(
    (dataflow) => estimate({ ...settings, dataflow }, m, k, n).cycles,
  );
  return Math.max(rows, cols) <= MAX_ANIMATED_SIDE && Math.max(...cycles) <= MAX_ANIMATED_CYCLES;
}
