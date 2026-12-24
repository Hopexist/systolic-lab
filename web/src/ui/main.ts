import "./style.css";
import { estimate } from "../sim/analytical";
import type { Recording } from "../sim/record";
import type { ArrayConfig, Counters, Dataflow, Overlap } from "../sim/types";
import type { Request, Response } from "../worker";
import { drawArray } from "./draw";

const MAX_ANIMATED_SIDE = 16;
const MAX_ANIMATED_CYCLES = 5000;

function element<T extends HTMLElement>(id: string, type: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof type)) throw new Error(`#${id} is missing from index.html`);
  return found;
}

const form = element("settings", HTMLFormElement);
const message = element("message", HTMLParagraphElement);
const player = element("player", HTMLElement);
const scrubber = element("scrubber", HTMLInputElement);
const cycleText = element("cycle", HTMLOutputElement);
const playButton = element("play", HTMLButtonElement);
const speed = element("speed", HTMLSelectElement);
const caption = element("caption", HTMLTableCaptionElement);
const results = element("results", HTMLTableSectionElement);
const views = {
  os: { canvas: element("os-array", HTMLCanvasElement), text: element("os-state", HTMLParagraphElement) },
  ws: { canvas: element("ws-array", HTMLCanvasElement), text: element("ws-state", HTMLParagraphElement) },
};

const worker = new Worker(new URL("../worker.ts", import.meta.url), { type: "module" });
let runs: Record<Dataflow, Recording> | null = null;
let latest: Request;
let requests = 0;
let timer: number | undefined;

function settings(): Request {
  const data = new FormData(form);
  const number = (name: string) => Number(data.get(name));
  return {
    id: ++requests,
    rows: number("rows"),
    cols: number("cols"),
    m: number("m"),
    k: number("k"),
    n: number("n"),
    overlap: data.get("overlap") as Overlap,
  };
}

function start(): void {
  latest = settings();
  const { rows, cols, m, k, n, overlap } = latest;
  pause();
  runs = null;
  player.hidden = true;

  const forms = (["os", "ws"] as const).map((dataflow) => {
    const config: ArrayConfig = { rows, cols, overlap, dataflow };
    return estimate(config, m, k, n);
  });
  const cycles = Math.max(...forms.map((form) => form.cycles));
  if (Math.max(rows, cols) > MAX_ANIMATED_SIDE || cycles > MAX_ANIMATED_CYCLES) {
    message.textContent =
      `Too large to animate (limit ${MAX_ANIMATED_SIDE}x${MAX_ANIMATED_SIDE} and ` +
      `${MAX_ANIMATED_CYCLES.toLocaleString()} cycles). These numbers are analytical, not simulated.`;
    showResults("Analytical", latest, forms[0], forms[1]);
    return;
  }
  message.textContent = "Simulating…";
  worker.postMessage(latest);
}

worker.onmessage = ({ data }: MessageEvent<Response>) => {
  if (data.id !== latest.id) return;
  if ("error" in data) {
    message.textContent = `The simulation failed: ${data.error}`;
    results.replaceChildren();
    caption.textContent = "No results";
    return;
  }
  runs = { os: data.os, ws: data.ws };
  message.textContent = "";
  player.hidden = false;
  scrubber.max = String(Math.max(data.os.busy.length, data.ws.busy.length) - 1);
  showResults("Simulated", latest, data.os.counters, data.ws.counters);
  show(0);
};
worker.onerror = () => {
  message.textContent = "The simulator could not start in this browser.";
};

function showResults(source: string, request: Request, os: Counters, ws: Counters): void {
  const { rows, cols, m, k, n, overlap } = request;
  caption.textContent = `${source}: ${rows}x${cols} array, M=${m} K=${k} N=${n}, overlap=${overlap}`;
  const whole = (value: number) => value.toLocaleString();
  const useful = (c: Counters) => `${((100 * c.macs) / (rows * cols * c.cycles)).toFixed(2)}%`;
  const lines: [string, string, string][] = [
    ["Cycles", whole(os.cycles), whole(ws.cycles)],
    ["PE utilization", useful(os), useful(ws)],
    ["MACs", whole(os.macs), whole(ws.macs)],
    ["A reads", whole(os.aReads), whole(ws.aReads)],
    ["B reads", whole(os.bReads), whole(ws.bReads)],
    ["C writes", whole(os.cWrites), whole(ws.cWrites)],
    ["C partial-sum reads", whole(os.psumReads), whole(ws.psumReads)],
  ];
  results.replaceChildren(
    ...lines.map(([name, ...values]) => {
      const row = document.createElement("tr");
      const header = document.createElement("th");
      header.scope = "row";
      header.textContent = name;
      row.append(header);
      for (const value of values) row.insertCell().textContent = value;
      return row;
    }),
  );
}

function show(cycle: number): void {
  if (!runs) return;
  const last = Number(scrubber.max);
  const at = Math.min(Math.max(cycle, 0), last);
  scrubber.value = String(at);
  cycleText.textContent = `Cycle ${at} of ${last}`;
  for (const dataflow of ["os", "ws"] as const) {
    const run = runs[dataflow];
    const { canvas, text } = views[dataflow];
    drawArray(canvas, run, at);
    text.textContent =
      at < run.busy.length
        ? `${run.phases[at]}, ${run.busy[at]} of ${run.config.rows * run.config.cols} PEs busy`
        : `finished after ${run.busy.length} cycles`;
  }
  if (at === last) pause();
}

function pause(): void {
  window.clearInterval(timer);
  timer = undefined;
  playButton.textContent = "Play";
}

function play(): void {
  if (scrubber.value === scrubber.max) show(0);
  playButton.textContent = "Pause";
  timer = window.setInterval(() => show(Number(scrubber.value) + 1), 1000 / Number(speed.value));
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  start();
});
playButton.addEventListener("click", () => (timer === undefined ? play() : pause()));
speed.addEventListener("change", () => {
  if (timer === undefined) return;
  pause();
  play();
});
scrubber.addEventListener("input", () => {
  pause();
  show(Number(scrubber.value));
});
for (const [id, step] of [["back", -1], ["forward", 1]] as const) {
  element(id, HTMLButtonElement).addEventListener("click", () => {
    pause();
    show(Number(scrubber.value) + step);
  });
}

start();
