import type { DrawingEditControl } from "./drawing-control-types.js";

/** Editing markers are presentation only and never augment construction geometry. */
export function paintDrawingEditControls(
  ctx: CanvasRenderingContext2D,
  controls: readonly DrawingEditControl[],
  radius: number
): void {
  ctx.fillStyle = "#131722";
  ctx.strokeStyle = "#2962ff";
  ctx.lineWidth = 2;
  for (const control of controls) {
    if (control.visible === false) continue;
    const { x, y } = control.pixel;
    ctx.beginPath();
    if (control.shape === "square") ctx.rect(x - radius, y - radius, radius * 2, radius * 2);
    else ctx.arc(x, y, radius, 0, Math.PI * 2);
    if (control.shape !== "selection") ctx.fill();
    ctx.stroke();
  }
}
