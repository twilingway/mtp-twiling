import assert from "node:assert/strict";
import test from "node:test";
import { sourceModules } from "./helpers/watchlist-sections.mjs";

function find(node, predicate) {
  if (!node || typeof node !== "object") return undefined;
  if (Array.isArray(node)) return node.map((item) => find(item, predicate)).find(Boolean);
  return predicate(node) ? node : find(node.props?.children, predicate);
}

function fixture(key, previous) {
  const hooks = [];
  let hook = 0;
  const writes = [];
  const state = {
    editingIndicator: key,
    dialog: "indicator-settings",
    preferences: { chartSettings: { indicatorOptions: { [key]: previous } } }
  };
  const controller = {
    getSnapshot: () => state,
    setChartSettings: async (patch) => {
      writes.push(patch);
      state.preferences.chartSettings = { ...state.preferences.chartSettings, ...patch };
    },
    scheduleOlderHistory() {},
    setDialog: (dialog) => {
      state.dialog = dialog;
    },
    notify: (message) => assert.fail(message)
  };
  const jsx = (type, props) => ({ type, props });
  const load = sourceModules({
    react: {
      useState: (initial) => {
        const index = hook++;
        if (!(index in hooks)) hooks[index] = typeof initial === "function" ? initial() : initial;
        return [
          hooks[index],
          (value) => {
            hooks[index] = value;
          }
        ];
      }
    },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "screens/terminal/context.tsx": { useTerminal: () => ({ controller, state }) },
    "screens/terminal/Modal.tsx": { Modal: "modal" },
    "screens/terminal/ChartSettingsSections.tsx": { ChartSettingsSections: "sections" },
    "screens/terminal/ClockZoneControl.tsx": { TimeZonePicker: "zone" }
  });
  const { IndicatorSettingsDialog } = load("screens/terminal/ChartSettingsDialog.js");
  return {
    state,
    writes,
    render() {
      hook = 0;
      return IndicatorSettingsDialog();
    }
  };
}

test("each legacy indicator defaults its crosshair values on and can persist an independent choice", async () => {
  const keys = ["ma", "ema", "volume"];
  for (const key of keys) {
    const f = fixture(key);
    let view = f.render();
    const checkbox = find(view, (node) => node.props?.name === "crosshair-values");
    assert.equal(checkbox.props.checked, true, key);
    checkbox.props.onChange({ target: { checked: false } });
    view = f.render();
    const untouched = { color: "#123456", width: 3, opacity: 0.4, crosshairValues: true };
    f.state.preferences.chartSettings.indicatorOptions.ema = untouched;
    find(view, (node) => node.type === "form").props.onSubmit({
      preventDefault() {},
      currentTarget: { isConnected: true }
    });
    await Promise.resolve();
    assert.equal(f.writes[0].indicatorOptions[key].crosshairValues, false, key);
    if (key !== "ema") assert.equal(f.writes[0].indicatorOptions.ema, untouched);
    const reopened = fixture(key, f.writes[0].indicatorOptions[key]);
    assert.equal(
      find(reopened.render(), (node) => node.props?.name === "crosshair-values").props.checked,
      false
    );
  }
});

test("MTP settings omit the inactive crosshair switch without dropping stored profile options", async () => {
  for (const key of ["mtp160", "mtp440", "mtp640", "mtpAll"]) {
    const f = fixture(key, { crosshairValues: true, color: "#123456", width: 2 });
    const view = f.render();
    assert.equal(
      find(view, (node) => node.props?.name === "crosshair-values"),
      undefined
    );
    find(view, (node) => node.type === "form").props.onSubmit({
      preventDefault() {},
      currentTarget: { isConnected: true }
    });
    await Promise.resolve();
    assert.equal(f.writes[0].indicatorOptions[key].crosshairValues, true);
  }
});

test("JSON and cloud backups preserve an explicit legacy crosshair choice and reject non-booleans", async () => {
  const load = sourceModules();
  const { isChartSettings, validateBackup } = load("model/backup-format.js");
  const { prepareDriveBackup, restoreDriveBackup } = load("services/drive/backup.js");
  const indicatorOptions = {
    ma: { color: "#123456", width: 2, opacity: 0.6, crosshairValues: false },
    mtpAll: { color: "#abcdef", width: 1, crosshairValues: true }
  };
  const backup = {
    application: "personal-terminal",
    schemaVersion: 2,
    layout: { chartSettings: { indicatorOptions } },
    drawings: [],
    images: []
  };
  assert.deepEqual(validateBackup(backup).layout.chartSettings.indicatorOptions, indicatorOptions);
  const prepared = await prepareDriveBackup(backup);
  const restored = await restoreDriveBackup(prepared.payload, []);
  assert.deepEqual(restored.layout.chartSettings.indicatorOptions, indicatorOptions);
  for (const crosshairValues of [null, "false", 0, {}])
    assert.equal(
      isChartSettings({
        indicatorOptions: {
          ma: { ...indicatorOptions.ma, crosshairValues }
        }
      }),
      false
    );
});
