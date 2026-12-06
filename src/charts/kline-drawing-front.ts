import type { ChartOptions, DrawingSpace } from "./adapter.js";

/** One surface covers all panes; every callback receives a pane-local clipped canvas. */
export function paintKlineDrawingFront(
  canvas: HTMLCanvasElement,
  spaces: readonly DrawingSpace[],
  paint: ChartOptions["paint"],
  paintPrice: (ctx: CanvasRenderingContext2D, width: number, height: number) => void
): void {
  const width = Math.max(0, ...spaces.map(({ bounds }) => bounds.left + bounds.width)),
    height = Math.max(0, ...spaces.map(({ bounds }) => bounds.top + bounds.height)),
    dpr = devicePixelRatio || 1;
  const pixelWidth = Math.round(width * dpr),
    pixelHeight = Math.round(height * dpr);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  for (const space of spaces) {
    const b = space.bounds;
    ctx.save();
    try {
      ctx.translate(b.left, b.top);
      ctx.beginPath();
      ctx.rect(0, 0, b.width, b.height);
      ctx.clip();
      if (!space.binding) paintPrice(ctx, b.width, b.height);
      paint(ctx, b.width, b.height, space.pointToPixel, "front", space);
    } finally {
      ctx.restore();
    }
  }
}
