import type { MtpRasterFrame } from "./mtp-raster-types.js";
import { emergencyState, sameEmergencyState } from "./mtp-emergency-state.js";
import { prepareEmergencyGeometry, translateEmergencyGeometry } from "./mtp-emergency-geometry.js";
import type { MtpEmergencyGeometry } from "./mtp-emergency-geometry.js";
import { MtpEmergencyPaths } from "./mtp-emergency-paths.js";

export interface MtpEmergencyStats {
  attempts: number;
  paints: number;
  vertices: number;
  lastVertices: number;
  preparations: number;
  reuses: number;
  pathPreparations: number;
  pathHits: number;
  samples: number;
  lastSamples: number;
  prepareMs: number;
  reuseMs: number;
  timeMs: number;
  maxMs: number;
  rejected: number;
  cancelled: number;
}
export interface MtpEmergencyClip {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Current native MA geometry, retained across translations inside a bounded reserve. */
export class MtpEmergencyPreview {
  private generation = 0;
  private prepared: { state: unknown[]; frame: MtpEmergencyGeometry; paths: MtpEmergencyPaths }[] =
    [];
  private readonly stats: MtpEmergencyStats = {
    attempts: 0,
    paints: 0,
    vertices: 0,
    lastVertices: 0,
    preparations: 0,
    reuses: 0,
    pathPreparations: 0,
    pathHits: 0,
    samples: 0,
    lastSamples: 0,
    prepareMs: 0,
    reuseMs: 0,
    timeMs: 0,
    maxMs: 0,
    rejected: 0,
    cancelled: 0
  };
  constructor(private readonly now: () => number = () => performance.now()) {}
  status(): MtpEmergencyStats {
    return { ...this.stats };
  }
  cancel(): void {
    this.generation++;
    this.prepared = [];
  }
  draw(
    source: MtpRasterFrame,
    isCurrent: () => boolean = () => true,
    clips?: readonly MtpEmergencyClip[]
  ): boolean {
    const begin = this.now(),
      generation = this.generation;
    const allowed = () => generation === this.generation && isCurrent();
    this.stats.attempts++;
    this.stats.lastVertices = this.stats.lastSamples = 0;
    let painted = false;
    try {
      const state = emergencyState(source);
      const { model, scope, from, to, xFor, yFor } = source;
      const data = model.data,
        prefix = model.prefix,
        context = scope.context;
      const current = () =>
        allowed() &&
        source.model === model &&
        source.scope === scope &&
        scope.context === context &&
        model.data === data &&
        model.prefix === prefix &&
        source.from === from &&
        source.to === to &&
        source.xFor === xFor &&
        source.yFor === yFor &&
        sameEmergencyState(emergencyState(source), state);
      if (state !== null && allowed()) {
        this.prepared = this.prepared.filter((entry) => sameEmergencyState(entry.state, state));
        let frame: MtpEmergencyGeometry | undefined;
        let paths: MtpEmergencyPaths | undefined;
        let view: ReturnType<typeof translateEmergencyGeometry> = null;
        for (const entry of this.prepared) {
          const translated = translateEmergencyGeometry(source, entry.frame);
          if (translated) {
            frame = entry.frame;
            paths = entry.paths;
            view = translated;
            break;
          }
        }
        if (frame && view) {
          this.stats.reuses++;
          this.stats.reuseMs += Math.max(0, this.now() - begin);
        } else {
          frame = prepareEmergencyGeometry(source, model.paintStyles(), allowed) ?? undefined;
          if (frame) {
            this.stats.preparations++;
            this.stats.lastSamples = frame.samples;
            this.stats.samples += frame.samples;
            this.stats.prepareMs += Math.max(0, this.now() - begin);
            view = { dx: 0, dy: 0, start: frame.start, end: frame.end };
          }
        }
        if (frame && view && current()) {
          paths ??= new MtpEmergencyPaths();
          // Two bounded ranges retain both ends of a rapid back-and-forth gesture.
          this.prepared = [
            { state, frame, paths },
            ...this.prepared.filter((entry) => entry.frame !== frame)
          ].slice(0, 2);
          context.save();
          try {
            if (clips) {
              context.beginPath();
              for (const clip of clips) context.rect(clip.x, clip.y, clip.width, clip.height);
              context.clip();
            }
            const paint = paths.draw(
              context,
              frame,
              view,
              clips,
              1 / source.scope.horizontalPixelRatio
            );
            this.stats.lastVertices = paint.vertices;
            if (paint.prepared) this.stats.pathPreparations++;
            if (paint.hit) this.stats.pathHits++;
            painted = true;
          } finally {
            context.restore();
          }
        } else this.prepared = [];
      } else this.prepared = [];
    } catch {
      this.prepared = []; /* Preserve the exact worker path if an SDK probe fails. */
    }
    const elapsed = Math.max(0, this.now() - begin);
    this.stats.timeMs += elapsed;
    this.stats.maxMs = Math.max(this.stats.maxMs, elapsed);
    if (painted) {
      this.stats.paints++;
      this.stats.vertices += this.stats.lastVertices;
    } else {
      this.stats.rejected++;
      if (!allowed()) this.stats.cancelled++;
    }
    return painted;
  }
}
