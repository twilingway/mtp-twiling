import { isRecord, isProfilePreferences } from "../model/backup-format.js";
import { chartLayout } from "../model/chart-workspace-layout.js";
import { planCameraRecovery, type CameraRecoveryTarget } from "../model/chart-camera-recovery.js";
import type { ProfilePreferences } from "../model/types.js";
import { db, get } from "./storage-db.js";

export interface RecoveryChoice {
  target: CameraRecoveryTarget;
  label: string;
}
export interface RecoveryChoices {
  owner: string;
  targets: RecoveryChoice[];
}
const validOwner = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(value);
const recordValue = (record: unknown): unknown => (isRecord(record) ? record.value : undefined);
function parseLocal(value: string | null): unknown {
  try {
    return value === null ? undefined : (JSON.parse(value) as unknown);
  } catch {
    return undefined;
  }
}
function currentKey(
  preferences: ProfilePreferences,
  symbol = preferences.symbol
): string | undefined {
  if (!symbol) return undefined;
  return `${symbol}:${preferences.timeframe ?? "1d"}:${preferences.engine ?? "tradingview"}:${preferences.rangeDays ?? 365}`;
}
async function savedViews(owner: string, slot?: number): Promise<string[]> {
  const prefix =
    slot === undefined
      ? `view:profile-v2:${owner}:`
      : `workspace-camera:${JSON.stringify([owner, slot]).slice(0, -1)},`;
  const records = await new Promise<unknown[]>((resolve, reject) => {
    const request = db
      .transaction("preferences")
      .objectStore("preferences")
      .getAll(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
    request.onsuccess = () => resolve(request.result as unknown[]);
    request.onerror = () => reject(new Error("Не удалось прочитать сохранённые виды."));
  });
  return records.flatMap((record) => {
    if (!isRecord(record) || typeof record.id !== "string") return [];
    if (slot === undefined) return typeof record.viewKey === "string" ? [record.viewKey] : [];
    try {
      const parts: unknown = JSON.parse(record.id.slice("workspace-camera:".length));
      return Array.isArray(parts) &&
        parts[0] === owner &&
        parts[1] === slot &&
        typeof parts[2] === "string"
        ? [parts[2]]
        : [];
    } catch {
      return [];
    }
  });
}

/** Read the committed owner and selection only; never prepare/migrate profiles or open vault. */
export async function readCameraRecoveryChoices(): Promise<RecoveryChoices> {
  const [journal, canonical, last] = await Promise.all([
    get("preferences", "device-workspace-migration:v1"),
    get("preferences", "layout:profile-v2:device"),
    get("preferences", "last-profile")
  ]);
  let owner: string;
  if (isRecord(journal)) {
    if (
      !isRecord(journal.binding) ||
      !validOwner(journal.binding.primaryOwner) ||
      !["applied", "committed", "fallback"].includes(String(journal.phase))
    )
      throw new Error("Не удалось определить текущий профиль.");
    // Fallback only concerns localStorage presentation; the committed owner remains device.
    owner = "device";
  } else if (canonical !== undefined) owner = "device";
  else {
    const value = recordValue(last);
    owner =
      isRecord(value) && validOwner(value.owner) && value.owner !== "guest"
        ? value.owner
        : "public";
  }
  const layoutRecord =
    owner === "device"
      ? canonical
      : ((await get("preferences", `layout:profile-v2:${owner}`)) ??
        (await get("preferences", `layout:${owner}`)));
  const rawLayout = recordValue(layoutRecord);
  if (rawLayout !== undefined && !isProfilePreferences(rawLayout))
    throw new Error("Не удалось прочитать текущие настройки графика.");
  const preferences: ProfilePreferences = isProfilePreferences(rawLayout) ? rawLayout : {};
  const presentation = async (key: string): Promise<string | null> => {
    if (owner === "device") {
      const overlay = await get("preferences", `device-workspace-local:${key}`);
      if (isRecord(overlay) && overlay.key === key && typeof overlay.value === "string")
        return overlay.value;
      if (isRecord(journal) && Array.isArray(journal.presentation)) {
        const entry: unknown = journal.presentation.find(
          (item: unknown) => isRecord(item) && item.key === key
        );
        if (isRecord(entry) && typeof entry.value === "string") return entry.value;
      }
    }
    try {
      return globalThis.localStorage.getItem(key);
    } catch {
      return null;
    }
  };
  const targets: RecoveryChoice[] = [];
  const add = (key: string, slot?: number, saved = false) => {
    const target = { owner, key, ...(slot === undefined ? {} : { slot }) };
    try {
      const plan = planCameraRecovery(target);
      targets.push({
        target,
        label: `${slot === undefined ? "Основной график" : `Окно ${slot}`} · ${plan.symbol} · ${plan.timeframe} · ${key.split(":").at(-2) === "tradingview" ? "Lightweight Charts" : "KLineChart"}${saved ? " (сохранённый вид)" : ""}`
      });
    } catch {
      /* A malformed saved key is never offered as a writable scope. */
    }
  };
  const primary = currentKey(preferences);
  if (primary) add(primary);
  else for (const key of await savedViews(owner)) add(key, undefined, true);
  const rawPresentation = parseLocal(
    await presentation(`mtp:workspace-presentation:${encodeURIComponent(owner)}`)
  );
  const count =
    isRecord(rawPresentation) && typeof rawPresentation.layoutId === "string"
      ? (chartLayout(rawPresentation.layoutId)?.count ?? 1)
      : 1;
  if (count > 1) {
    const watchlist =
      recordValue(await get("preferences", `watchlist:profile-v2:${owner}`)) ??
      recordValue(await get("preferences", `watchlist:${owner}`));
    const rows = Array.isArray(watchlist) ? watchlist.filter(isRecord) : [];
    for (let slot = 2; slot <= count; slot++) {
      const prefix = `mtp:workspace:${JSON.stringify([owner, slot])}`;
      const [instrument, settings] = await Promise.all([
        presentation(`${prefix}:instrument`),
        presentation(`${prefix}:preferences`)
      ]);
      const row = rows.find((item) => item.uid === instrument);
      const local = parseLocal(settings);
      const merged = { ...preferences, ...(isProfilePreferences(local) ? local : {}) };
      // Match panelTimeframe without importing the chart/market runtime into recovery.
      if (row && isRecord(row.providerRef)) {
        if (merged.timeframe === "2m") merged.timeframe = "1m";
        else if (merged.timeframe === "10m") merged.timeframe = "5m";
      }
      const key =
        row && typeof row.symbol === "string" ? currentKey(merged, row.symbol) : undefined;
      if (key) add(key, slot);
      else for (const saved of await savedViews(owner, slot)) add(saved, slot, true);
    }
  }
  return { owner, targets };
}
