import "./style.css";
import { estimate } from "../sim/analytical";
import type { Recording } from "../sim/record";
import type { Counters, Dataflow } from "../sim/types";
import type { Request, Response } from "../worker";
import { ArrayView, MIN_CELL } from "./draw";
import { CrossoverMap, describe, MAP_SIZE } from "./explore";
import { macAt, read } from "./frame";
import { explain, NAMES } from "./reason";
import {
  canAnimate,
  fromQuery,
  MAX_ANIMATED_CYCLES,
  MAX_ANIMATED_SIDE,
  PRESETS,
  toQuery,
  type Settings,
} from "./settings";
import { drawTimeline, INSET } from "./timeline";

const DATAFLOWS = ["os", "ws"] as const;

function element<T extends HTMLElement>(id: string, type: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof type)) throw new Error(`#${id} is missing from index.html`);
  return found;
}

/** Create an element holding text or other nodes. */
function make<K extends keyof HTMLElementTagNameMap>(
  name: K,
  ...content: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(name);
  node.append(...content);
  return node;
}

const form = element("settings", HTMLFormElement);
const message = element("message", HTMLParagraphElement);
const player = element("player", HTMLDivElement);
const arrays = element("arrays", HTMLDivElement);
const scrubber = element("scrubber", HTMLInputElement);
const cursor = element("cursor", HTMLDivElement);
const lanes = element("lanes", HTMLDivElement);
const cycleText = element("cycle", HTMLOutputElement);
const playButton = element("play", HTMLButtonElement);
const race = element("race", HTMLParagraphElement);
const speed = element("speed", HTMLSelectElement);
const peRow = element("pe-row", HTMLSelectElement);
const peCol = element("pe-col", HTMLSelectElement);
const mapM = element("map-m", HTMLSelectElement);
const mapK = element("map-k", HTMLSelectElement);
const mapCanvas = element("map", HTMLCanvasElement);
const tabs = [element("tab-watch", HTMLButtonElement), element("tab-explore", HTMLButtonElement)];

const viewOf = (dataflow: Dataflow) => {
  const canvas = element(`${dataflow}-array`, HTMLCanvasElement);
  return {
    canvas,
    array: new ArrayView(canvas),
    state: element(`${dataflow}-state`, HTMLParagraphElement),
    timeline: element(`${dataflow}-timeline`, HTMLCanvasElement),
    inspector: element(`${dataflow}-pe`, HTMLDivElement),
  };
};
const views = { os: viewOf("os"), ws: viewOf("ws") };
const map = new CrossoverMap(mapCanvas);
const stillness = window.matchMedia("(prefers-reduced-motion: reduce)");

const worker = new Worker(new URL("../worker.ts", import.meta.url), { type: "module" });
let latest: Request;
let requests = 0;
let runs: Record<Dataflow, Recording> | null = null;
/** The shared clock. Its fraction is how far values have moved towards the next cycle. */
let position = 0;
let shownCycle = -1;
let frame = 0;

// Running a case

function load(settings: Settings): void {
  pause();
  latest = { id: ++requests, ...settings };
  runs = null;
  history.replaceState(null, "", toQuery(settings));
  for (const [name, value] of Object.entries(settings)) {
    const field = form.elements.namedItem(name);
    if (field instanceof HTMLInputElement || field instanceof HTMLSelectElement) {
      field.value = String(value);
    }
  }
  presetButtons.forEach((button, i) =>
    button.setAttribute("aria-pressed", String(toQuery(PRESETS[i].settings) === toQuery(settings))),
  );

  if (canAnimate(settings)) {
    message.textContent = "";
    worker.postMessage(latest);
    return;
  }
  player.hidden = true;
  message.textContent =
    `This case is too large to animate. The limit is a ${MAX_ANIMATED_SIDE}×${MAX_ANIMATED_SIDE} ` +
    `array and ${MAX_ANIMATED_CYCLES.toLocaleString("en")} cycles. The numbers below are analytical: ` +
    `they come from formulas, not a simulation.`;
  const { m, k, n } = settings;
  const [os, ws] = DATAFLOWS.map((dataflow) => estimate({ ...settings, dataflow }, m, k, n));
  showResult("Analytical", os, ws);
}

worker.onmessage = ({ data }: MessageEvent<Response>) => {
  if (data.id !== latest.id) return;
  if ("error" in data) {
    fail(`The simulation failed. Try another size. (${data.error})`);
    return;
  }
  runs = { os: data.os, ws: data.ws };
  player.hidden = false;
  // One past the slower side's last cycle, where both have finished.
  scrubber.max = String(Math.max(data.os.busy.length, data.ws.busy.length));
  fillSelect(peRow, 0, latest.rows - 1);
  fillSelect(peCol, 0, latest.cols - 1);
  element("shadow-key", HTMLLIElement).hidden = latest.overlap === "none";
  showResult("Simulated", data.os.counters, data.ws.counters);
  layout();
  moveTo(0);
  if (!stillness.matches) play();
};
worker.onerror = () => fail("The simulator could not start. Reload the page, or try another browser.");

function fail(text: string): void {
  player.hidden = true;
  message.textContent = text;
  element("reason", HTMLHeadingElement).textContent = "No result";
  element("caption", HTMLTableCaptionElement).textContent = "";
  element("results", HTMLTableSectionElement).replaceChildren();
  element("losses", HTMLDivElement).replaceChildren();
}

/** Offer first..last, keeping the current choice when it is still on offer. */
function fillSelect(select: HTMLSelectElement, first: number, last: number): void {
  const current = Number(select.value || first);
  const values = Array.from({ length: last - first + 1 }, (_, i) => String(first + i));
  select.replaceChildren(...values.map((value) => new Option(value)));
  select.value = String(current <= last ? current : first);
}

// The clock

const lastCycle = () => Number(scrubber.max);

function moveTo(next: number): void {
  if (!runs) return;
  position = Math.min(Math.max(next, 0), lastCycle());
  const selected = { row: Number(peRow.value), col: Number(peCol.value) };
  for (const dataflow of DATAFLOWS) {
    views[dataflow].array.draw(runs[dataflow], eased(position), selected);
  }
  const cycle = Math.floor(position);
  if (cycle !== shownCycle) showCycle(cycle);
}

/** Values rest for the first part of each cycle, then travel, so the numbers can be read. */
function eased(at: number): number {
  const cycle = Math.floor(at);
  if (stillness.matches) return cycle;
  const travel = Math.max(0, (at - cycle - 0.35) / 0.65);
  return cycle + travel * travel * (3 - 2 * travel);
}

function showCycle(cycle: number): void {
  if (!runs) return;
  shownCycle = cycle;
  scrubber.value = String(cycle);
  const along = cycle / lastCycle();
  cursor.style.transform = `translateX(${INSET + along * (lanes.clientWidth - 2 * INSET)}px)`;
  cycleText.textContent = `Cycle ${cycle} of ${lastCycle()}`;
  scrubber.setAttribute("aria-valuetext", cycleText.textContent);
  for (const dataflow of DATAFLOWS) {
    const run = runs[dataflow];
    const size = run.config.rows * run.config.cols;
    const finished = cycle >= run.busy.length;
    const status = finished
      ? `✓ Finished after ${run.busy.length} cycles`
      : `${run.phases[cycle]}, ${run.busy[cycle]} of ${size} PEs busy`;
    const text = `${status}, overlap=${run.config.overlap}`;
    views[dataflow].state.textContent = text;
    views[dataflow].state.classList.toggle("finished", finished);
    views[dataflow].canvas.setAttribute("aria-label", `${NAMES[dataflow]} array: ${text}`);
  }
  race.textContent = DATAFLOWS.map((dataflow) => {
    const run = runs?.[dataflow];
    return `${dataflow.toUpperCase()} ${run?.phases[cycle] ?? "finished ✓"}`;
  }).join(", ");
  inspect();
}

function play(): void {
  if (!runs) return;
  if (position >= lastCycle()) moveTo(0);
  playButton.textContent = "Pause";
  let before = performance.now();
  const step = (now: number) => {
    // A hidden tab stops the clock; do not leap ahead when it returns.
    const elapsed = Math.min(now - before, 100) / 1000;
    before = now;
    moveTo(position + elapsed * Number(speed.value));
    if (position >= lastCycle()) pause();
    else frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
}

function pause(): void {
  cancelAnimationFrame(frame);
  frame = 0;
  playButton.textContent = "Play";
}

const toggle = () => (frame ? pause() : play());

function stepBy(cycles: number): void {
  pause();
  moveTo(Math.floor(position) + cycles);
}

function layout(): void {
  if (!runs) return;
  const { cols } = latest;
  const half = (arrays.clientWidth - 20) / 2;
  const stacked = half < Math.max(300, ArrayView.widthFor(cols, MIN_CELL));
  arrays.classList.toggle("stacked", stacked);
  for (const dataflow of DATAFLOWS) {
    const view = views[dataflow];
    view.array.layout(runs[dataflow], stacked ? arrays.clientWidth : half);
    drawTimeline(view.timeline, runs[dataflow], lastCycle(), lanes.clientWidth);
    const { busy, folds } = runs[dataflow];
    view.timeline.setAttribute(
      "aria-label",
      `${NAMES[dataflow]}: ${folds.length} folds in ${busy.length} cycles, at most ` +
        `${Math.max(...busy)} PEs busy at once`,
    );
  }
  shownCycle = -1;
  moveTo(position);
}

// Inspector

function inspect(): void {
  if (!runs) return;
  const [row, col] = [Number(peRow.value), Number(peCol.value)];
  for (const dataflow of DATAFLOWS) {
    const run = runs[dataflow];
    const target = views[dataflow].inspector;
    const last = run.busy.length - 1;
    const labels: Record<string, string> = {
      a: "A, moving right",
      b: "B, moving down",
      acc: "acc, stays",
      weight: "B, stays",
      psum: "Partial sum, moving down",
      shadow: "Shadow register",
    };
    const list = make("dl");
    for (const bus of run.buses) {
      // The last weights are still in place once the array has finished.
      const at = bus === "weight" ? Math.min(shownCycle, last) : shownCycle;
      const value = read(run, bus, at, row * run.config.cols + col);
      list.append(make("dt", labels[bus]), make("dd", value === null ? "empty" : String(value)));
    }
    const mac = macAt(run, shownCycle, row, col);
    const sum = dataflow === "os" ? "acc" : "sum";
    const line = make("p");
    line.className = "mac";
    if (mac) {
      const [a, b] = [mac.a, mac.b].map((value) => (value < 0 ? `(${value})` : String(value)));
      line.append(
        make("b", `${sum} += A[${mac.m}][${mac.k}] × B[${mac.k}][${mac.n}]`),
        make("br"),
        `${mac.before} + ${a} × ${b} = ${mac.after}`,
      );
    } else {
      line.append(shownCycle > last ? "Finished." : "No multiply-add in this cycle.");
    }
    target.replaceChildren(list, line);
  }
}

// Result

function showResult(source: string, os: Counters, ws: Counters): void {
  const { rows, cols, m, k, n, overlap } = latest;
  element("reason", HTMLHeadingElement).textContent = explain(latest, os, ws);
  element("caption", HTMLTableCaptionElement).textContent =
    `${source}, ${rows}×${cols} array, M=${m}, K=${k}, N=${n}, overlap=${overlap}`;
  const size = rows * cols;
  const whole = (value: number) => value.toLocaleString("en");
  const share = (part: number, counters: Counters) => (100 * part) / (size * counters.cycles);
  const lines: [string, (counters: Counters) => string][] = [
    ["Cycles", (c) => whole(c.cycles)],
    ["PE utilization", (c) => `${share(c.macs, c).toFixed(2)}%`],
    ["Buffer accesses", (c) => whole(c.aReads + c.bReads + c.cWrites + c.psumReads)],
    ["A reads", (c) => whole(c.aReads)],
    ["B reads", (c) => whole(c.bReads)],
    ["C writes", (c) => whole(c.cWrites)],
    ["Partial-sum reads", (c) => whole(c.psumReads)],
  ];
  element("results", HTMLTableSectionElement).replaceChildren(
    ...lines.map(([name, value]) => {
      const header = make("th", name);
      header.scope = "row";
      return make("tr", header, make("td", value(os)), make("td", value(ws)));
    }),
  );

  const parts: [string, string, (counters: Counters) => number][] = [
    ["useful", "Useful work", (c) => c.macs],
    ["skew", "Skew", (c) => c.lostSkew],
    ["load", "Load or drain", (c) => c.lostLoadDrain],
    ["unfilled", "Unfilled PEs", (c) => c.lostUnfilled],
  ];
  element("losses", HTMLDivElement).replaceChildren(
    ...([[NAMES.os, os], [NAMES.ws, ws]] as const).map(([name, counters]) => {
      const bar = make("div");
      bar.className = "bar";
      const list = make("ul");
      for (const [style, label, part] of parts) {
        const percent = share(part(counters), counters);
        const piece = make("span");
        piece.className = style;
        piece.style.width = `${percent}%`;
        if (percent > 0) bar.append(piece);
        const swatch = make("i");
        swatch.className = style;
        list.append(make("li", swatch, `${label} ${percent.toFixed(1)}%`));
      }
      const loss = make("div", make("p", name), bar, list);
      loss.className = "loss";
      return loss;
    }),
  );
}

// Explore

function drawMap(): void {
  const [m, k] = [Number(mapM.value), Number(mapK.value)];
  const side = element("explore", HTMLDivElement);
  map.draw(latest, side.clientWidth, m, k);
  const text = describe({ ...latest, m, k });
  element("map-text", HTMLParagraphElement).textContent = `M = ${m}, K = ${k}. ${text}`;
  mapCanvas.setAttribute(
    "aria-label",
    `Map of the faster array for M and K from 1 to ${MAP_SIZE}. Use the M and K lists to read a point.`,
  );
  element("map-source", HTMLParagraphElement).textContent =
    `Analytical: the map comes from formulas, for a ${latest.rows}×${latest.cols} array with ` +
    `N = ${latest.n} and overlap=${latest.overlap}. Watching a case simulates it.`;
}

function watchPoint(): void {
  selectTab(0);
  load({ ...latest, m: Number(mapM.value), k: Number(mapK.value) });
  playButton.focus();
}

function selectTab(index: number): void {
  pause();
  tabs.forEach((tab, i) => {
    tab.setAttribute("aria-selected", String(i === index));
    tab.tabIndex = i === index ? 0 : -1;
  });
  element("watch", HTMLDivElement).hidden = index !== 0;
  element("explore", HTMLDivElement).hidden = index !== 1;
  if (index === 1) {
    mapM.value = String(Math.min(latest.m, MAP_SIZE));
    mapK.value = String(Math.min(latest.k, MAP_SIZE));
    drawMap();
  } else {
    layout();
  }
}

// Events

const presetButtons = PRESETS.map(({ name, settings }) => {
  const button = make("button", name);
  button.type = "button";
  button.addEventListener("click", () => load(settings));
  return button;
});
element("presets", HTMLDivElement).append(...presetButtons);
fillSelect(mapM, 1, MAP_SIZE);
fillSelect(mapK, 1, MAP_SIZE);

form.addEventListener("submit", (event) => {
  event.preventDefault();
  load(fromQuery(new URLSearchParams([...new FormData(form)].map(([k, v]) => [k, String(v)])).toString()));
});
element("share", HTMLButtonElement).addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    message.textContent = "Link copied.";
  } catch {
    message.textContent = `Copy this link: ${location.href}`;
  }
});
playButton.addEventListener("click", toggle);
element("back", HTMLButtonElement).addEventListener("click", () => stepBy(-1));
element("forward", HTMLButtonElement).addEventListener("click", () => stepBy(1));
scrubber.addEventListener("input", () => {
  pause();
  moveTo(Number(scrubber.value));
});
for (const select of [peRow, peCol]) {
  select.addEventListener("change", () => {
    inspect();
    moveTo(position);
    for (const { array } of Object.values(views)) array.reveal(Number(peCol.value));
  });
}
for (const dataflow of DATAFLOWS) {
  const { canvas, array } = views[dataflow];
  canvas.addEventListener("click", (event) => {
    const pe = runs && array.hit(event, runs[dataflow]);
    if (!pe) return;
    peRow.value = String(pe.row);
    peCol.value = String(pe.col);
    inspect();
    moveTo(position);
  });
}

for (const select of [mapM, mapK]) select.addEventListener("change", drawMap);
element("map-load", HTMLButtonElement).addEventListener("click", watchPoint);
mapCanvas.addEventListener("click", (event) => {
  const point = map.hit(event);
  if (!point) return;
  mapM.value = String(point.m);
  mapK.value = String(point.k);
  watchPoint();
});

tabs.forEach((tab, i) => {
  tab.addEventListener("click", () => selectTab(i));
  tab.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    selectTab(1 - i);
    tabs[1 - i].focus();
  });
});

document.addEventListener("click", ({ detail, target }) => {
  // After a mouse click, let go of the button so that Space plays instead of pressing it again.
  if (detail > 0 && target instanceof HTMLButtonElement) target.blur();
});

document.addEventListener("keydown", (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || element("watch", HTMLDivElement).hidden) return;
  const target = event.target instanceof HTMLElement ? event.target : document.body;
  // Leave keys alone where the focused control already uses them.
  if (event.key === " " && !target.closest("button, input:not([type=range]), select, summary, a")) {
    event.preventDefault();
    toggle();
  }
  const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
  if (step && !target.closest("input, select, [role=tab]")) {
    event.preventDefault();
    stepBy(step);
  }
});

let laidOutWidth = 0;
new ResizeObserver(([{ contentRect }]) => {
  if (contentRect.width === laidOutWidth) return;
  laidOutWidth = contentRect.width;
  if (element("watch", HTMLDivElement).hidden) drawMap();
  else layout();
}).observe(document.querySelector("main") ?? document.body);

load(fromQuery(location.search));
