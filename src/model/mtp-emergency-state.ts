import type { MtpRasterFrame } from "./mtp-raster-types.js";

/** Fixed-size metadata only: no history traversal, SDK callbacks or retained canvas. */
export function emergencyState(source: MtpRasterFrame): unknown[] | null {
  const { model, scope, mode } = source;
  const size = scope.bitmapSize,
    context = scope.context;
  if (
    source.uniformX !== "lightweight" ||
    (mode !== 0 && mode !== 2 && mode !== 3) ||
    !size ||
    ![size.width, size.height, scope.horizontalPixelRatio, scope.verticalPixelRatio].every(
      Number.isFinite
    ) ||
    !Number.isInteger(size.width) ||
    !Number.isInteger(size.height) ||
    size.width <= 0 ||
    size.height <= 0 ||
    size.width > 4096 ||
    size.height > 4096 ||
    size.width * size.height > 4 * 1024 * 1024 ||
    scope.horizontalPixelRatio <= 0 ||
    scope.verticalPixelRatio <= 0 ||
    context.globalCompositeOperation !== "source-over" ||
    context.filter !== "none" ||
    context.shadowBlur !== 0 ||
    context.shadowOffsetX !== 0 ||
    context.shadowOffsetY !== 0 ||
    !model.periods.length ||
    model.periods.length > 2048 ||
    !model.data.length ||
    !Number.isFinite(source.from) ||
    !Number.isFinite(source.to)
  )
    return null;
  return [
    model,
    model.data,
    model.prefix,
    Reflect.get(model, "sma"),
    model.revision,
    model.resetRevision,
    model.data.length,
    model.data[0]?.timestamp,
    model.data.at(-1)?.timestamp,
    model.data.at(-1)?.close,
    model.styleKey,
    mode,
    size.width,
    size.height,
    scope.horizontalPixelRatio,
    scope.verticalPixelRatio,
    context.lineCap,
    context.lineJoin,
    context.miterLimit,
    context.shadowColor,
    ...model
      .paintStyles()
      .flatMap((style) => [style.period, style.color, style.width, style.opacity])
  ];
}
export function sameEmergencyState(left: unknown[] | null, right: unknown[] | null): boolean {
  return (
    left !== null &&
    right !== null &&
    left.length === right.length &&
    left.every((value, index) => Object.is(value, right[index]))
  );
}
