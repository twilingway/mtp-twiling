import { validateBackup, toBase64 } from "../model/backup-format.js";
import { withPortableBackupVersion } from "../model/backup-version.js";
import type { Backup, MarketRow, ProfilePreferences } from "../model/types.js";
import { all, flush, get } from "./storage-db.js";
import { historyRecord, imageAsset, object, text } from "./types.js";

export function validateBackupPart(part: Record<string, unknown>): Backup {
  return validateBackup(
    withPortableBackupVersion({
      application: "personal-terminal",
      schemaVersion: 2,
      drawings: [],
      images: [],
      ...part
    })
  );
}

export async function createStoredBackup(
  owner: string,
  readLayout: () => Promise<ProfilePreferences>,
  readWatchlist: () => Promise<MarketRow[] | undefined>,
  { includeHistory = false }: { includeHistory?: boolean } = {}
): Promise<Backup> {
  await flush();
  const drawings = (await all("drawings"))
    .map(object)
    .filter((record) => record?.owner === owner)
    .map((record) => ({ symbol: text(record?.symbol) ?? "", items: record?.items }));
  const validDrawings = validateBackupPart({ drawings }).drawings;
  const images = [];
  for (const value of await all("images")) {
    const image = imageAsset(value);
    if (image?.owner === owner)
      images.push({
        id: image.syncId ?? image.id,
        symbol: image.symbol,
        name: image.name,
        type: image.blob.type,
        point: image.point,
        width: image.width,
        ...(image.lock !== undefined ? { lock: image.lock } : {}),
        ...(image.globalLockExempt !== undefined
          ? { globalLockExempt: image.globalLockExempt }
          : {}),
        ...(image.visible !== undefined ? { visible: image.visible } : {}),
        ...(image.zOrder !== undefined ? { zOrder: image.zOrder } : {}),
        data: toBase64(await image.blob.arrayBuffer())
      });
  }
  const views = (await all("preferences"))
    .map(object)
    .filter((record) => record?.owner === owner && typeof record.viewKey === "string")
    .map((record) => ({ key: record?.viewKey, value: record?.value }));
  const history = includeHistory
    ? (await all("history")).flatMap((value) => {
        const block = historyRecord(value);
        return block?.owner === owner
          ? [
              {
                uid: block.uid,
                timeframe: block.timeframe,
                day: block.day,
                data: toBase64(block.data)
              }
            ]
          : [];
      })
    : [];
  const previous = object(await get("preferences", `portable-schema:${owner}`))?.value;
  return withPortableBackupVersion({
    application: "personal-terminal" as const,
    schemaVersion: previous === 3 ? 3 : 2,
    exportedAt: new Date().toISOString(),
    layout: await readLayout(),
    watchlist: (await readWatchlist()) ?? [],
    drawings: validDrawings,
    images,
    views: validateBackupPart({ views }).views ?? [],
    history
  });
}
