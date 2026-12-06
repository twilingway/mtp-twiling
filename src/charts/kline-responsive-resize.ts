import { DomPosition } from "klinecharts";
import type { Chart } from "klinecharts";
import type { UserCameraEvents } from "./camera-events.js";

type ResizeChart = Pick<
  Chart,
  | "getSize"
  | "getDataList"
  | "getBarSpace"
  | "getOffsetRightDistance"
  | "convertToPixel"
  | "scrollByDistance"
  | "resize"
>;

function latestGeometry(chart: ResizeChart) {
  const data = chart.getDataList(),
    width = chart.getSize("candle_pane", DomPosition.Main)?.width,
    spacing = chart.getBarSpace(),
    distance = chart.getOffsetRightDistance();
  if (
    !data.length ||
    !width ||
    width <= 0 ||
    !Number.isFinite(width) ||
    !Number.isFinite(spacing) ||
    spacing <= 0
  )
    return null;
  const pixels = chart.convertToPixel(
      { dataIndex: data.length - 1 },
      { paneId: "candle_pane", absolute: false }
    ),
    pixel = Array.isArray(pixels) ? pixels[0] : pixels;
  if (typeof pixel?.x !== "number" || !Number.isFinite(pixel.x)) return null;
  // Installed KLine floors width - rightDistance - halfBar. Retain the unrounded anchor.
  const exactX = width - distance - spacing / 2;
  return {
    width,
    spacing,
    x: pixel.x,
    exactX:
      Number.isFinite(distance) && distance >= 0 && Math.abs(exactX - pixel.x) < 1.01
        ? exactX
        : pixel.x,
    count: data.length,
    tail: data.at(-1)!.timestamp
  };
}

/** Resizing keeps an already visible latest bar at its relative X; intentional offscreen pans remain intact. */
export function attachKlineResponsiveResize(
  chart: ResizeChart,
  container: HTMLElement,
  camera: Pick<UserCameraEvents, "programmatic">,
  layout: (resize: (active?: boolean) => boolean) => void
): ResizeObserver & { restoredView: () => void } {
  let disposed = false,
    restorationEpoch = 0;
  const observer = new ResizeObserver(() => {
    if (disposed) return;
    camera.programmatic(() => {
      const before = latestGeometry(chart),
        epoch = restorationEpoch;
      let resized = false;
      layout((active = true) => {
        if (!disposed && active) {
          chart.resize();
          resized = true;
          return true;
        }
        return false;
      });
      if (
        !resized ||
        disposed ||
        !before ||
        restorationEpoch !== epoch ||
        before.x < 0 ||
        before.x > before.width
      )
        return;
      const after = latestGeometry(chart);
      if (
        !after ||
        after.width === before.width ||
        after.spacing !== before.spacing ||
        after.count !== before.count ||
        after.tail !== before.tail
      )
        return;
      const distance = after.width * (before.exactX / before.width) - after.exactX;
      if (Math.abs(distance) > 0.01) chart.scrollByDistance(distance, 0);
    });
  });
  const disconnect = observer.disconnect.bind(observer);
  observer.disconnect = () => {
    disposed = true;
    disconnect();
  };
  observer.observe(container);
  return Object.assign(observer, {
    restoredView: () => {
      restorationEpoch++;
    }
  });
}
