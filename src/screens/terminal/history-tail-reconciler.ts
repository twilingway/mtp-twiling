import type { Candle, HistoryRange, Timeframe } from "../../model/types.js";
import type { MarketProviderRef } from "../../model/market-provider.js";
import type { MarketClient } from "../../services/market-client.js";
import type { PublicMarketReconnect } from "../../services/market-public.js";
import { mergeCandles } from "../../model/history-codec.js";
import { shiftTimeframe } from "../../model/intervals/calendar.js";
import { planHistoryTailRange } from "../../model/history-tail-range.js";
import { loadPanelCandles } from "./workspace-panel-candle-queue.js";

export interface HistoryTailTarget {
  readonly client: MarketClient;
  readonly owner: string;
  readonly uid: string;
  readonly symbol: string;
  /** The effective timeframe passed to the actual history request. */
  readonly timeframe: Timeframe;
  readonly providerRef?: MarketProviderRef;
  readonly current: () => boolean;
  readonly ready: () => boolean;
  readonly readCandles: () => readonly Candle[];
  readonly rangeFloor: (now: number) => number;
  readonly replaceCandles: (candles: Candle[]) => void;
}
export interface HistoryTailRegistration {
  historySettled(range: HistoryRange, covered: boolean): void;
  beforeLive(bar: Candle): void;
  dispose(): void;
}
export type HistoryTailReconnect = PublicMarketReconnect | "bank";

export interface HistoryTailScope {
  readonly owner?: string;
  readonly uid?: string | null;
  readonly timeframe?: Timeframe | null;
}
interface Entry {
  readonly target: HistoryTailTarget;
  readonly group: Group;
  disposed: boolean;
  epoch: number;
  anchor: number | null;
  pendingTo: number | null;
  confirmedTo: number | null;
  background: boolean;
  lastSuccess: number;
}
interface Flight {
  readonly abort: AbortController;
  readonly range: HistoryRange;
  readonly participants: Map<Entry, { epoch: number; live: Map<number, Candle> }>;
}
interface Group {
  readonly entries: Set<Entry>;
  flight?: Flight;
  retry: number;
  nextAt: number;
}
const online = () => typeof navigator === "undefined" || navigator.onLine !== false;
const coordinators = new WeakMap<MarketClient, HistoryTailCoordinator>();
const keyOf = (target: HistoryTailTarget) =>
  JSON.stringify([target.owner, target.uid, target.timeframe]);
const matches = (entry: Entry, source?: HistoryTailReconnect) =>
  source === undefined ||
  (source === "bank"
    ? !entry.target.providerRef
    : entry.target.providerRef?.provider === source.provider &&
      entry.target.providerRef.category === source.category);

/** A client shares REST work, while each chart retains its own lifetime, buffer and immutable scope. */
class HistoryTailCoordinator {
  private readonly groups = new Map<string, Group>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private scheduledAt = Infinity;
  private suspended = false;
  constructor(private readonly client: MarketClient) {}
  private active(entry: Entry): boolean {
    return (
      !entry.disposed && !this.client.closed && !this.client.cachePaused && entry.target.current()
    );
  }
  private anchor(entry: Entry): number {
    const boundary = Math.max(
      entry.target.readCandles().at(-1)?.timestamp ?? -Infinity,
      entry.confirmedTo ?? -Infinity
    );
    return Number.isFinite(boundary) ? boundary : Date.now();
  }
  register(target: HistoryTailTarget): HistoryTailRegistration {
    const key = keyOf(target);
    const group = this.groups.get(key) ?? { entries: new Set<Entry>(), retry: 0, nextAt: 0 };
    this.groups.set(key, group);
    const entry: Entry = {
      target,
      group,
      disposed: false,
      epoch: 0,
      anchor: null,
      pendingTo: null,
      confirmedTo: null,
      background: false,
      lastSuccess: -Infinity
    };
    group.entries.add(entry);
    return {
      historySettled: (range, covered) => {
        if (!this.active(entry)) return;
        if (covered) {
          entry.confirmedTo = Math.max(entry.confirmedTo ?? -Infinity, range.to);
          if (entry.anchor !== null && range.from <= entry.anchor && range.to >= entry.anchor) {
            entry.anchor = range.to;
            if (entry.pendingTo !== null && range.to >= entry.pendingTo) {
              entry.pendingTo = null;
              entry.anchor = null;
            }
          }
        }
        this.queue();
      },
      beforeLive: (bar) => {
        if (!this.active(entry)) return;
        entry.group.flight?.participants.get(entry)?.live.set(bar.timestamp, bar);
        const last = target.readCandles().at(-1);
        if (last && bar.timestamp > shiftTimeframe(last.timestamp, target.timeframe, 1)) {
          entry.anchor = Math.min(
            entry.anchor ?? Infinity,
            Math.max(last.timestamp, entry.confirmedTo ?? -Infinity)
          );
          const flight = entry.group.flight;
          if (entry.pendingTo === null || !flight || bar.timestamp > flight.range.to)
            entry.pendingTo = Math.max(entry.pendingTo ?? -Infinity, Date.now());
          this.queue();
        }
      },
      dispose: () => {
        if (entry.disposed) return;
        entry.disposed = true;
        entry.epoch++;
        group.entries.delete(entry);
        if (
          group.flight &&
          ![...group.flight.participants.keys()].some((item) => this.active(item))
        )
          group.flight.abort.abort();
        if (!group.entries.size && this.groups.get(key) === group) this.groups.delete(key);
        if (!this.groups.size) this.cancelTimer();
      }
    };
  }
  suspend(): void {
    this.suspended = true;
    this.cancelTimer();
    this.background();
  }
  background(): void {
    for (const group of this.groups.values())
      for (const entry of group.entries) {
        if (!this.active(entry)) continue;
        const anchor = this.anchor(entry);
        entry.anchor = Math.min(entry.anchor ?? Infinity, anchor);
        entry.background = true;
      }
  }
  resume(source?: HistoryTailReconnect): void {
    if (source === undefined) this.suspended = false;
    const now = Date.now();
    for (const group of this.groups.values())
      for (const entry of group.entries) {
        if (!this.active(entry) || !matches(entry, source)) continue;
        if (!entry.background && entry.pendingTo === null && now - entry.lastSuccess < 1000)
          continue;
        entry.anchor ??= this.anchor(entry);
        if (!group.flight || entry.background) entry.pendingTo = now;
        else entry.pendingTo ??= now;
        entry.background = false;
        group.nextAt = 0;
      }
    this.queue();
  }
  invalidate(scope: HistoryTailScope = {}): void {
    for (const group of this.groups.values()) {
      let invalidated = false;
      for (const entry of group.entries) {
        const target = entry.target;
        if (
          (scope.owner !== undefined && scope.owner !== target.owner) ||
          (scope.uid != null && scope.uid !== target.uid) ||
          (scope.timeframe != null && scope.timeframe !== target.timeframe)
        )
          continue;
        invalidated = true;
        entry.epoch++;
        entry.anchor = null;
        entry.pendingTo = null;
        entry.confirmedTo = null;
        entry.background = false;
      }
      if (invalidated) group.flight?.abort.abort();
    }
  }
  private cancelTimer(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.scheduledAt = Infinity;
  }
  private queue(delay = 50): void {
    if (this.client.closed || this.client.cachePaused || this.suspended || !online()) return;
    const at = Date.now() + delay;
    if (this.timer !== undefined && this.scheduledAt <= at) return;
    this.cancelTimer();
    this.scheduledAt = at;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.scheduledAt = Infinity;
      this.pump();
    }, delay);
  }
  private pump(): void {
    if (this.client.closed || this.client.cachePaused || this.suspended || !online()) return;
    const now = Date.now();
    for (const group of this.groups.values()) {
      if (group.flight) continue;
      const entries = [...group.entries].filter(
        (entry) => this.active(entry) && entry.pendingTo !== null
      );
      if (!entries.length || entries.some((entry) => !entry.target.ready())) continue;
      if (group.nextAt > now) {
        this.queue(group.nextAt - now);
        continue;
      }
      for (const entry of entries) entry.pendingTo = now;
      const ranges = entries.flatMap((entry) => {
        const range = planHistoryTailRange({
          now,
          anchor: entry.anchor ?? now,
          floor: entry.target.rangeFloor(now),
          timeframe: entry.target.timeframe
        });
        return range ? [range] : [];
      });
      if (!ranges.length) continue;
      const range = {
        from: Math.min(...ranges.map((item) => item.from)),
        to: Math.max(...ranges.map((item) => item.to))
      };
      const flight: Flight = {
        abort: new AbortController(),
        range,
        participants: new Map(
          entries.map((entry) => [entry, { epoch: entry.epoch, live: new Map() }])
        )
      };
      group.flight = flight;
      void this.run(group, flight, entries[0]!.target);
    }
  }
  private async run(group: Group, flight: Flight, target: HistoryTailTarget): Promise<void> {
    let success = false;
    try {
      const result = await loadPanelCandles(
        this.client,
        target.symbol,
        target.timeframe,
        flight.range,
        { uid: target.uid, signal: flight.abort.signal, revalidateRange: true }
      );
      if (flight.abort.signal.aborted || result.requestedRangeCovered !== true) return;
      success = true;
      for (const [entry, start] of flight.participants) {
        if (!this.active(entry) || !entry.target.ready() || entry.epoch !== start.epoch) continue;
        const candles = mergeCandles(entry.target.readCandles(), result.candles, [
          ...start.live.values()
        ]);
        if (!this.active(entry) || entry.epoch !== start.epoch || flight.abort.signal.aborted)
          continue;
        entry.target.replaceCandles(candles);
        entry.confirmedTo = Math.max(entry.confirmedTo ?? -Infinity, flight.range.to);
        entry.lastSuccess = Date.now();
        if (entry.pendingTo !== null && entry.pendingTo <= flight.range.to) {
          entry.pendingTo = null;
          entry.anchor = null;
          if (!this.suspended) entry.background = false;
        }
      }
    } catch {
      /* An error leaves the unconfirmed boundary available to the next bounded retry. */
    } finally {
      if (group.flight === flight) delete group.flight;
      if (this.groups.get(keyOf(target)) === group) {
        group.retry = success ? 0 : Math.min(group.retry + 1, 6);
        group.nextAt = Date.now() + (success ? 0 : Math.min(60_000, 1000 * 2 ** (group.retry - 1)));
        if ([...group.entries].some((entry) => this.active(entry) && entry.pendingTo !== null))
          this.queue(Math.max(50, group.nextAt - Date.now()));
      }
    }
  }
}
function coordinator(client: MarketClient): HistoryTailCoordinator {
  let value = coordinators.get(client);
  if (!value) {
    value = new HistoryTailCoordinator(client);
    coordinators.set(client, value);
  }
  return value;
}
export function registerHistoryTailTarget(target: HistoryTailTarget): HistoryTailRegistration {
  return coordinator(target.client).register(target);
}
export function suspendHistoryTailTargets(client: MarketClient): void {
  coordinators.get(client)?.suspend();
}
export function backgroundHistoryTailTargets(client: MarketClient): void {
  coordinators.get(client)?.background();
}
export function resumeHistoryTailTargets(
  client: MarketClient,
  source?: HistoryTailReconnect
): void {
  coordinators.get(client)?.resume(source);
}
export function invalidateHistoryTailTargets(
  client: MarketClient,
  scope: HistoryTailScope = {}
): void {
  coordinators.get(client)?.invalidate(scope);
}
