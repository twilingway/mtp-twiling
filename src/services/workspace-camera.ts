import { isChartView, isTimeframe } from "../model/backup-format.js";
import { isInstrumentSymbol } from "../model/instrument-symbol.js";
import type { ChartCamera, ChartView } from "../model/types.js";
import { chooseChartView, isChartCamera, parseChartViewKey } from "../charts/view-camera.js";

interface SharedView {
  symbol: string;
  timeframe: string;
  camera: ChartCamera;
  key?: string;
  view?: ChartView;
}
const memory = new Map<string, SharedView>();
const writes = new Map<string, Promise<void>>();

function sharedCameraId(owner: string, slot: number, engine: string): string {
  return `workspace-camera-shared:${JSON.stringify([owner, slot, engine])}`;
}

function workspaceCameraId(owner: string, slot: number, key: string): string {
  return `workspace-camera:${JSON.stringify([owner, slot, key])}`;
}

function readSharedView(record: unknown): SharedView | undefined {
  const value = record && typeof record === "object" && "value" in record ? record.value : null;
  if (
    value &&
    typeof value === "object" &&
    "symbol" in value &&
    isInstrumentSymbol(value.symbol) &&
    "timeframe" in value &&
    isTimeframe(value.timeframe) &&
    "camera" in value &&
    isChartCamera(value.camera)
  )
    return { symbol: value.symbol, timeframe: value.timeframe, camera: value.camera };
  return undefined;
}

export async function loadWorkspaceView(owner: string, slot: number, key: string) {
  const { get } = await import("./storage-db.js");
  const source = parseChartViewKey(key),
    id = source && sharedCameraId(owner, slot, source.engine),
    [record, sharedRecord] = await Promise.all([
      get("preferences", workspaceCameraId(owner, slot, key)),
      id ? get("preferences", id) : undefined
    ]);
  const view = record && typeof record === "object" && "value" in record ? record.value : null;
  const saved = isChartView(view) ? view : undefined;
  if (!source || !id) return saved;

  let shared = memory.get(id);
  if (!shared) {
    shared = readSharedView(sharedRecord);
    if (shared) memory.set(id, shared);
  }
  if (!shared) {
    const legacyId = `workspace-camera-shared:${JSON.stringify([owner, slot, source.symbol, source.engine])}`;
    const legacy = readSharedView(await get("preferences", legacyId));
    // A symbol-specific fallback must not become the slot-wide camera.
    shared = memory.get(id) ?? (legacy?.symbol === source.symbol ? legacy : undefined);
  }
  return chooseChartView(
    source.symbol,
    shared?.key === key ? (shared.view ?? saved) : saved,
    shared,
    source.timeframe
  );
}

export async function saveWorkspaceView(
  owner: string,
  slot: number,
  key: string,
  value: ChartView
): Promise<void> {
  const source = parseChartViewKey(key),
    id = source && sharedCameraId(owner, slot, source.engine),
    shared =
      source && isTimeframe(source.timeframe) && isChartCamera(value.camera)
        ? { symbol: source.symbol, timeframe: source.timeframe, camera: { ...value.camera } }
        : undefined;
  const snapshot = {
    ...value,
    ...(value.camera ? { camera: { ...value.camera } } : {}),
    ...(value.anchor ? { anchor: { ...value.anchor } } : {})
  };
  if (id && shared) memory.set(id, { ...shared, key, view: snapshot });
  const store = async () => {
    const { put } = await import("./storage-db.js");
    await Promise.all([
      put("preferences", { id: workspaceCameraId(owner, slot, key), value: snapshot }),
      ...(id && shared ? [put("preferences", { id, owner, value: shared })] : [])
    ]);
  };
  const write = id ? (writes.get(id) ?? Promise.resolve()).catch(() => {}).then(store) : store();
  if (id) writes.set(id, write);
  await write;
}
