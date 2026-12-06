import assert from "node:assert/strict";
import test from "node:test";
import { settings, text, walk } from "./technical-state-oscillator-settings-fixture.mjs";
import { core, load } from "./technical-state-oscillator-fixture.mjs";

const { technicalInputOptions, technicalInputKey } = load(
  "screens/terminal/technical-input-options.js"
);
const instance = (fixture) => fixture.controller.getSnapshot().preferences.technicalIndicators[0];

test("source options distinguish duplicate ATR instances and exclude self, descendants and inactive MTP outputs", () => {
  const first = core.createTechnicalIndicatorInstance("atr", "atr-one");
  const second = core.createTechnicalIndicatorInstance("atr", "atr-two");
  const receiver = core.createTechnicalIndicatorInstance("sma", "receiver");
  const dependent = core.createTechnicalIndicatorInstance("ema", "dependent", {
    input: { kind: "indicator-output", instanceId: receiver.id, outputId: "value" }
  });
  const mtp = core.createTechnicalIndicatorInstance("mtp", "mtp-one");
  const options = technicalInputOptions([first, second, receiver, dependent, mtp], receiver.id);
  assert.deepEqual(
    options
      .filter((option) => option.input.instanceId.startsWith("atr-"))
      .map((option) => option.input.instanceId),
    [first.id, second.id]
  );
  assert.ok(options[0].label.includes(first.id));
  assert.ok(options[1].label.includes(second.id));
  assert.equal(new Set(options.map((option) => option.key)).size, options.length);
  assert.ok(
    !options.some((option) => [receiver.id, dependent.id].includes(option.input.instanceId))
  );
  assert.ok(options.some((option) => option.input.outputId === "sma-4"));
  assert.ok(!options.some((option) => option.input.outputId === "sma-640"));
});

test("a source edit saves the explicit instance/output while location and source remain independent", async () => {
  const fixture = settings("sma", "en");
  const atr = core.createTechnicalIndicatorInstance("atr", "atr-two");
  fixture.controller.getSnapshot().preferences.technicalIndicators.push(atr);
  const input = { kind: "indicator-output", instanceId: atr.id, outputId: "value" };
  fixture
    .control(fixture.render(), "Source")
    .props.onChange({ target: { value: technicalInputKey(input) } });
  fixture.control(fixture.render(), "Location").props.onChange({ target: { value: "price" } });
  assert.equal(fixture.writes.length, 0);
  await fixture.submit(fixture.render());
  assert.deepEqual(instance(fixture).input, input);
  assert.deepEqual(instance(fixture).pane, { kind: "overlay" });
  assert.equal(instance(fixture).params.source, "close");
});

test("an unresolved selected source stays explicit without close fallback, and switching to price deletes input", async () => {
  const fixture = settings("sma", "en");
  const missing = { kind: "indicator-output", instanceId: "missing-atr", outputId: "value" };
  instance(fixture).input = missing;
  const control = fixture.control(fixture.render(), "Source");
  assert.equal(control.props.value, technicalInputKey(missing));
  const missingOption = walk(
    control,
    (node) => node.type === "option" && node.props.value === control.props.value
  )[0];
  assert.equal(missingOption.props.disabled, true);
  assert.match(text(missingOption), /Unavailable source/);
  await fixture.submit(fixture.render());
  assert.deepEqual(instance(fixture).input, missing);

  const price = settings("sma", "en");
  instance(price).input = missing;
  price.control(price.render(), "Source").props.onChange({ target: { value: "high" } });
  await price.submit(price.render());
  assert.equal(Object.hasOwn(instance(price), "input"), false);
  assert.equal(instance(price).params.source, "high");
});

test("OHLC-only formulas do not expose indicator sources", () => {
  const fixture = settings("atr", "en");
  const options = walk(fixture.render(), (node) => node.type === "option");
  assert.ok(!options.some((option) => String(option.props.value).startsWith("[")));
});

test("price line color remains a draft, saves separately, and reset deletes the override", async () => {
  for (const reset of [false, true]) {
    const fixture = settings("atr", "en");
    const graphColor = "#123456";
    instance(fixture).styles = {
      value: { color: graphColor, width: 2, visible: true, priceLine: true }
    };
    fixture
      .control(fixture.render(), "Price line color")
      .props.onChange({ target: { value: "#fedcba" } });
    assert.equal(fixture.writes.length, 0);
    assert.equal(instance(fixture).styles.value.priceLineColor, undefined);
    if (reset) {
      walk(
        fixture.render(),
        (node) => node.type === "button" && node.props.className === "technical-price-line-reset"
      )[0].props.onClick();
    }
    await fixture.submit(fixture.render());
    assert.equal(instance(fixture).styles.value.color, graphColor);
    assert.equal(Object.hasOwn(instance(fixture).styles.value, "priceLineColor"), !reset);
    if (!reset) assert.equal(instance(fixture).styles.value.priceLineColor, "#fedcba");
  }
});

test("cancel after editing price line color writes nothing", () => {
  const fixture = settings("atr", "en");
  fixture
    .control(fixture.render(), "Price line color")
    .props.onChange({ target: { value: "#fedcba" } });
  walk(
    fixture.render(),
    (node) => node.type === "button" && text(node) === "Cancel"
  )[0].props.onClick();
  assert.equal(fixture.writes.length, 0);
  assert.equal(instance(fixture).styles, undefined);
});

test("MTP151 uses three bulk editors and updates only the selected group on Save", async () => {
  const fixture = settings("mtp", "en");
  instance(fixture).params.preset = "mtpAll";
  const firstStyle = { color: "#123456", width: 3, visible: false };
  instance(fixture).styles = { "sma-4": firstStyle };
  const groupComponent = walk(
    fixture.render(),
    (node) => typeof node.type === "function" && node.type.name === "TechnicalMtpStyles"
  )[0];
  const groupTree = groupComponent.type(groupComponent.props);
  const groups = walk(groupTree, (node) => node.type === "section");
  assert.equal(groups.length, 3);
  assert.equal(
    walk(groupTree, (node) => node.type === "input" && node.props.type === "color").length,
    3
  );
  walk(groups[1], (node) => node.type === "input" && node.props.type === "color")[0].props.onChange(
    { target: { value: "#fedcba" } }
  );
  assert.equal(fixture.writes.length, 0);
  await fixture.submit(fixture.render());
  const styles = instance(fixture).styles;
  assert.equal(styles["sma-4"], firstStyle);
  assert.equal(styles["sma-164"].color, "#fedcba");
  assert.equal(styles["sma-440"].color, "#fedcba");
  assert.equal(Object.hasOwn(styles, "sma-446"), false);
});

test("retrospective and unreviewed sources cannot be selected as new numeric inputs", () => {
  const centered = core.createTechnicalIndicatorInstance("dpo", "centered", {
    params: { centered: true }
  });
  const retrospective = core.createTechnicalIndicatorInstance(
    "linear-regression-channel",
    "regression"
  );
  const unreviewed = core.createTechnicalIndicatorInstance("auto-trendlines", "automatic");
  const options = technicalInputOptions([centered, retrospective, unreviewed], "receiver");
  assert.deepEqual(options, []);
});
