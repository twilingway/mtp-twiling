import assert from "node:assert/strict";
import test from "node:test";
import { createSourceLoader } from "./technical-volume-registration-fixture.mjs";

const load = createSourceLoader();
const { compileTechnicalMtpBatches, technicalMtpRange, drawTechnicalMtpBatch } = load(
  "charts/technical-mtp-batch.js"
);
function output(id, values, custom = {}) {
  return {
    key: `mtp/${id}`,
    instanceId: "mtp",
    paneKey: "pane:atr",
    outputId: id,
    kind: "line",
    order: 0,
    levels: [],
    timestamps: [1000, 2000, 3000, 4000],
    values,
    rasterBatchKey: "mtp",
    style: {
      color: "#123456",
      width: 1,
      visible: true,
      opacity: 0.25,
      lineStyle: "solid",
      ...custom
    }
  };
}
function canvas() {
  const paths = [],
    lines = [];
  let path = [];
  return {
    paths,
    lines,
    save() {},
    restore() {},
    setLineDash(value) {
      this.dash = value;
    },
    beginPath() {
      path = [];
    },
    moveTo(x, y) {
      path.push(["move", x, y]);
    },
    lineTo(x, y) {
      path.push(["line", x, y]);
    },
    stroke() {
      paths.push(path);
      lines.push({ color: this.strokeStyle, dash: this.dash, path });
    }
  };
}

test("151 public MTP outputs share one envelope without hidden plots or synthetic zeros", () => {
  const outputs = Array.from({ length: 151 }, (_, index) =>
    output(`sma-${index}`, [null, index - 75, null, index])
  );
  outputs.push(output("hidden", [-999, -999, -999, -999], { visible: false }));
  const batches = compileTechnicalMtpBatches(outputs);
  assert.equal(batches.length, 1);
  assert.equal(batches[0].outputs.length, 152);
  assert.deepEqual(batches[0].lower, [null, -75, null, 0]);
  assert.deepEqual(batches[0].upper, [null, 75, null, 150]);
  assert.deepEqual(technicalMtpRange(batches[0], 0, 2), { minValue: -75, maxValue: 75 });
  assert.equal(technicalMtpRange(batches[0], 2, 2), null);
  assert.equal(technicalMtpRange(batches[0], 10, 12), null);
  assert.equal(technicalMtpRange(batches[0], NaN, 2), null);
  assert.equal(outputs[0].values[0], null);
});

test("MTP envelopes include a zero baseline only for a visible zero-based style with finite data", () => {
  const [batch] = compileTechnicalMtpBatches([
    output("positive", [null, 5, null, 7], { plotStyle: "area" }),
    output("hidden", [-9, -9, -9, -9], { plotStyle: "columns", visible: false })
  ]);
  assert.deepEqual(batch.lower, [null, 0, null, 0]);
  assert.deepEqual(batch.upper, [null, 5, null, 7]);
});

test("batch painting breaks scalar gaps and only projects visible indexed data", () => {
  const [batch] = compileTechnicalMtpBatches([output("line", [1, null, 3, 4])]),
    ctx = canvas(),
    projected = [];
  drawTechnicalMtpBatch(ctx, batch, {
    first: 0,
    last: 2,
    x(index) {
      projected.push(index);
      return index * 10;
    },
    y: (value) => value * 10,
    horizontalPixelRatio: 2,
    verticalPixelRatio: 3
  });
  assert.deepEqual(projected, [0, 2]);
  assert.equal(ctx.paths.length, 2);
  assert.ok(ctx.paths.every((path) => path.length === 2));
  assert.ok(ctx.lines.every((line) => line.color.includes("0.25")));
  assert.ok(!ctx.paths.some((path) => path.some((point) => point[1] === 60)));
});

test("custom MTP price line preserves plot color/opacity and clears when the last sample is null", () => {
  const [batch] = compileTechnicalMtpBatches([
      output("line", [1, 2, 3, 4], { priceLine: true, priceLineColor: "#ff0000" })
    ]),
    ctx = canvas();
  const projection = {
    first: 0,
    last: 3,
    x: (index) => index * 10,
    y: (value) => value,
    width: 100
  };
  drawTechnicalMtpBatch(ctx, batch, projection);
  assert.ok(ctx.lines[0].color.includes("18,52,86"));
  assert.ok(ctx.lines.at(-1).color.includes("255,0,0"));
  assert.ok(ctx.lines.at(-1).color.includes("0.25"));
  assert.deepEqual(ctx.lines.at(-1).path, [
    ["move", 0, 4],
    ["line", 100, 4]
  ]);
  const [missing] = compileTechnicalMtpBatches([
      output("line", [1, 2, 3, null], { priceLine: true, priceLineColor: "#ff0000" })
    ]),
    cleared = canvas();
  drawTechnicalMtpBatch(cleared, missing, projection);
  assert.ok(cleared.lines.every((line) => !line.color.includes("255,0,0")));
  const [reset] = compileTechnicalMtpBatches([output("line", [1, 2, 3, 4], { priceLine: true })]),
    inherited = canvas();
  drawTechnicalMtpBatch(inherited, reset, projection);
  assert.equal(inherited.lines.at(-1).color, inherited.lines[0].color);
});
