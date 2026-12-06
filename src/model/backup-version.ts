import type { Backup } from "./types.js";

function own(value: unknown, key: string): unknown {
  if (!value || typeof value !== "object") return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor && "value" in descriptor ? descriptor.value : undefined;
}
function arrayValues(value: unknown): unknown[] {
  return Array.isArray(value)
    ? Object.getOwnPropertyNames(value)
        .filter((key) => /^(0|[1-9]\d*)$/.test(key) && Number(key) < value.length)
        .map((key) => own(value, key))
    : [];
}

/** Detect only persisted feature fields, without evaluating untrusted accessors. */
export function requiresIndicatorPaneBackupVersion(value: unknown): boolean {
  const instances = own(own(value, "layout"), "technicalIndicators");
  if (
    arrayValues(instances).some((instance: unknown) => {
      if (own(instance, "definitionId") === "mtp" || own(instance, "input") !== undefined)
        return true;
      const styles = own(instance, "styles");
      return (
        !!styles &&
        typeof styles === "object" &&
        Object.keys(styles).some((key) => own(own(styles, key), "priceLineColor") !== undefined)
      );
    })
  )
    return true;
  const drawings = own(value, "drawings");
  return arrayValues(drawings).some((document: unknown) => {
    const items = own(document, "items");
    return arrayValues(items).some((item: unknown) => own(item, "binding") !== undefined);
  });
}

/** Trusted local constructors opt into schema 3; existing schema 3 is never downgraded. */
export function withPortableBackupVersion<T extends { schemaVersion: Backup["schemaVersion"] }>(
  backup: T
): Omit<T, "schemaVersion"> & { schemaVersion: Backup["schemaVersion"] } {
  return {
    ...backup,
    schemaVersion: requiresIndicatorPaneBackupVersion(backup) ? 3 : backup.schemaVersion
  };
}
