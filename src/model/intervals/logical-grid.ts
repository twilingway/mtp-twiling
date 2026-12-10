export interface GridTimestamp {
  readonly timestamp: number;
}

/** Density depends only on zoom and the fixed label budget, never on a calendar boundary. */
export function logicalGridStride(spacing: number, minimum = 80): number | null {
  if (!Number.isFinite(spacing) || spacing <= 0 || !Number.isFinite(minimum) || minimum <= 0)
    return null;
  const required = Math.max(1, minimum / spacing);
  if (!Number.isFinite(required) || required > Number.MAX_SAFE_INTEGER) return null;
  const magnitude = 10 ** Math.floor(Math.log10(required));
  const multiple = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(
    (value) => value * magnitude >= required * (1 - 1e-12)
  )!;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.ceil(multiple * magnitude));
}

const lowerBound = (data: readonly GridTimestamp[], timestamp: number): number => {
  let low = 0,
    high = data.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (data[middle]!.timestamp < timestamp) low = middle + 1;
    else high = middle;
  }
  return low;
};

/** An origin in current real-bar indices. It is not a UTC-duration-derived trading index. */
export class LogicalGridAnchor {
  private previous: readonly GridTimestamp[] | null = null;
  private anchor: { timestamp: number; ordinal: number } | null = null;
  private offset = 0;

  get origin(): number {
    return this.offset;
  }

  reconcile(data: readonly GridTimestamp[]): void {
    if (!data.length) return;
    let shared: { old: number; next: number } | null = null;
    if (this.anchor) {
      const next = lowerBound(data, this.anchor.timestamp);
      if (data[next]?.timestamp === this.anchor.timestamp) {
        this.offset = next - this.anchor.ordinal;
        this.previous = data;
        return;
      }
    }
    const previous = this.previous;
    if (previous?.length) {
      // Normally the first new bar is inside the old range after trimming. The merge fallback
      // also handles sparse overlapping timelines without assuming equal calendar durations.
      let old = lowerBound(previous, data[0]!.timestamp),
        next = 0;
      while (old < previous.length && next < data.length) {
        const before = previous[old]!.timestamp,
          after = data[next]!.timestamp;
        if (before === after) {
          shared = { old, next };
          break;
        }
        if (before < after) old++;
        else next++;
      }
    }
    if (shared) {
      this.offset += shared.next - shared.old;
      this.anchor = {
        timestamp: data[shared.next]!.timestamp,
        ordinal: shared.next - this.offset
      };
    } else {
      this.offset = 0;
      this.anchor = { timestamp: data[0]!.timestamp, ordinal: 0 };
    }
    this.previous = data;
  }

  dispose(): void {
    this.previous = null;
    this.anchor = null;
    this.offset = 0;
  }
}
