import { parseChartViewKey } from "../charts/view-camera.js";
import { isTimeframe } from "./backup-format.js";
import type { ChartView } from "./types.js";

export interface CameraRecoveryTarget {
  owner: string;
  key: string;
  /** Primary has no slot; auxiliary slots are 2..16. */
  slot?: number;
}
export interface CameraRecoveryPlan {
  target: CameraRecoveryTarget;
  view: ChartView;
  sharedId: string;
  viewId: string;
  existingIds: string[];
  symbol: string;
  timeframe: string;
}

/** Exact identifiers only. No prefix deletion or owner-wide migration is allowed. */
export function planCameraRecovery(target: CameraRecoveryTarget): CameraRecoveryPlan {
  const { owner, key, slot } = target;
  const source = typeof key === "string" ? parseChartViewKey(key) : null;
  const range = typeof key === "string" ? Number(key.split(":").at(-1)) : NaN;
  if (
    typeof owner !== "string" ||
    !/^[A-Za-z0-9_-]{1,200}$/.test(owner) ||
    owner === "guest" ||
    !source ||
    !["tradingview", "kline"].includes(source.engine) ||
    !isTimeframe(source.timeframe) ||
    !Number.isInteger(range) ||
    range < 1 ||
    range > 3650 ||
    (slot !== undefined && (!Number.isInteger(slot) || slot < 2 || slot > 16))
  )
    throw new Error("Некорректная цель восстановления вида.");
  const physical = `profile-v2:${owner}`;
  const sharedId =
    slot === undefined
      ? `chart-camera:${physical}:${source.engine}`
      : `workspace-camera-shared:${JSON.stringify([owner, slot, source.engine])}`;
  const viewId =
    slot === undefined
      ? `view:${physical}:${key}`
      : `workspace-camera:${JSON.stringify([owner, slot, key])}`;
  return {
    target: { owner, key, ...(slot === undefined ? {} : { slot }) },
    // KLine keeps its own native initial range and offset units.
    view: source.engine === "tradingview" ? { camera: { barSpace: 6, rightOffsetBars: 8 } } : {},
    sharedId,
    viewId,
    existingIds:
      slot === undefined
        ? [
            `view:${owner}:${key}`,
            `${sharedId}:${source.timeframe}`,
            `chart-camera:${owner}:${source.engine}`,
            `chart-camera:${owner}:${source.engine}:${source.timeframe}`
          ]
        : [
            `workspace-camera-shared:${JSON.stringify([owner, slot, source.symbol, source.engine])}`
          ],
    symbol: source.symbol,
    timeframe: source.timeframe
  };
}
