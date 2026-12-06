import type { DrawingBinding } from "./types.js";

const identifier = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(value);

/** Unknown instance/output identities remain valid: drawings are shared across workspace slots. */
export function isDrawingBinding(value: unknown): value is DrawingBinding {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const entries = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(value).some((key) => typeof key !== "string" || !("value" in entries[key]!)))
    return false;
  const kind: unknown = entries.kind?.value;
  if (kind === "legacy-volume") return Object.keys(entries).length === 1;
  return (
    kind === "indicator" &&
    Object.keys(entries).length === 3 &&
    identifier(entries.instanceId?.value) &&
    identifier(entries.outputId?.value)
  );
}
