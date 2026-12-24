import { expect, test } from "vitest";
import { LANES, type Lane } from "../src/ui/lanes";

/** A gap between two lanes' marks, in cells, when both are `moved` of the way to the next PE. */
function gap(one: Lane, two: Lane, moved: number): number {
  let least = Infinity;
  const at = (lane: Lane, axis: "x" | "y") => lane[axis] + (lane.moves === axis ? moved : 0);
  // Neighbouring PEs hold the same marks one cell away.
  for (const dx of [-1, 0, 1]) {
    for (const dy of [-1, 0, 1]) {
      const x = Math.abs(at(one, "x") - at(two, "x") + dx) - (one.width + two.width) / 2;
      const y = Math.abs(at(one, "y") - at(two, "y") + dy) - (one.height + two.height) / 2;
      least = Math.min(least, Math.max(x, y));
    }
  }
  return least;
}

const { right, down, still, shadow } = LANES;

test.each([
  ["A and the centre value", right, still],
  ["the value moving down and the centre value", down, still],
  ["the shadow register and the centre value", shadow, still],
  ["A and the value moving down", right, down],
  ["A and the shadow register", right, shadow],
  ["A and a shadow register at rest", right, { ...shadow, moves: null }],
  ["the value moving down and the shadow register", down, shadow],
])("%s never touch while moving", (_, one, two) => {
  const gaps = Array.from({ length: 101 }, (_, i) => gap(one, two, i / 100));
  expect(Math.min(...gaps)).toBeGreaterThan(0);
});
