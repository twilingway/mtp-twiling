import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { browserEntryPoints } from "../scripts/browser-build-config.mjs";

const root = fileURLToPath(new URL("../src/", import.meta.url));
const plain = (value) => JSON.parse(JSON.stringify(value));
const tick = () => new Promise((resolve) => setImmediate(resolve));
const damaged = {
  camera: { barSpace: 0.00001, rightOffsetBars: -1000000 },
  from: 1,
  to: 2,
  anchor: { timestamp: 100, xFraction: 0.1 },
  barSpace: 0.00001,
  offsetRight: -90000
};
const standard = { camera: { barSpace: 6, rightOffsetBars: 8 } };
const target = { owner: "device", key: "VTBR:4h:tradingview:365" };
function sources(overrides = {}, globals = {}) {
  const context = vm.createContext({
    console,
    Date,
    Math,
    Map,
    Set,
    Promise,
    URL,
    setTimeout,
    clearTimeout,
    ...globals
  });
  const modules = new Map(),
    loaded = [];
  function load(relative) {
    const file = path.resolve(root, relative).replace(/\.js$/, ".ts");
    const key = path.relative(root, file).replaceAll(path.sep, "/");
    if (Object.hasOwn(overrides, key)) return overrides[key];
    if (modules.has(key)) return modules.get(key).exports;
    loaded.push(key);
    const module = { exports: {} };
    modules.set(key, module);
    const code = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
    }).outputText;
    new vm.Script(`(function(require,module,exports){${code}\n})`).runInContext(context)(
      (specifier) => load(path.relative(root, path.resolve(path.dirname(file), specifier))),
      module,
      module.exports
    );
    return module.exports;
  }
  return { load, loaded };
}
function storage(initial = []) {
  const records = new Map(initial.map((record) => [record.id, structuredClone(record)]));
  const transactions = [],
    accesses = [];
  let gate;
  const api = {
    get: async (store, id) => {
      accesses.push([store, id]);
      return structuredClone(records.get(id));
    },
    put: async (store, record) => {
      if (gate) await gate;
      records.set(record.id, structuredClone(record));
    },
    transaction: (stores, action) =>
      new Promise((resolve, reject) => {
        transactions.push(stores);
        const updates = new Map(),
          deletes = new Set();
        let pending = 0,
          finished = false,
          aborted = false;
        const settle = () =>
          queueMicrotask(() => {
            if (aborted || pending || !finished) return;
            for (const id of deletes) records.delete(id);
            for (const [id, record] of updates) records.set(id, structuredClone(record));
            resolve();
          });
        const tx = {
          abort() {
            aborted = true;
            reject(new Error("transaction aborted"));
          },
          objectStore(store) {
            assert.equal(store, "preferences");
            return {
              put(record) {
                updates.set(record.id, record);
              },
              delete(id) {
                deletes.add(id);
              },
              get(id) {
                accesses.push([store, id]);
                pending++;
                const request = { result: structuredClone(records.get(id)) };
                queueMicrotask(() => {
                  try {
                    request.onsuccess?.();
                  } catch (error) {
                    reject(error);
                  }
                  pending--;
                  settle();
                });
                return request;
              }
            };
          }
        };
        action(tx);
        finished = true;
        settle();
      }),
    db: {
      transaction: (store) => ({
        objectStore: () => ({
          getAll(range) {
            assert.equal(store, "preferences");
            const request = {};
            queueMicrotask(() => {
              request.result = [...records.values()].filter(
                (row) => row.id >= range.lower && row.id <= range.upper
              );
              request.onsuccess?.();
            });
            return request;
          }
        })
      })
    }
  };
  const overrides = {
    "services/storage-db.ts": api,
    "services/storage-v2-migration.ts": {
      physicalOwner: (owner) => `profile-v2:${owner}`,
      prepareProfileV2: async () => {}
    },
    "services/storage-v2.ts": {
      loadView: async (owner, key) =>
        (await api.get("preferences", `view:profile-v2:${owner}:${key}`))?.value,
      saveView: async (owner, key, value) =>
        api.put("preferences", {
          id: `view:profile-v2:${owner}:${key}`,
          owner: `profile-v2:${owner}`,
          viewKey: key,
          value
        })
    }
  };
  return {
    records,
    transactions,
    accesses,
    overrides,
    blockWrites(promise) {
      gate = promise;
    }
  };
}
const primaryRecords = () => [
  {
    id: `view:profile-v2:device:${target.key}`,
    owner: "profile-v2:device",
    viewKey: target.key,
    value: damaged
  },
  { id: `view:device:${target.key}`, owner: "device", viewKey: target.key, value: damaged },
  {
    id: "chart-camera:profile-v2:device:tradingview",
    owner: "profile-v2:device",
    value: { symbol: "VTBR", timeframe: "4h", camera: damaged.camera }
  },
  {
    id: "chart-camera:profile-v2:device:tradingview:4h",
    owner: "profile-v2:device",
    value: { symbol: "VTBR", camera: damaged.camera }
  },
  {
    id: "chart-camera:device:tradingview",
    owner: "device",
    value: { symbol: "VTBR", camera: damaged.camera }
  },
  {
    id: "chart-camera:device:tradingview:4h",
    owner: "device",
    value: { symbol: "VTBR", camera: damaged.camera }
  }
];

test("pure plan rejects invalid scopes before any write, preserves small valid cameras on normal boot", async () => {
  const store = storage(primaryRecords()),
    { load } = sources(store.overrides);
  const { planCameraRecovery } = load("model/chart-camera-recovery.ts");
  const { recoverChartCamera } = load("services/chart-camera-recovery.ts");
  assert.deepEqual(plain(planCameraRecovery(target).view), standard);
  for (const invalid of [
    { ...target, owner: "guest" },
    { ...target, owner: "profile-v2:device" },
    { ...target, owner: "../device" },
    { ...target, slot: 1 },
    { ...target, slot: 17 },
    { ...target, slot: 2.5 },
    { ...target, key: "VTBR:no:tradingview:365" },
    { ...target, key: "VTBR:4h:unknown:365" },
    { ...target, key: "VTBR:4h:tradingview:NaN" }
  ])
    await assert.rejects(recoverChartCamera(invalid));
  assert.equal(store.transactions.length, 0);
  const { loadChartView } = load("services/chart-camera.ts");
  assert.deepEqual(plain(await loadChartView("device", target.key)), damaged);
  assert.equal(store.transactions.length, 0);
});

test("primary recovery touches exact camera records; neighbors remain byte identical after repeat and reload", async () => {
  const neighbors = [
    {
      id: "layout:profile-v2:device",
      owner: "profile-v2:device",
      value: {
        symbol: "VTBR",
        indicators: { mtp160: true },
        chartSettings: { background: "#123456" }
      }
    },
    {
      id: "view:profile-v2:device:VTBR:1d:tradingview:365",
      owner: "profile-v2:device",
      viewKey: "VTBR:1d:tradingview:365",
      value: damaged
    },
    { id: `view:profile-v2:other:${target.key}`, owner: "profile-v2:other", value: damaged },
    { id: "chart-camera:profile-v2:device:kline", value: damaged },
    { id: 'workspace-camera:["device",2,"VTBR:4h:tradingview:365"]', value: damaged },
    { id: "unrelated-preference", owner: "device", value: { keep: [1, 2, 3] } }
  ];
  const store = storage([...primaryRecords(), ...neighbors]);
  const before = neighbors.map((row) => JSON.stringify(store.records.get(row.id)));
  const { load } = sources(store.overrides);
  const { recoverChartCamera } = load("services/chart-camera-recovery.ts");
  await load("services/chart-camera.ts").loadChartView("device", target.key); // warm module memory
  await recoverChartCamera(target);
  const after = JSON.stringify([...store.records]);
  await recoverChartCamera(target);
  assert.equal(JSON.stringify([...store.records]), after);
  assert.deepEqual(
    neighbors.map((row) => JSON.stringify(store.records.get(row.id))),
    before
  );
  assert.deepEqual(plain(store.transactions), [["preferences"], ["preferences"]]);
  assert.deepEqual(plain(store.records.get(`view:device:${target.key}`).value), standard);
  assert.equal(store.records.has("chart-camera:profile-v2:device:tradingview:4h"), false);
  assert.equal(store.records.has("chart-camera:device:tradingview"), false);
  assert.equal(store.records.has("chart-camera:device:tradingview:4h"), false);
  for (const api of [
    load("services/chart-camera.ts"),
    sources(store.overrides).load("services/chart-camera.ts")
  ])
    assert.deepEqual(plain(await api.loadChartView("device", target.key)), standard);
  assert.ok(store.accesses.every(([name]) => name === "preferences"));
});

test("queued and in-flight primary writes cannot restore old memory or disk, including writes during recovery", async () => {
  const store = storage(primaryRecords()),
    { load } = sources(store.overrides);
  const camera = load("services/chart-camera.ts"),
    recovery = load("services/chart-camera-recovery.ts");
  let release;
  store.blockWrites(
    new Promise((resolve) => {
      release = resolve;
    })
  );
  const inflight = camera.saveChartView("device", target.key, damaged);
  await tick();
  const queued = camera.saveChartView("device", target.key, { ...damaged, to: 999 });
  const recovering = recovery.recoverChartCamera(target);
  await camera.saveChartView("device", target.key, { ...damaged, from: -999 });
  release();
  await Promise.all([inflight, queued, recovering]);
  assert.deepEqual(plain(await camera.loadChartView("device", target.key)), standard);
  assert.deepEqual(
    plain(
      await sources(store.overrides)
        .load("services/chart-camera.ts")
        .loadChartView("device", target.key)
    ),
    standard
  );
});

test("auxiliary recovery fences exact slot queue and removes symbol legacy fallback", async () => {
  const aux = { ...target, slot: 2 };
  const legacy = 'workspace-camera-shared:["device",2,"VTBR","tradingview"]';
  const neighbor = {
    id: 'workspace-camera:["device",3,"VTBR:4h:tradingview:365"]',
    value: damaged
  };
  const store = storage([
    { id: 'workspace-camera:["device",2,"VTBR:4h:tradingview:365"]', value: damaged },
    { id: legacy, value: { symbol: "VTBR", timeframe: "4h", camera: damaged.camera } },
    neighbor
  ]);
  const { load } = sources(store.overrides),
    camera = load("services/workspace-camera.ts");
  await camera.loadWorkspaceView("device", 2, target.key); // warm legacy path
  let release;
  store.blockWrites(
    new Promise((resolve) => {
      release = resolve;
    })
  );
  const saving = camera.saveWorkspaceView("device", 2, target.key, damaged);
  await tick();
  const recovering = load("services/chart-camera-recovery.ts").recoverChartCamera(aux);
  await camera.saveWorkspaceView("device", 2, target.key, damaged);
  release();
  await Promise.all([saving, recovering]);
  assert.equal(store.records.has(legacy), false);
  assert.deepEqual(store.records.get(neighbor.id), neighbor);
  assert.deepEqual(plain(await camera.loadWorkspaceView("device", 2, target.key)), standard);
  assert.deepEqual(
    plain(
      await sources(store.overrides)
        .load("services/workspace-camera.ts")
        .loadWorkspaceView("device", 2, target.key)
    ),
    standard
  );
});

test("ordinary primary per-view saves overlap, while recovery waits for every older in-flight write", async () => {
  const store = storage(primaryRecords());
  const storageApi = store.overrides["services/storage-v2.ts"];
  const persist = storageApi.saveView;
  let release,
    entered = 0;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  storageApi.saveView = async (...args) => {
    if (++entered === 1) await gate;
    await persist(...args);
  };
  const { load } = sources(store.overrides);
  const camera = load("services/chart-camera.ts");
  const first = camera.saveChartView("device", target.key, damaged);
  const second = camera.saveChartView("device", target.key, { ...damaged, to: 999 });
  assert.equal(entered, 2, "unrelated UI intents must not wait behind an earlier per-view save");
  await second;
  let recovered = false;
  const recovering = load("services/chart-camera-recovery.ts")
    .recoverChartCamera(target)
    .then(() => {
      recovered = true;
    });
  await tick();
  assert.equal(recovered, false, "recovery must drain the earlier concurrently started save too");
  release();
  await Promise.all([first, recovering]);
  assert.deepEqual(plain(await camera.loadChartView("device", target.key)), standard);
  assert.deepEqual(
    plain(store.records.get(`view:profile-v2:device:${target.key}`).value),
    standard
  );
});

test("late primary and auxiliary reads restart after a recovery generation change", async () => {
  for (const slot of [undefined, 2]) {
    const store = storage(primaryRecords());
    const db = store.overrides["services/storage-db.ts"],
      originalGet = db.get;
    let release,
      blocked = false;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    db.get = async (name, id) => {
      const value = await originalGet(name, id);
      if (
        (!blocked && id.includes("chart-camera:")) ||
        (!blocked && id.startsWith("workspace-camera-shared:"))
      ) {
        blocked = true;
        await gate;
      }
      return value;
    };
    const { load } = sources(store.overrides);
    const camera = load(
      slot === undefined ? "services/chart-camera.ts" : "services/workspace-camera.ts"
    );
    const pending =
      slot === undefined
        ? camera.loadChartView("device", target.key)
        : camera.loadWorkspaceView("device", slot, target.key);
    await tick();
    await load("services/chart-camera-recovery.ts").recoverChartCamera({
      ...target,
      ...(slot ? { slot } : {})
    });
    release();
    assert.deepEqual(plain(await pending), standard);
  }
});

test("KLine recovery uses native initial camera, foreign owner collision aborts atomically", async () => {
  const store = storage(primaryRecords()),
    { load } = sources(store.overrides);
  const recovery = load("services/chart-camera-recovery.ts");
  await recovery.recoverChartCamera({ owner: "device", key: "VTBR:4h:kline:365" });
  assert.deepEqual(store.records.get("view:profile-v2:device:VTBR:4h:kline:365").value, {});
  assert.equal(store.records.has("chart-camera:profile-v2:device:kline"), false);
  store.records.set(`view:device:${target.key}`, {
    id: `view:device:${target.key}`,
    owner: "other",
    value: damaged
  });
  const before = JSON.stringify([...store.records]);
  await assert.rejects(recovery.recoverChartCamera(target));
  assert.equal(JSON.stringify([...store.records]), before);
  store.records.delete(`view:device:${target.key}`);
  await recovery.recoverChartCamera(target); // rejected transaction released fence
});

test("current device targets use committed presentation overlays and do not read secrets or history", async () => {
  const key = (slot, field) => `mtp:workspace:${JSON.stringify(["device", slot])}:${field}`;
  const store = storage([
    {
      id: "device-workspace-migration:v1",
      phase: "applied",
      binding: { primaryOwner: "old" },
      presentation: [
        {
          key: "mtp:workspace-presentation:device",
          value: JSON.stringify({ layoutId: "2-balanced" })
        }
      ]
    },
    {
      id: "layout:profile-v2:device",
      value: { symbol: "VTBR", timeframe: "4h", engine: "tradingview", rangeDays: 365 }
    },
    { id: "watchlist:profile-v2:device", value: [{ uid: "gazp-uid", symbol: "GAZP" }] },
    {
      id: `device-workspace-local:${key(2, "instrument")}`,
      key: key(2, "instrument"),
      value: "gazp-uid"
    },
    {
      id: `device-workspace-local:${key(2, "preferences")}`,
      key: key(2, "preferences"),
      value: JSON.stringify({ timeframe: "1d", engine: "kline" })
    }
  ]);
  const { load } = sources(store.overrides, {
    localStorage: { getItem: () => null },
    IDBKeyRange: { bound: (lower, upper) => ({ lower, upper }) }
  });
  const result = await load(
    "services/chart-camera-recovery-targets.ts"
  ).readCameraRecoveryChoices();
  assert.equal(result.owner, "device");
  assert.deepEqual(plain(result.targets.map((choice) => choice.target)), [
    target,
    { owner: "device", slot: 2, key: "GAZP:1d:kline:365" }
  ]);
  assert.equal(store.transactions.length, 0);
  assert.ok(store.accesses.every(([name]) => name === "preferences"));
});

test("fallback journal still recovers canonical device and preserves distinct legacy profile cameras", async () => {
  const legacy = {
    id: "view:profile-v2:old:OLD:1d:tradingview:365",
    owner: "profile-v2:old",
    value: damaged
  };
  const store = storage([
    ...primaryRecords(),
    legacy,
    {
      id: "device-workspace-migration:v1",
      phase: "fallback",
      binding: { primaryOwner: "old" },
      presentation: []
    },
    {
      id: "layout:profile-v2:device",
      value: { symbol: "VTBR", timeframe: "4h", engine: "tradingview", rangeDays: 365 }
    },
    {
      id: "layout:profile-v2:old",
      value: { symbol: "OLD", timeframe: "1d", engine: "tradingview", rangeDays: 365 }
    }
  ]);
  const { load } = sources(store.overrides, {
    localStorage: {
      getItem: () => {
        throw new Error("blocked");
      }
    }
  });
  const choices = await load(
    "services/chart-camera-recovery-targets.ts"
  ).readCameraRecoveryChoices();
  assert.equal(choices.owner, "device");
  assert.deepEqual(plain(choices.targets[0].target), target);
  await load("services/chart-camera-recovery.ts").recoverChartCamera(choices.targets[0].target);
  assert.deepEqual(store.records.get(legacy.id), legacy);
  assert.deepEqual(
    plain(store.records.get(`view:profile-v2:device:${target.key}`).value),
    standard
  );
});

test("late auxiliary symbol fallback is not cached after recovery", async () => {
  const legacyId = 'workspace-camera-shared:["device",2,"VTBR","tradingview"]';
  const store = storage([
    { id: legacyId, value: { symbol: "VTBR", timeframe: "4h", camera: damaged.camera } }
  ]);
  const db = store.overrides["services/storage-db.ts"],
    originalGet = db.get;
  let release,
    blocked = false;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  db.get = async (name, id) => {
    const value = await originalGet(name, id);
    if (!blocked && id === legacyId) {
      blocked = true;
      await gate;
    }
    return value;
  };
  const { load } = sources(store.overrides);
  const camera = load("services/workspace-camera.ts");
  const pending = camera.loadWorkspaceView("device", 2, target.key);
  await tick();
  assert.ok(blocked);
  await load("services/chart-camera-recovery.ts").recoverChartCamera({ ...target, slot: 2 });
  release();
  assert.deepEqual(plain(await pending), standard);
});

test("guest source metadata does not prevent recovering committed device cameras", async () => {
  const store = storage([
    ...primaryRecords(),
    {
      id: "device-workspace-migration:v1",
      phase: "applied",
      binding: { primaryOwner: "guest" },
      presentation: []
    },
    {
      id: "layout:profile-v2:device",
      value: { symbol: "VTBR", timeframe: "4h", engine: "tradingview", rangeDays: 365 }
    }
  ]);
  const { load } = sources(store.overrides, { localStorage: { getItem: () => null } });
  const choices = await load(
    "services/chart-camera-recovery-targets.ts"
  ).readCameraRecoveryChoices();
  assert.equal(choices.owner, "device");
  assert.deepEqual(plain(choices.targets[0].target), target);
});

function dom() {
  class Element {
    constructor(tag) {
      this.tagName = tag;
      this.children = [];
      this.attributes = {};
      this.textContent = "";
      this.value = "0";
    }
    append(...children) {
      this.children.push(...children);
    }
    replaceChildren(...children) {
      this.children = children;
    }
    setAttribute(key, value) {
      this.attributes[key] = value;
    }
    focus() {
      this.focused = true;
    }
  }
  const root = new Element("div");
  const document = { createElement: (tag) => new Element(tag), getElementById: () => root };
  const all = (node = root) => [node, ...node.children.flatMap((child) => all(child))];
  const find = (text) => all().find((node) => node.textContent === text);
  let reloads = 0;
  const location = {
    href: "https://example.test/?recoverChartView=1&keep=yes",
    reload() {
      reloads++;
    }
  };
  return { root, document, location, all, find, reloads: () => reloads };
}

test("early recovery DOM supports target selection, save error/retry/success, and reopen without App", async () => {
  const ui = dom(),
    saved = [];
  let fail = true;
  const { load, loaded } = sources(
    {
      "services/chart-camera-recovery-targets.ts": {
        readCameraRecoveryChoices: async () => ({
          owner: "device",
          targets: [
            { target, label: "Основной график" },
            { target: { ...target, slot: 2 }, label: "Окно 2" }
          ]
        })
      },
      "services/chart-camera-recovery.ts": {
        recoverChartCamera: async (target) => {
          if (fail) {
            fail = false;
            throw new Error("private failure detail must stay hidden");
          }
          saved.push(target);
        }
      }
    },
    ui
  );
  load("browser/chart-camera-recovery-entry.ts").mountCameraRecovery(ui.root);
  await tick();
  const select = ui.all().find((node) => node.tagName === "select");
  select.value = "1";
  const restore = ui.find("Восстановить вид");
  await restore.onclick();
  assert.ok(ui.all().some((node) => node.attributes.role === "alert"));
  assert.equal(restore.disabled, false);
  assert.ok(!ui.all().some((node) => node.textContent.includes("private failure")));
  await restore.onclick();
  assert.equal(saved[0].slot, 2);
  assert.ok(ui.find("Вид восстановлен. Откройте приложение. Остальные данные сохранены."));
  const reopen = ui.find("Открыть приложение");
  assert.equal(reopen.href, "https://example.test/?keep=yes");
  assert.equal(reopen.focused, true);
  assert.ok(loaded.every((name) => !/App|market-|charts\//.test(name)));
  assert.ok(!ui.all().some((node) => node.tagName === "canvas"));
});

test("recovery read error remains in safe UI and retry can read again", async () => {
  const ui = dom();
  let attempts = 0;
  const { load } = sources(
    {
      "services/chart-camera-recovery-targets.ts": {
        readCameraRecoveryChoices: async () => {
          if (++attempts === 1) throw new Error("unavailable");
          return { owner: "device", targets: [{ target, label: "Основной график" }] };
        }
      }
    },
    ui
  );
  load("browser/chart-camera-recovery-entry.ts").mountCameraRecovery(ui.root);
  await tick();
  assert.equal(ui.find("Повторить чтение").hidden, false);
  assert.equal(ui.find("Восстановить вид").disabled, true);
  ui.find("Повторить чтение").onclick();
  await tick();
  assert.equal(attempts, 2);
  assert.equal(ui.find("Восстановить вид").disabled, false);
});

test("blocked storage read times out, offers reload, and ignores a late successful read", async () => {
  const ui = dom();
  let expire, release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  const { load } = sources(
    {
      "services/chart-camera-recovery-targets.ts": { readCameraRecoveryChoices: () => pending }
    },
    {
      ...ui,
      setTimeout: (callback) => {
        expire = callback;
        return 1;
      },
      clearTimeout: () => {}
    }
  );
  load("browser/chart-camera-recovery-entry.ts").mountCameraRecovery(ui.root);
  await tick();
  expire();
  await tick();
  assert.equal(ui.find("Повторить чтение").hidden, false);
  assert.equal(ui.find("Восстановить вид").disabled, true);
  release({ owner: "device", targets: [{ target, label: "Основной график" }] });
  await tick();
  assert.equal(ui.find("Восстановить вид").disabled, true);
  assert.ok(ui.all().some((node) => node.attributes.role === "alert"));
  ui.find("Повторить чтение").onclick();
  assert.equal(ui.reloads(), 1);
});

test("main selects early recovery before importing React/App; normal bootstrap and startup failure remain usable", async () => {
  for (const mode of ["recovery", "normal", "failure"]) {
    const ui = dom();
    if (mode !== "recovery") ui.location.href = "https://example.test/?keep=yes";
    let recoveries = 0,
      starts = 0,
      failures = 0,
      viewports = 0;
    const { load } = sources(
      {
        "browser/terminal-viewport.ts": {
          installTerminalViewport: () => {
            viewports++;
          }
        },
        "browser/chart-camera-recovery-entry.ts": {
          mountCameraRecovery: () => {
            recoveries++;
          },
          showStartupFailure: () => {
            failures++;
          }
        },
        "start-app.ts": {
          startApp: () => {
            starts++;
            if (mode === "failure") throw new Error("storage unavailable");
          }
        }
      },
      ui
    );
    load("main.tsx");
    await tick();
    assert.equal(viewports, 1);
    assert.equal(recoveries, Number(mode === "recovery"));
    assert.equal(starts, Number(mode !== "recovery"));
    assert.equal(failures, Number(mode === "failure"));
  }
});

test("dedicated recovery bypasses old 0.3.59 cache-first root without activating or clearing its worker", async () => {
  const origin = "https://example.test/";
  const oldHtml = '<!doctype html><script type="module" src="./app-entry.js"></script>';
  const cacheRecords = new Map([
    [`${origin}index.html`, oldHtml],
    [`${origin}app-entry.js`, "old 0.3.59 app without recovery"]
  ]);
  const cacheBefore = JSON.stringify([...cacheRecords]);
  const handlers = {},
    network = [];
  const html = readFileSync(new URL("../public/recover-chart-view.html", import.meta.url), "utf8");
  const entry = readFileSync(new URL("../src/recover-chart-view.ts", import.meta.url), "utf8");
  const response = (text) => ({ ok: true, text: async () => text });
  const context = vm.createContext({
    URL,
    __BUILD__: "0.3.59",
    __ASSETS__: ["index.html", "app-entry.js"],
    self: {
      registration: { scope: origin },
      addEventListener(name, callback) {
        handlers[name] = callback;
      },
      skipWaiting() {
        assert.fail("Recovery must not activate or unregister the old worker");
      }
    },
    caches: {
      open: async () => ({
        match: async (request, options) => {
          const url = new URL(typeof request === "string" ? request : request.url);
          if (options?.ignoreSearch) url.search = "";
          const cached = cacheRecords.get(url.href);
          return cached === undefined ? undefined : response(cached);
        }
      }),
      delete() {
        assert.fail("Recovery must preserve old caches");
      }
    },
    fetch: async (request) => {
      network.push(request.url);
      if (request.url === `${origin}recover-chart-view.html`) return response(html);
      if (request.url === `${origin}recover-chart-view.js`) return response(entry);
      assert.fail(`Unexpected recovery network request: ${request.url}`);
    }
  });
  new vm.Script(
    readFileSync(new URL("./fixtures/service-worker-v0359.js", import.meta.url), "utf8")
  ).runInContext(context);
  const request = async (path, mode) => {
    let result;
    handlers.fetch({
      request: { url: new URL(path, origin).href, mode, method: "GET" },
      respondWith(promise) {
        result = promise;
      }
    });
    return (await result).text();
  };
  assert.equal(await request("/?recoverChartView=1", "navigate"), oldHtml);
  assert.equal(network.length, 0);
  const newHtml = await request("/recover-chart-view.html", "navigate");
  assert.match(newHtml, /src="\.\/recover-chart-view\.js"/);
  assert.doesNotMatch(newHtml, /app-entry\.js|pwa-install-entry|stylesheet/);
  assert.equal(await request("/recover-chart-view.js", "cors"), entry);
  assert.equal(browserEntryPoints["recover-chart-view"], "src/recover-chart-view.ts");
  const neighbor = { id: "some-neighbor", value: { keep: "untouched" } };
  const store = storage([
    ...primaryRecords(),
    neighbor,
    {
      id: "layout:profile-v2:device",
      value: { symbol: "VTBR", timeframe: "4h", engine: "tradingview", rangeDays: 365 }
    }
  ]);
  const ui = dom();
  ui.location.href = `${origin}recover-chart-view.html`;
  const { load, loaded } = sources(
    {
      ...store.overrides,
      "browser/terminal-viewport.ts": { installTerminalViewport() {} }
    },
    { ...ui, localStorage: { getItem: () => null } }
  );
  load("recover-chart-view.ts");
  await tick();
  assert.equal(ui.find("Восстановить вид").disabled, false);
  await ui.find("Восстановить вид").onclick();
  assert.deepEqual(
    plain(store.records.get(`view:profile-v2:device:${target.key}`).value),
    standard
  );
  assert.deepEqual(store.records.get(neighbor.id), neighbor);
  assert.equal(ui.find("Открыть приложение").href, origin);
  assert.ok(!ui.all().some((node) => node.tagName === "canvas"));
  assert.ok(
    loaded.every(
      (name) => !/(^App|start-app|services\/market-|charts\/(lightweight|kline)\.ts)/.test(name)
    )
  );
  assert.deepEqual(network, [`${origin}recover-chart-view.html`, `${origin}recover-chart-view.js`]);
  assert.equal(JSON.stringify([...cacheRecords]), cacheBefore);
  assert.ok(store.accesses.every(([store]) => store === "preferences"));
});

test("startup fallback links to stable recovery HTML and dedicated recovery reopens the app base path", async () => {
  const ui = dom();
  ui.location.href =
    "https://example.test/terminal/recover-chart-view.html?recoverChartView=1&keep=yes";
  const { load } = sources(
    {
      "services/chart-camera-recovery-targets.ts": {
        readCameraRecoveryChoices: async () => ({ owner: "device", targets: [] })
      }
    },
    ui
  );
  const entry = load("browser/chart-camera-recovery-entry.ts");
  entry.mountCameraRecovery(ui.root);
  await tick();
  assert.equal(ui.find("Открыть приложение").href, "https://example.test/terminal/?keep=yes");
  ui.location.href = "https://example.test/terminal/?keep=yes";
  entry.showStartupFailure(ui.root);
  assert.equal(
    ui.find("Открыть восстановление вида").href,
    "https://example.test/terminal/recover-chart-view.html"
  );
});
