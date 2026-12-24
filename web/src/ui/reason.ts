import type { Counters } from "../sim/types";
import type { Settings } from "./settings";

export const NAMES = { os: "Outputs stay", ws: "Weights stay" } as const;
const CHOICES = { os: "Holding the outputs", ws: "Holding the weights" } as const;

const some = (count: number, noun: string) =>
  `${count.toLocaleString("en")} ${noun}${count === 1 ? "" : "s"}`;

/** One or two sentences saying who wins and why. */
export function explain(settings: Settings, os: Counters, ws: Counters): string {
  const { rows, cols, m, k, n } = settings;
  const folds = (held: number) => Math.ceil(held / rows) * Math.ceil(n / cols);
  const sides = [
    { name: CHOICES.os, cycles: os.cycles, folds: folds(m), steps: k, held: `M = ${m}` },
    { name: CHOICES.ws, cycles: ws.cycles, folds: folds(k), steps: m, held: `K = ${k}` },
  ].sort((x, y) => x.cycles - y.cycles);
  const [winner, loser] = sides;

  if (winner.cycles === loser.cycles) {
    const why =
      m === k
        ? `M and K are equal, so both need ${some(winner.folds, "fold")} and stream ` +
          `${some(winner.steps, "step")} in ${winner.folds === 1 ? "it" : "each"}.`
        : "Different fold counts and stream lengths cost the same here.";
    return `It is a tie at ${some(winner.cycles, "cycle")}. ${why}`;
  }

  const lead = `${winner.name} wins by ${some(loser.cycles - winner.cycles, "cycle")}.`;
  if (winner.folds === loser.folds) {
    return (
      `${lead} Both need ${some(winner.folds, "fold")}, but its folds stream ` +
      `${some(winner.steps, "step")} instead of ${loser.steps}.`
    );
  }
  if (winner.folds < loser.folds) {
    return (
      `${lead} It needs ${some(winner.folds, "fold")} instead of ${loser.folds}, because ` +
      `${winner.held} fits on ${some(rows, "row")} in fewer passes than ${loser.held}.`
    );
  }
  return (
    `${lead} It needs more folds, ${winner.folds} instead of ${loser.folds}, but each streams ` +
    `${some(winner.steps, "step")} instead of ${loser.steps}.`
  );
}
