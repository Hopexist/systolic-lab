import type { Recording } from "../sim/record";
import type { Phase } from "../sim/types";
import { prepare, theme } from "./theme";

/** Half the scrubber thumb, so a cycle sits at the same x on the scrubber and on the charts. */
export const INSET = 8;
const PHASE_HEIGHT = 24;
const CHART_HEIGHT = 48;

/** One array's phases as a timing diagram, above its busy PEs in every cycle. */
export function drawTimeline(
  canvas: HTMLCanvasElement,
  run: Recording,
  lastCycle: number,
  width: number,
): void {
  const context = prepare(canvas, width, PHASE_HEIGHT + CHART_HEIGHT + 6);
  const color = run.config.dataflow === "os" ? theme.c : theme.b;
  // Cycle c is a bar centred on its scrubber position.
  const left = (cycle: number) =>
    Math.max(0, INSET + ((cycle - 0.5) / Math.max(1, lastCycle)) * (width - 2 * INSET));

  let start = 0;
  for (let cycle = 1; cycle <= run.phases.length; cycle++) {
    const boundary = run.folds.some((fold) => fold.start === cycle);
    if (cycle < run.phases.length && run.phases[cycle] === run.phases[start] && !boundary) continue;
    drawPhase(context, run.phases[start], left(start), Math.min(width, left(cycle)), color);
    start = cycle;
  }

  const size = run.config.rows * run.config.cols;
  const floor = PHASE_HEIGHT + 4 + CHART_HEIGHT;
  context.beginPath();
  context.moveTo(left(0), floor);
  run.busy.forEach((busy, cycle) => {
    const y = floor - (busy / size) * (CHART_HEIGHT - 2);
    context.lineTo(left(cycle), y);
    context.lineTo(Math.min(width, left(cycle + 1)), y);
  });
  context.lineTo(Math.min(width, left(run.busy.length)), floor);
  context.closePath();
  context.fillStyle = color;
  context.fill();
  context.strokeStyle = theme.muted;
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(0, floor + 0.5);
  context.lineTo(width, floor + 0.5);
  context.stroke();
}

/** A bus segment as timing diagrams draw it: slanted ends, with its name inside. */
function drawPhase(
  context: CanvasRenderingContext2D,
  phase: Phase,
  from: number,
  to: number,
  color: string,
): void {
  const slant = Math.min(5, (to - from) / 3);
  const [top, middle, bottom] = [1.5, PHASE_HEIGHT / 2, PHASE_HEIGHT - 1.5];
  context.beginPath();
  context.moveTo(from, middle);
  context.lineTo(from + slant, top);
  context.lineTo(to - slant, top);
  context.lineTo(to, middle);
  context.lineTo(to - slant, bottom);
  context.lineTo(from + slant, bottom);
  context.closePath();
  context.fillStyle = theme.die;
  context.fill();
  context.strokeStyle = color;
  context.lineWidth = 1.5;
  context.stroke();

  context.font = `13px ${theme.font}`;
  const room = to - from - 2 * slant - 4;
  const labelled = context.measureText(phase).width <= room;
  if (phase !== "compute" && !labelled) {
    // Too narrow for its name: level stripes, as load and drain have in the lost-cycle bar.
    context.save();
    context.clip();
    context.lineWidth = 1;
    context.beginPath();
    for (let y = 4.5; y < PHASE_HEIGHT; y += 4) {
      context.moveTo(from, y);
      context.lineTo(to, y);
    }
    context.stroke();
    context.restore();
  }
  if (!labelled) return;
  context.fillStyle = theme.ink;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(phase, (from + to) / 2, middle + 1);
}
