import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

for (const first of [
  "model/technical-indicators/definitions.ts",
  "model/drawing-edit-controls.ts",
  "model/backup-format.ts"
]) {
  test(`real model graph initializes TA definitions with ${first} loaded first`, () => {
    const load = sourceLoader();
    load(first);
    const { technicalIndicatorDefinitions } = load("model/technical-indicators/definitions.ts");
    const { movingAveragePresets } = load("model/technical-indicators/averages/metadata.ts");
    const { drawingEditControls } = load("model/drawing-edit-controls.ts");
    assert.ok(technicalIndicatorDefinitions.length > 0);
    assert.ok(movingAveragePresets.length > 0);
    assert.equal(
      new Set(technicalIndicatorDefinitions.map((definition) => definition.id)).size,
      technicalIndicatorDefinitions.length
    );
    assert.ok(
      technicalIndicatorDefinitions.every((definition) => Array.isArray(definition.parameters))
    );
    const drawing = { id: "emoji", name: "emoji", points: [{ timestamp: 100, value: 100 }] };
    assert.equal(
      drawingEditControls({
        drawing,
        project: (point) => ({ x: point.timestamp, y: point.value }),
        width: 800,
        height: 600
      }).filter((control) => control.visible !== false).length,
      4
    );
  });
}
