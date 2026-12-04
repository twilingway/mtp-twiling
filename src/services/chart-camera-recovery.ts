import { planCameraRecovery, type CameraRecoveryTarget } from "../model/chart-camera-recovery.js";
import { isRecord } from "../model/backup-format.js";
import { transaction } from "./storage-db.js";
import { recoverPrimaryCamera } from "./chart-camera.js";
import { recoverAuxiliaryCamera } from "./workspace-camera.js";

/** One preferences transaction; no layout, vault, annotation or market store is opened. */
export async function recoverChartCamera(target: CameraRecoveryTarget): Promise<void> {
  const plan = planCameraRecovery(target);
  const recover = () =>
    transaction(["preferences"], (tx) => {
      const store = tx.objectStore("preferences");
      const owner = target.slot === undefined ? `profile-v2:${target.owner}` : target.owner;
      const records = new Map<string, Record<string, unknown>>();
      const ids = [plan.viewId, plan.sharedId, ...plan.existingIds];
      let remaining = ids.length;
      for (const id of ids) {
        const request = store.get(id);
        request.onsuccess = () => {
          const record: unknown = request.result;
          const expected =
            id === `view:${target.owner}:${target.key}` ||
            id.startsWith(`chart-camera:${target.owner}:`)
              ? target.owner
              : owner;
          if (
            record !== undefined &&
            (!isRecord(record) || (record.owner !== undefined && record.owner !== expected))
          ) {
            tx.abort();
            return;
          }
          if (isRecord(record)) records.set(id, record);
          if (--remaining) return;
          store.put({
            ...records.get(plan.viewId),
            id: plan.viewId,
            owner,
            ...(target.slot === undefined ? { viewKey: target.key } : {}),
            value: plan.view
          });
          if (plan.view.camera)
            store.put({
              ...records.get(plan.sharedId),
              id: plan.sharedId,
              owner,
              value: {
                symbol: plan.symbol,
                timeframe: plan.timeframe,
                camera: plan.view.camera
              }
            });
          else store.delete(plan.sharedId);
          for (const legacyId of plan.existingIds) {
            const legacy = records.get(legacyId);
            if (!legacy) continue;
            if (legacyId.startsWith("view:")) store.put({ ...legacy, value: plan.view });
            else store.delete(legacyId);
          }
        };
      }
    });
  if (target.slot === undefined) await recoverPrimaryCamera(target.owner, target.key, recover);
  else await recoverAuxiliaryCamera(target.owner, target.slot, target.key, recover);
}
