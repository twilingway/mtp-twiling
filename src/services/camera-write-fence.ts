/** Serializes one engine/slot, invalidating work captured before recovery. */
export class CameraWriteFence {
  readonly writes = new Map<string, Promise<void>>();
  private readonly generations = new Map<string, number>();
  private readonly blocked = new Set<string>();
  private readonly recoveries = new Map<string, Promise<void>>();
  private readonly concurrent = new Map<string, Set<Promise<void>>>();
  ready(id: string): Promise<void> | undefined {
    return this.recoveries.get(id);
  }
  generation(id: string): number {
    return this.generations.get(id) ?? 0;
  }
  available(id: string): boolean {
    return !this.blocked.has(id);
  }
  /** Existing per-view writes may overlap; recovery still drains every started write. */
  run(id: string, action: () => Promise<void>): Promise<void> {
    if (!this.available(id)) return Promise.resolve();
    const write = action();
    const pending = this.concurrent.get(id) ?? new Set<Promise<void>>();
    this.concurrent.set(id, pending);
    pending.add(write);
    const settled = () => {
      pending.delete(write);
      if (!pending.size) this.concurrent.delete(id);
    };
    void write.then(settled, settled);
    return write;
  }
  enqueue(id: string, action: () => Promise<void>, stage: () => void): Promise<void> {
    if (!this.available(id)) return Promise.resolve();
    const generation = this.generation(id);
    stage();
    const write = (this.writes.get(id) ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        if (generation === this.generation(id)) await action();
      });
    this.writes.set(id, write);
    return write;
  }
  recover(id: string, action: () => Promise<void>, clear: () => void): Promise<void> {
    if (!this.available(id)) throw new Error("Восстановление этого вида уже выполняется.");
    this.blocked.add(id);
    this.generations.set(id, this.generation(id) + 1);
    clear();
    const operation = Promise.resolve().then(async () => {
      try {
        await Promise.all([
          this.writes.get(id)?.catch(() => {}),
          ...[...(this.concurrent.get(id) ?? [])].map((write) => write.catch(() => {}))
        ]);
        await action();
      } finally {
        clear();
        this.blocked.delete(id);
        this.recoveries.delete(id);
      }
    });
    this.recoveries.set(id, operation);
    return operation;
  }
}
