import type { DrawingBinding, DrawingTool } from "./types.js";

export function drawingBindingKey(binding?: DrawingBinding): string {
  return binding?.kind === "indicator"
    ? JSON.stringify([binding.kind, binding.instanceId, binding.outputId])
    : (binding?.kind ?? "main");
}

/** These tools derive their geometry from market candles, rather than manual numeric anchors. */
export function drawingToolSupportsBinding(tool: DrawingTool, binding?: DrawingBinding): boolean {
  return (
    !binding ||
    ![
      "anchoredVwap",
      "anchoredVolumeProfile",
      "fixedRangeVolumeProfile",
      "barsPattern",
      "ghostFeed",
      "regressionTrend"
    ].includes(tool)
  );
}
