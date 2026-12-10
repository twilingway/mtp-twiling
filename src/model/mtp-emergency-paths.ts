import { paintEmergencyGeometry, visitEmergencyLine } from "./mtp-emergency-geometry.js";
import type { MtpEmergencyGeometry } from "./mtp-emergency-geometry.js";

interface WindowPaths {
  start: number;
  end: number;
  paths: Path2D[];
  vertices: number;
}
interface PathPaint {
  vertices: number;
  prepared: boolean;
  hit: boolean;
}

/** Two native windows per geometry; owns paths, never SDK callbacks or a canvas. */
export class MtpEmergencyPaths {
  private windows: WindowPaths[] = [];
  draw(
    context: CanvasRenderingContext2D,
    frame: MtpEmergencyGeometry,
    view: { dx: number; dy: number; start: number; end: number },
    clips?: readonly { x: number; width: number }[],
    antialias = 1
  ): PathPaint {
    if (typeof Path2D !== "function")
      return {
        vertices: paintEmergencyGeometry(context, frame, view, clips, antialias),
        prepared: false,
        hit: false
      };
    let paths = this.windows.find((entry) => entry.start === view.start && entry.end === view.end);
    const hit = paths !== undefined;
    // A cold narrow strip keeps the pruned path rather than compiling a full fan.
    if (!paths && clips)
      return {
        vertices: paintEmergencyGeometry(context, frame, view, clips, antialias),
        prepared: false,
        hit: false
      };
    if (!paths) {
      paths = { start: view.start, end: view.end, paths: [], vertices: 0 };
      for (const line of frame.lines) {
        const path = new Path2D();
        let begun = false;
        visitEmergencyLine(frame, line, view, (x, y) => {
          if (!Number.isFinite(x) || !Number.isFinite(y)) {
            begun = false;
            return;
          }
          if (begun) path.lineTo(x, y);
          else {
            path.moveTo(x, y);
            begun = true;
          }
          paths!.vertices++;
        });
        paths.paths.push(path);
      }
    }
    this.windows = [paths, ...this.windows.filter((entry) => entry !== paths)].slice(0, 2);
    context.translate(view.dx, view.dy);
    context.setLineDash([]);
    for (let index = 0; index < frame.lines.length; index++) {
      const style = frame.lines[index]!.style;
      context.strokeStyle = style.color;
      context.lineWidth = style.width;
      context.globalAlpha = style.opacity;
      context.stroke(paths.paths[index]!);
    }
    return { vertices: paths.vertices, prepared: !hit, hit };
  }
}
