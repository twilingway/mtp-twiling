import type { DrawingGeometryOptions, DrawingProjector, drawingGeometry } from "./drawing-model.js";
import type { DrawingDataContext } from "./drawing-study-geometry.js";
import type { DrawingDraft, DrawingPoint, PixelPoint } from "./types.js";

export type DrawingControlCorner = 0 | 1 | 2 | 3;
export type DrawingDerivedTarget =
  | { kind: "derived"; tool: "parallelChannel"; role: "corner"; index: DrawingControlCorner }
  | { kind: "derived"; tool: "parallelChannel"; role: "midpoint"; index: 0 | 1 }
  | { kind: "derived"; tool: "rectangle" | "gannBox"; role: "corner"; index: DrawingControlCorner }
  | { kind: "derived"; tool: "rectangle"; role: "edge"; index: DrawingControlCorner }
  | {
      kind: "derived";
      tool: "flatTopBottom" | "disjointChannel";
      role: "corner";
      index: DrawingControlCorner;
    }
  | { kind: "derived"; tool: "ellipse"; role: "diameter" | "minor"; index: 0 | 1 }
  | { kind: "derived"; tool: "rotatedRectangle"; role: "centerline"; index: 0 | 1 }
  | { kind: "derived"; tool: "rotatedRectangle"; role: "width" }
  | {
      kind: "derived";
      tool: "longPosition" | "shortPosition";
      role: "entry" | "width" | "stop" | "target";
    }
  | { kind: "derived"; tool: "emoji"; role: "size" | "rotation"; index: DrawingControlCorner }
  | { kind: "derived"; tool: "table"; role: "corner"; index: DrawingControlCorner }
  | { kind: "derived"; tool: "table"; role: "column" | "row"; index: number }
  | { kind: "derived"; tool: "signpost"; role: "height" }
  | { kind: "derived"; tool: "text" | "callout"; role: "width" }
  | {
      kind: "derived";
      tool: "horizontalStraightLine" | "verticalStraightLine";
      role: "axis";
    }
  | { kind: "derived"; tool: "gannFixedSquare"; role: "endpoint"; index: 0 | 1 }
  | { kind: "derived"; tool: "trendAngle"; role: "endpoint" }
  | { kind: "derived"; tool: "anchoredVwap" | "anchoredVolumeProfile"; role: "time" }
  | {
      kind: "derived";
      tool: "fixedRangeVolumeProfile" | "regressionTrend";
      role: "time";
      index: 0 | 1;
    };

export type DrawingEditTarget =
  | { kind: "body" }
  | { kind: "anchor"; index: number }
  | DrawingDerivedTarget
  | { kind: "annotation"; legacyHandle: number };

export type DrawingControlCursor =
  | "move"
  | "pointer"
  | "crosshair"
  | "ew-resize"
  | "ns-resize"
  | "nesw-resize"
  | "nwse-resize"
  | "grab"
  | "grabbing";

export interface DrawingEditControl {
  /** Stable semantic identity, independent of stored-anchor and array positions. */
  id: string;
  target: DrawingEditTarget;
  pixel: PixelPoint;
  shape: "circle" | "square" | "selection";
  cursor: DrawingControlCursor;
  /** False denotes an interactive hit zone that must not paint a marker. */
  visible?: boolean;
  /** Optional linear hit zone; it does not add a visible marker or stored anchor. */
  hitSegment?: readonly [PixelPoint, PixelPoint];
  axisPoint?: DrawingPoint;
}

export interface DrawingControlProjection {
  pointToPixel(point: DrawingPoint): PixelPoint | null | undefined;
  pixelToPoint(x: number, y: number): DrawingPoint | null | undefined;
}

export interface DrawingControlLayoutInput extends DrawingGeometryOptions {
  drawing: DrawingDraft;
  project: DrawingProjector;
  width: number;
  height: number;
  geometry?: NonNullable<ReturnType<typeof drawingGeometry>>;
  inverse?: DrawingControlProjection["pixelToPoint"];
}

export interface DrawingControlEditInput {
  original: DrawingDraft;
  target: DrawingEditTarget;
  width: number;
  height: number;
  geometry?: NonNullable<ReturnType<typeof drawingGeometry>>;
  measureText?: DrawingGeometryOptions["measureText"];
  startPixel: PixelPoint;
  currentPixel: PixelPoint;
  snappedPoint: DrawingPoint | null;
  projection: DrawingControlProjection;
  /** Optional finite, nonnegative projection tolerance in CSS pixels; omitted uses family default. */
  pixelTolerance?: number;
  priceStep?: number | null;
  market?: DrawingDataContext;
}

/** Undefined delegates; null rejects an invalid preview; the original draft restores a valid no-op. */
export type DrawingControlEditResult = DrawingDraft | null | undefined;
export type DrawingControlFamilyLayout = (
  input: DrawingControlLayoutInput
) => DrawingEditControl[] | undefined;
export type DrawingControlFamilyEdit = (input: DrawingControlEditInput) => DrawingControlEditResult;
