interface RasterFrame {
  width: number;
  height: number;
  ratio: number;
  verticalRatio?: number;
  origin: number;
  spacing: number;
  key: string;
}

const sameSpacing = (a: number, b: number) =>
  Math.abs(a - b) <= 1e-10 * Math.max(1, Math.abs(a), Math.abs(b));

/** A transparent three-viewport strip. Native chart canvases still need a blit after clearing. */
export class CalendarPanRaster {
  private entry: { frame: RasterFrame; canvas: HTMLCanvasElement } | null = null;
  private cancelPending: (() => void) | null = null;
  private pendingOrigin: number | null = null;
  private settledOrigin: number | null = null;

  constructor(
    private readonly createCanvas: () => HTMLCanvasElement | null = () =>
      typeof document === "undefined" ? null : document.createElement("canvas"),
    private readonly requestUpdate: () => void = () => {},
    private readonly schedule: (callback: () => void) => () => void = (callback) => {
      const timer = setTimeout(callback, 100);
      return () => clearTimeout(timer);
    }
  ) {}

  paint(
    context: CanvasRenderingContext2D,
    frame: RasterFrame,
    draw: (context: CanvasRenderingContext2D, padding: number) => void,
    stretchHeight = frame.height
  ): boolean {
    const { width, height, ratio, origin, spacing, key } = frame;
    const verticalRatio = frame.verticalRatio ?? ratio;
    if (
      ![width, height, ratio, verticalRatio, origin, spacing].every(Number.isFinite) ||
      width <= 0 ||
      height <= 0 ||
      ratio <= 0 ||
      verticalRatio <= 0 ||
      spacing <= 0 ||
      Math.ceil(width * 3 * ratio) > 32767
    ) {
      this.clear();
      return false;
    }
    let entry = this.entry;
    if (
      !entry ||
      entry.frame.width !== width ||
      entry.frame.height !== height ||
      entry.frame.ratio !== ratio ||
      (entry.frame.verticalRatio ?? entry.frame.ratio) !== verticalRatio ||
      entry.frame.key !== key ||
      !sameSpacing(entry.frame.spacing, spacing) ||
      this.shouldRefill(origin, width, entry.frame.origin)
    ) {
      this.clear();
      const canvas = this.createCanvas();
      if (!canvas) return false;
      canvas.width = Math.ceil(width * ratio) * 3;
      canvas.height = Math.ceil(height * verticalRatio);
      const target = canvas.getContext("2d");
      if (!target) return false;
      target.scale(ratio, verticalRatio);
      draw(target, Math.ceil(width * ratio) / ratio);
      entry = { canvas, frame: { ...frame } };
      this.entry = entry;
    }
    // Keep vertical strokes aligned to physical pixels, including fractional DPR.
    const shift = Math.round((origin - entry.frame.origin) * ratio);
    const sourceX = Math.ceil(width * ratio) - shift;
    const smoothing = context.imageSmoothingEnabled;
    context.imageSmoothingEnabled = false;
    context.drawImage(
      entry.canvas,
      sourceX,
      0,
      width * ratio,
      height * verticalRatio,
      0,
      0,
      width,
      stretchHeight
    );
    context.imageSmoothingEnabled = smoothing;
    return true;
  }

  clear(): void {
    this.cancelRefill();
    if (this.entry) {
      this.entry.canvas.width = 0;
      this.entry.canvas.height = 0;
      this.entry = null;
    }
  }

  private cancelRefill(): void {
    this.cancelPending?.();
    this.cancelPending = null;
    this.pendingOrigin = null;
    this.settledOrigin = null;
  }

  private shouldRefill(origin: number, width: number, previousOrigin: number): boolean {
    const distance = Math.abs(origin - previousOrigin);
    // Text starts entering the viewport before its center reaches the edge of the strip.
    const coverageLimit = Math.max(0, width - 128);
    if (distance > 0 && distance >= coverageLimit) return true;
    if (distance <= width / 2) {
      this.cancelRefill();
      return false;
    }
    // Keep moving the existing pixels during a gesture. Refill immediately before coverage ends.
    if (this.settledOrigin === origin) return true;
    if (this.pendingOrigin !== origin) {
      this.cancelRefill();
      this.pendingOrigin = origin;
      this.cancelPending = this.schedule(() => {
        this.cancelPending = null;
        this.pendingOrigin = null;
        this.settledOrigin = origin;
        this.requestUpdate();
      });
    }
    return false;
  }
}
