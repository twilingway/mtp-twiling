import { MTP_DEFINITIONS, MtpModel } from "./mtp.js";
import type { MtpKey } from "./types.js";

/** A rendering view shares the existing prefix/history; it never calculates a second history. */
export class MtpLayerModel extends MtpModel {
  constructor(
    private readonly source: MtpModel,
    private readonly key: MtpKey
  ) {
    super();
    this.sync();
  }
  sync(): void {
    const source = this.source;
    this.data = source.data;
    this.prefix = source.prefix;
    this.bounds = source.bounds;
    this.length = source.length;
    this.revision = source.revision;
    this.resetRevision = source.resetRevision;
    this.styles = source.styles;
    this.styleKey = this.key;
    this.periods =
      this.key === "mtpAll"
        ? source.periods
        : source.periods.filter((period) =>
            MTP_DEFINITIONS[this.key as Exclude<MtpKey, "mtpAll">].periods.includes(period)
          );
  }
}
