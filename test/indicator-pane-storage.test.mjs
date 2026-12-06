import assert from "node:assert/strict";
import test from "node:test";
import { createPortableFixture } from "./helpers/portable-database.mjs";
import { createGuestFixture } from "./helpers/guest-recovery-database.mjs";

const fixture = await createPortableFixture();
const load = fixture.load;
const { validateBackup } = load("model/backup-format.ts");
const { withPortableBackupVersion, requiresIndicatorPaneBackupVersion } =
  load("model/backup-version.ts");
const { isDrawingBinding } = load("model/drawing-binding.ts");
const { createTechnicalIndicatorInstance: make, isTechnicalIndicatorInstanceList } = load(
  "model/technical-indicators/instances.ts"
);
const drive = load("services/drive/backup.ts");
const { assertReadableDrivePayload } = load("services/drive/reader-guard.ts");
const slots = load("services/drive/device-slot-package.ts");
const { applyYandexRemote } = load("services/yandex/apply-recovery.ts");

function portable(instances = []) {
  return {
    application: "personal-terminal",
    schemaVersion: 3,
    exportedAt: "2026-12-06T00:00:00.000Z",
    layout: { symbol: "SBER", technicalIndicators: instances },
    watchlist: [],
    drawings: [],
    images: [],
    views: []
  };
}
const input = (instanceId, outputId = "value") => ({
  kind: "indicator-output",
  instanceId,
  outputId
});
function drawing(binding) {
  return {
    id: "pane-line",
    name: "horizontalStraightLine",
    points: [{ timestamp: 1000, value: -1.25 }],
    binding
  };
}
function extended() {
  const atr = make("atr", "atr-source");
  const mtp = make("mtp", "mtp-target", {
    input: input(atr.id),
    params: { preset: "mtpAll" },
    styles: {
      "sma-4": {
        color: "#123456",
        width: 2,
        visible: true,
        priceLine: true,
        priceLineColor: "#abcdef"
      }
    }
  });
  const backup = portable([atr, mtp]);
  backup.drawings = [
    {
      symbol: "SBER",
      items: [drawing({ kind: "indicator", instanceId: mtp.id, outputId: "sma-4" })]
    }
  ];
  return backup;
}

test("feature schema3 covers each new field independently; unchanged1/2 and existing3 retain version", () => {
  for (const schemaVersion of [1, 2, 3]) {
    const backup = { ...portable(), schemaVersion };
    assert.equal(withPortableBackupVersion(backup).schemaVersion, schemaVersion);
    assert.equal(validateBackup(backup).schemaVersion, schemaVersion);
  }
  const source = make("sma", "source");
  for (const indicator of [
    make("mtp", "mtp"),
    make("ema", "dependent", { input: input("missing") }),
    make("ema", "colored", {
      styles: { value: { color: "#123456", width: 1, visible: true, priceLineColor: "#fedcba" } }
    })
  ]) {
    const value = { ...portable([source, indicator]), schemaVersion: 2 };
    assert.equal(requiresIndicatorPaneBackupVersion(value), true);
    assert.equal(withPortableBackupVersion(value).schemaVersion, 3);
    assert.throws(() => validateBackup(value), /структура/);
    assert.equal(validateBackup(withPortableBackupVersion(value)).schemaVersion, 3);
  }
  for (const binding of [
    { kind: "legacy-volume" },
    { kind: "indicator", instanceId: "gone", outputId: "gone" }
  ]) {
    const value = {
      ...portable(),
      schemaVersion: 2,
      drawings: [{ symbol: "SBER", items: [drawing(binding)] }]
    };
    assert.equal(withPortableBackupVersion(value).schemaVersion, 3);
    assert.throws(() => validateBackup(value));
  }
});

test("binding and input validators reject extra fields, malformed ids, colors and accessors without executing them", () => {
  let invoked = 0;
  const accessor = { kind: "indicator", outputId: "value" };
  Object.defineProperty(accessor, "instanceId", {
    get() {
      invoked++;
      return "source";
    }
  });
  for (const binding of [
    accessor,
    { kind: "legacy-volume", outputId: "value" },
    { kind: "indicator", instanceId: "bad id", outputId: "value" },
    { kind: "indicator", instanceId: "source", outputId: "value", future: true }
  ])
    assert.equal(isDrawingBinding(binding), false);
  assert.equal(invoked, 0);
  const guarded = portable();
  guarded.drawings = [{ symbol: "SBER", items: [drawing(accessor)] }];
  assert.throws(() => drive.sanitizeDriveBackup(guarded), { code: "remote-invalid" });
  assert.throws(() => assertReadableDrivePayload(guarded), { code: "remote-invalid" });
  const arrayAccessor = [];
  Object.defineProperty(arrayAccessor, "0", { get() { invoked++; return make("mtp", "hidden"); } });
  assert.equal(requiresIndicatorPaneBackupVersion({ layout: { technicalIndicators: arrayAccessor } }), false);
  assert.equal(invoked, 0);
  const source = make("ema", "source");
  for (const change of [
    { input: { ...input("missing"), future: true } },
    { input: input("missing", "bad output") },
    { styles: { value: { color: "#123456", width: 1, visible: true, priceLineColor: "red" } } }
  ])
    assert.equal(isTechnicalIndicatorInstanceList([{ ...source, ...change }]), false);
});

test("schema3 JSON and guarded Drive keep complete input/style/binding, including unavailable and inactive outputs", () => {
  const backup = extended();
  backup.layout.technicalIndicators.push(make("ema", "orphan", { input: input("other-slot") }));
  backup.drawings[0].items.push(
    drawing({ kind: "indicator", instanceId: "other-slot", outputId: "unknown-output" })
  );
  backup.drawings[0].items[1].id = "orphan-line";
  backup.layout.technicalIndicators[1].params.preset = "mtp160";
  backup.layout.technicalIndicators.push(
    make("sma", "inactive", { input: input("mtp-target", "sma-640") })
  );
  const json = JSON.parse(JSON.stringify(backup));
  assert.deepEqual(validateBackup(json), json);
  assert.deepEqual(assertReadableDrivePayload(json), json);
  assert.equal(
    drive.sanitizeDriveBackup(json).layout.technicalIndicators[2].input.instanceId,
    "other-slot"
  );
  for (const schemaVersion of [4, 99])
    assert.throws(() => assertReadableDrivePayload({ ...json, schemaVersion }), {
      code: "unsupported-format"
    });
  const unknown = structuredClone(json);
  unknown.drawings[0].items[0].binding.futureScale = "future";
  assert.throws(() => assertReadableDrivePayload(unknown), { code: "unsupported-format" });
});

test("save/import reject cycles, self-input, incompatible formula and unknown output before writes; missing sources persist", async () => {
  const first = make("ema", "first");
  const second = make("sma", "second", { input: input("first") });
  const invalidLists = [
    [{ ...first, input: input("second") }, second],
    [{ ...first, input: input("first") }],
    [first, make("atr", "ohlc-only", { input: input("first") })],
    [first, { ...second, input: input("first", "unknown") }]
  ];
  await fixture.storage.savePreferences("guard-test", { symbol: "SBER" });
  const before = structuredClone([...fixture.database.stores.preferences]);
  for (const list of invalidLists) {
    assert.equal(isTechnicalIndicatorInstanceList(list), false);
    assert.throws(() =>
      fixture.storage.savePreferences("guard-test", { technicalIndicators: list })
    );
    await assert.rejects(
      fixture.storage.importBackup("guard-test", portable(list), { replacePortable: true })
    );
    assert.deepEqual([...fixture.database.stores.preferences], before);
  }
  const missing = make("ema", "orphan", { input: input("missing") });
  await fixture.storage.savePreferences("orphan-owner", { technicalIndicators: [missing] });
  assert.deepEqual((await fixture.storage.loadPreferences("orphan-owner")).technicalIndicators, [
    missing
  ]);
});

test("local import/export and v2 facade preserve schema3 plus binary history and vault records", async () => {
  const owner = "roundtrip-owner";
  const codec = load("model/history-codec.ts");
  const bytes = codec.encodeCandles([
    { timestamp: 1700000000000, open: 1, high: 2, low: 0, close: 1, volume: 5 }
  ]);
  fixture.database.stores.vault.set("protected-key", {
    id: "protected-key",
    opaque: new Uint8Array([9, 8, 7])
  });
  fixture.database.stores.history.set("history-block", {
    id: "history-block",
    owner,
    uid: "bank-uid",
    timeframe: "1m",
    day: "2023-11-14",
    data: bytes
  });
  const incoming = extended();
  await fixture.storage.importBackup(owner, incoming, { replacePortable: true });
  const result = await fixture.storage.createBackup(owner);
  assert.equal(result.schemaVersion, 3);
  assert.deepEqual(result.layout, incoming.layout);
  assert.deepEqual(result.drawings, incoming.drawings);
  assert.deepEqual(fixture.database.stores.history.get("history-block").data, bytes);
  assert.deepEqual(
    fixture.database.stores.vault.get("protected-key").opaque,
    new Uint8Array([9, 8, 7])
  );
  await fixture.storage.importBackup("empty-schema3", portable());
  assert.equal((await fixture.storage.createBackup("empty-schema3")).schemaVersion, 3);
  const v2 = load("services/storage-v2.ts");
  await v2.importBackup("facade-owner", incoming);
  assert.equal((await v2.createBackup("facade-owner")).schemaVersion, 3);
  await fixture.storage.importBackup("raw-schema3-owner", portable());
  assert.equal((await v2.createBackup("raw-schema3-owner")).schemaVersion, 3);
});

test("Drive and device-slot content identity ignore schema3 export timestamp and restore all pane data", async () => {
  const backup = extended();
  const another = { ...backup, exportedAt: "2030-01-01T00:00:00.000Z" };
  const first = await drive.prepareDriveBackup(backup);
  const second = await drive.prepareDriveBackup(another);
  assert.equal(await first.payload.text(), await second.payload.text());
  const a = await slots.prepareDeviceSlotVersion(first);
  const b = await slots.prepareDeviceSlotVersion(second);
  assert.deepEqual(a.reference, b.reference);
  const restored = await slots.restoreDeviceSlotVersion(a);
  assert.equal(restored.schemaVersion, 3);
  assert.deepEqual(restored.layout, backup.layout);
  assert.deepEqual(restored.drawings, backup.drawings);
});

test("guest projection and Yandex apply accept schema3 without stripping extended fields", async () => {
  const backup = extended();
  const { projectGuest } = load("services/storage-guest-projection.ts");
  const projection = projectGuest({
    layout: { owner: "guest", value: backup.layout },
    watchlist: undefined,
    market: undefined,
    drawings: backup.drawings.map((doc) => ({ owner: "guest", ...doc })),
    views: [],
    cameras: [],
    images: [],
    history: [],
    coverage: [],
    historyCount: 0,
    coverageCount: 0
  });
  assert.equal(projection.backup.schemaVersion, 3);
  assert.deepEqual(projection.backup.layout, backup.layout);
  assert.deepEqual(projection.backup.drawings, backup.drawings);
  const empty = projectGuest({
    portableVersion: { owner: "guest", value: 3 },
    layout: { owner: "guest", value: {} },
    watchlist: undefined, market: undefined, drawings: [], views: [], cameras: [],
    images: [], history: [], coverage: [], historyCount: 0, coverageCount: 0
  });
  assert.equal(empty.backup.schemaVersion, 3);
  const digest = await drive.driveBackupDigest(backup);
  let accepted = 0;
  await applyYandexRemote(
    {
      decode: async () => backup,
      guard: { signal: new AbortController().signal, isCurrent: () => true },
      host: { scope: () => ({ revision: 1 }) },
      captured: { revision: 1, digest },
      heads: ["head"],
      actions: {
        accept: async () => {
          accepted++;
        }
      },
      journal: {}
    },
    { revision: { digest } }
  );
  assert.equal(accepted, 1);
});

const workspaceSource = (owner, backup) => ({
  owner, physical: owner, backup, images: [], cameras: [], history: [], coverage: [], populated: true
});

test("identity merge remaps complete downstream-first chains and drawing bindings before deduplication", () => {
  const { mergeDeviceWorkspace } = load("model/workspace-identity.ts");
  const atr = make("atr", "atr");
  const ema = make("ema", "ema", { input: input("atr") });
  const sma = make("sma", "sma", { input: input("ema") });
  const a = portable([atr, ema, sma]);
  const b = portable([structuredClone(sma), structuredClone(ema), make("atr", "atr", { params: { length: 21 } })]);
  a.drawings = [{ symbol: "SBER", items: [drawing({ kind: "indicator", instanceId: "ema", outputId: "value" })] }];
  b.drawings = structuredClone(a.drawings);
  const sources = [workspaceSource("public", a), workspaceSource("bank", b)];
  const before = structuredClone(sources);
  const result = mergeDeviceWorkspace(sources);
  assert.deepEqual(result, mergeDeviceWorkspace(sources));
  assert.deepEqual(sources, before);
  const layout = result.writes.find(({ value }) => value.id === "layout:profile-v2:device").value.value;
  assert.equal(layout.technicalIndicators.length, 6);
  assert.equal(isTechnicalIndicatorInstanceList(layout.technicalIndicators), true);
  const incoming = layout.technicalIndicators.slice(3);
  const incomingAtr = incoming.find((item) => item.definitionId === "atr");
  const incomingEma = incoming.find((item) => item.definitionId === "ema");
  const incomingSma = incoming.find((item) => item.definitionId === "sma");
  assert.notEqual(incomingAtr.id, "atr");
  assert.equal(incomingEma.input.instanceId, incomingAtr.id);
  assert.equal(incomingSma.input.instanceId, incomingEma.id);
  const items = result.writes.find(({ store }) => store === "drawings").value.items;
  assert.equal(items.length, 2);
  assert.equal(items[0].binding.instanceId, "ema");
  assert.equal(items[1].binding.instanceId, incomingEma.id);
  const equal = mergeDeviceWorkspace([workspaceSource("public", a), workspaceSource("bank", structuredClone(a))]);
  assert.equal(equal.writes.find(({ value }) => value.id === "layout:profile-v2:device").value.value.technicalIndicators.length, 3);
});

test("identity merge preserves unresolved references across owners instead of attaching them to a different study", () => {
  const { mergeDeviceWorkspace } = load("model/workspace-identity.ts");
  const a = portable([make("atr", "primary-source"), make("ema", "primary-orphan", { input: input("future-source") })]);
  const b = portable([make("ema", "future-source"), make("sma", "secondary-orphan", { input: input("primary-source") })]);
  b.drawings = [{ symbol: "SBER", items: [drawing({ kind: "indicator", instanceId: "primary-source", outputId: "value" })] }];
  const result = mergeDeviceWorkspace([workspaceSource("public", a), workspaceSource("bank", b)]);
  const instances = result.writes.find(({ value }) => value.id === "layout:profile-v2:device").value.value.technicalIndicators;
  const ids = new Set(instances.map((item) => item.id));
  const primary = instances.find((item) => item.id === "primary-orphan");
  const secondary = instances.find((item) => item.id === "secondary-orphan");
  assert.equal(ids.has(primary.input.instanceId), false);
  assert.equal(ids.has(secondary.input.instanceId), false);
  assert.notEqual(secondary.input.instanceId, "primary-source");
  const bound = result.writes.find(({ store }) => store === "drawings").value.items[0];
  assert.equal(bound.binding.instanceId, secondary.input.instanceId);
});

test("migration stages secondary slot ids and input links with the same remaps as shared drawing bindings", async (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const values = new Map();
  const local = {
    get length() { return values.size; },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value)
  };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: local });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else delete globalThis.localStorage;
  });
  const f = await createGuestFixture();
  const { prepareDeviceWorkspace } = f.load("services/workspace-identity.ts");
  const primary = { technicalIndicators: [
    make("atr", "atr"), make("ema", "ema", { input: input("atr") })
  ] };
  const secondary = { technicalIndicators: [
    make("ema", "ema", { input: input("atr") }),
    make("atr", "atr", { params: { length: 21 } })
  ] };
  await f.storage.savePreferences("public", primary);
  await f.storage.savePreferences("bank", secondary);
  await f.storage.saveDrawings("bank", "SBER", [drawing({ kind: "indicator", instanceId: "ema", outputId: "value" })]);
  const original = JSON.stringify(secondary);
  values.set('mtp:workspace:["bank",2]:preferences', original);
  await prepareDeviceWorkspace({ preferredOwner: "public", valid: () => true });
  const targetKey = 'mtp:workspace:["device",2]:preferences';
  const staged = JSON.parse(values.get(targetKey));
  const slotSource = staged.technicalIndicators.find((item) => item.definitionId === "atr");
  const slotDependent = staged.technicalIndicators.find((item) => item.definitionId === "ema");
  assert.notEqual(slotSource.id, "atr");
  assert.notEqual(slotDependent.id, "ema");
  assert.equal(slotSource.params.length, 21);
  assert.equal(slotDependent.input.instanceId, slotSource.id);
  assert.equal(isTechnicalIndicatorInstanceList(staged.technicalIndicators), true);
  const drawings = await f.storage.loadDrawings("profile-v2:device", "SBER");
  assert.equal(drawings[0].binding.instanceId, slotDependent.id);
  assert.equal(values.get('mtp:workspace:["bank",2]:preferences'), original);
  values.delete(targetKey);
  await prepareDeviceWorkspace({ valid: () => true });
  assert.deepEqual(JSON.parse(values.get(targetKey)), staged);
});
