import { SCALAR_MTP_PERIODS } from "./scalar-mtp.js";
import type { TechnicalIndicatorDefinition } from "./types.js";

export const mtpDefinition: TechnicalIndicatorDefinition = {
  schemaVersion: 1,
  id: "mtp",
  title: "Multiple Trend Periods",
  shortTitle: "MTP",
  status: "computed",
  defaultPane: "overlay",
  parameters: [
    { key: "source", type: "source", defaultValue: "close" },
    {
      key: "preset",
      type: "choice",
      defaultValue: "mtp160",
      choices: ["mtp160", "mtp440", "mtp640", "mtpAll"]
    }
  ],
  outputs: SCALAR_MTP_PERIODS.map((period) => ({
    id: `sma-${period}`,
    title: `SMA ${period}`,
    kind: "line",
    color: "#1e90ff"
  })),
  levels: [],
  references: ["https://www.tradingview.com/pine-script-reference/v6/#fun_ta.sma"]
};
