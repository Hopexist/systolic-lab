const style = getComputedStyle(document.documentElement);
const token = (name: string) => style.getPropertyValue(`--${name}`).trim();

/** Canvas colours and type, read from the CSS custom properties so there is one source. */
export const theme = {
  font: token("font"),
  ink: token("ink"),
  muted: token("muted"),
  line: token("line"),
  die: token("die"),
  lit: token("lit"),
  a: token("matrix-a"),
  b: token("matrix-b"),
  c: token("matrix-c"),
};

/** Size a canvas for the screen's pixel density and return a context that works in CSS pixels. */
export function prepare(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
): CanvasRenderingContext2D {
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("this browser cannot draw on a canvas");
  context.scale(ratio, ratio);
  return context;
}

/** Diagonal stripes inside a rectangle, for anything that must not rely on colour alone. */
export function hatch(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  gap: number,
): void {
  context.save();
  context.beginPath();
  context.rect(x, y, width, height);
  context.clip();
  context.beginPath();
  for (let at = x - height; at < x + width; at += gap) {
    context.moveTo(at, y + height);
    context.lineTo(at + height, y);
  }
  context.stroke();
  context.restore();
}
