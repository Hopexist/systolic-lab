import { describe, expect, test } from "vitest";
import { estimate } from "../src/sim/analytical";
import { record } from "../src/sim/record";
import type { Dataflow, Matrix } from "../src/sim/types";
import { chainsAfter, isBusy, macAt, read } from "../src/ui/frame";
import { explain } from "../src/ui/reason";
import { canAnimate, fromQuery, PRESETS, toQuery, type Settings } from "../src/ui/settings";

const base: Settings = { rows: 4, cols: 4, m: 16, k: 4, n: 4, overlap: "none" };

const reason = (settings: Settings) => {
  const { m, k, n } = settings;
  const count = (dataflow: Dataflow) => estimate({ ...settings, dataflow }, m, k, n);
  return explain(settings, count("os"), count("ws"));
};

describe("shared links", () => {
  test("settings survive a round trip", () => {
    const settings: Settings = { rows: 3, cols: 5, m: 7, k: 9, n: 11, overlap: "shadow" };
    expect(fromQuery(toQuery(settings))).toEqual(settings);
  });

  test("an empty link opens the first preset", () => {
    expect(fromQuery("")).toEqual(PRESETS[0].settings);
  });

  test.each(["rows=0", "rows=257", "rows=2.5", "rows=x", "rows=", "overlap=full", "m=1e9"])(
    "ignores the bad value in %s",
    (query) => expect(fromQuery(query)).toEqual(PRESETS[0].settings),
  );
});

test("the first preset already shows a difference, and every preset can be animated", () => {
  expect(reason(PRESETS[0].settings)).not.toMatch(/tie/i);
  expect(PRESETS.map((preset) => canAnimate(preset.settings))).not.toContain(false);
});

describe("the reason for the winner", () => {
  test("fewer folds", () => {
    expect(reason(base)).toBe(
      "Holding the weights wins by 30 cycles. It needs 1 fold instead of 4, because K = 4 fits on 4 rows " +
        "in fewer passes than M = 16.",
    );
  });

  test("same folds, shorter stream", () => {
    expect(reason({ ...base, m: 1, k: 4 })).toBe(
      "Holding the weights wins by 3 cycles. Both need 1 fold, but its folds stream 1 step instead of 4.",
    );
  });

  test("more folds that are each shorter", () => {
    expect(reason({ rows: 32, cols: 32, m: 641, k: 784, n: 128, overlap: "none" })).toBe(
      "Holding the weights wins by 252 cycles. It needs more folds, 100 instead of 84, but each streams " +
        "641 steps instead of 784.",
    );
  });

  test("tie", () => {
    expect(reason({ ...base, m: 4 })).toBe(
      "It is a tie at 14 cycles. M and K are equal, so both need 1 fold and stream 4 steps in it.",
    );
    expect(reason({ ...base, rows: 1, cols: 1, m: 3, k: 9, n: 2, overlap: "shadow" })).toBe(
      "It is a tie at 55 cycles. Different fold counts and stream lengths cost the same here.",
    );
  });
});

const matrix = (rows: number, cols: number, offset: number): Matrix => ({
  rows,
  cols,
  data: Int8Array.from({ length: rows * cols }, (_, i) => ((i * 7 + offset) % 19) - 9),
});

describe.each(["os", "ws"] as const)("the drawn motion on %s", (dataflow) => {
  // M and K cover a full fold, a partial one, and a stream shorter than the array.
  test.each([
    ["none", 5, 7],
    ["shadow", 5, 7],
    ["shadow", 9, 2],
    ["shadow", 2, 9],
  ] as const)("ends each cycle where the registers do, overlap=%s M=%i K=%i", (overlap, m, k) => {
    const [rows, cols] = [4, 3];
    const run = record({ rows, cols, dataflow, overlap }, matrix(m, k, 1), matrix(k, 5, 4));
    let slides = 0;
    for (let cycle = 0; cycle + 1 < run.busy.length; cycle++) {
      for (const { bus, source, slides: moving } of chainsAfter(run, cycle)) {
        if (!moving) continue;
        for (let pe = cols; pe < rows * cols; pe++) {
          const arriving = source && read(run, source, cycle, pe - cols);
          expect(read(run, bus, cycle + 1, pe), `${bus} cycle ${cycle} PE ${pe}`).toBe(arriving);
          if (arriving !== null) slides++;
        }
      }
      for (let pe = 0; pe < rows * cols; pe++) {
        if (pe % cols === 0) continue;
        expect(read(run, "a", cycle + 1, pe)).toBe(read(run, "a", cycle, pe - 1));
      }
    }
    expect(slides).toBeGreaterThan(0);
  });

  test("a shadow register that is not drawn moving does not change", () => {
    const run = record({ rows: 4, cols: 3, dataflow, overlap: "shadow" }, matrix(9, 7, 1), matrix(7, 5, 4));
    for (let cycle = 0; cycle + 1 < run.busy.length; cycle++) {
      const shadow = chainsAfter(run, cycle).find(({ bus }) => bus === "shadow");
      if (shadow?.slides) continue;
      for (let pe = 0; pe < 12; pe++) {
        expect(read(run, "shadow", cycle + 1, pe), `cycle ${cycle}`).toBe(read(run, "shadow", cycle, pe));
      }
    }
  });
});

describe.each(["os", "ws"] as const)("the inspector on %s", (dataflow) => {
  test.each(["none", "shadow"] as const)("names every MAC once, overlap=%s", (overlap) => {
    const [m, k, n] = [5, 7, 6];
    const [a, b] = [matrix(m, k, 1), matrix(k, n, 4)];
    const run = record({ rows: 4, cols: 3, dataflow, overlap }, a, b);
    const seen = new Set<string>();

    run.busy.forEach((busy, cycle) => {
      let found = 0;
      for (let pe = 0; pe < 12; pe++) {
        const mac = macAt(run, cycle, Math.floor(pe / 3), pe % 3);
        expect(mac !== null).toBe(isBusy(run, cycle, pe));
        if (!mac) continue;
        found++;
        seen.add(`${mac.m},${mac.k},${mac.n}`);
        expect(mac.a).toBe(a.data[mac.m * k + mac.k]);
        expect(mac.b).toBe(b.data[mac.k * n + mac.n]);
        expect(mac.before + mac.a * mac.b).toBe(mac.after);
      }
      expect(found).toBe(busy);
    });

    expect(seen.size).toBe(m * k * n);
  });
});
