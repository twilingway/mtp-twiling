import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, statSync } from "node:fs";
import { sourceLoader } from "./helpers/market-source-loader.mjs";

const data = JSON.parse(
  readFileSync(new URL("../src/model/emoji-catalog-data.json", import.meta.url), "utf8")
);
const load = sourceLoader({ "model/emoji-catalog-data.json": { default: data, __esModule: true } });
const catalog = load("model/emoji-catalog.ts");
const { annotationLayout, annotationFontCss } = load("model/drawing-annotation-layout.ts");
const { paintAnnotation } = load("model/drawing-annotation-paint.ts");
const { annotationDefaults, isAnnotationTool } = load("model/drawing-annotation.ts");
const { drawingPointCount } = load("model/drawing-tool-policy.ts");
const { annotationNeedsCreationEditor } = load(
  "screens/terminal/drawings/annotation-edit-policy.ts"
);
const { createDrawingInput } = load("screens/terminal/chart-drawing-touch.ts");
const { chooseDrawingEmoji } = load("screens/terminal/emoji-drawing-actions.ts");
const { validateBackup } = load("model/backup-format.ts");
const { encodeDrawingClipboard, parseObjectClipboard, DrawingUndoHistory } = load(
  "model/drawing-editing.ts"
);
const plain = (value) => JSON.parse(JSON.stringify(value));
const emoji = () => ({
  id: "flag-emoji",
  name: "emoji",
  points: [{ timestamp: 1000, value: 100 }],
  settings: { ...annotationDefaults("emoji"), text: "🇷🇺" }
});

test("full Unicode17 catalog supplies all eight categories and flags, with nine tabs", () => {
  assert.equal(catalog.EMOJI_CATEGORIES.length, 9);
  assert.equal(catalog.EMOJI_ENTRIES.length, 3944);
  assert.equal(new Set(catalog.EMOJI_ENTRIES.map((entry) => entry.glyph)).size, 3944);
  for (const category of catalog.EMOJI_CATEGORIES.filter((category) => category.id !== "recent"))
    assert.ok(
      catalog.EMOJI_ENTRIES.some((entry) => entry.category === category.id),
      category.id
    );
  assert.equal(catalog.emojiEntry("🇷🇺").category, "flags");
  assert.equal(catalog.emojiEntry("🍕").category, "food");
  assert.match(catalog.emojiEntry("😀").name, /улыб|лицо/);
});

test("recent choices are bounded, deduplicated and partitioned by owner", () => {
  const first = catalog.EMOJI_ENTRIES.slice(0, 60).map((entry) => entry.glyph);
  assert.equal(
    catalog.parseRecentEmoji(JSON.stringify([...first, first[0], "not-a-glyph"])).length,
    40
  );
  const selected = catalog.addRecentEmoji(first.slice(0, 40), first[5]);
  assert.equal(selected[0], first[5]);
  assert.equal(selected.length, 40);
  assert.equal(new Set(selected).size, 40);
  assert.notEqual(catalog.emojiRecentKey("alice"), catalog.emojiRecentKey("bob"));
  for (const invalid of [null, "broken", "{}", '["private-secret"]'])
    assert.deepEqual(catalog.parseRecentEmoji(invalid), []);
});

test("emoji annotations have one anchor and follow chart projection without an inline editor", () => {
  assert.equal(drawingPointCount("emoji"), 1);
  assert.equal(isAnnotationTool("emoji"), true);
  assert.equal(annotationNeedsCreationEditor("emoji"), false);
  const item = emoji();
  const first = annotationLayout(item, [{ x: 120, y: 80 }], 500, 300);
  const moved = annotationLayout(item, [{ x: 190, y: 110 }], 500, 300);
  assert.equal(first.kind, "emoji");
  assert.equal(first.background, false);
  assert.equal(first.text[0].text, "🇷🇺");
  assert.equal(moved.body.left - first.body.left, 70);
  assert.equal(moved.body.top - first.body.top, 30);
  assert.equal(first.body.right - first.body.left, 38);
  assert.match(annotationFontCss(first.font), /Terminal Emoji/);
  assert.doesNotMatch(
    annotationFontCss({ size: 14, bold: false, italic: false }),
    /Terminal Emoji/
  );
});

test("canvas paint uses the local color font and complete regional-flag sequence", () => {
  const item = emoji(),
    layout = annotationLayout(item, [{ x: 120, y: 80 }], 500, 300);
  const drawn = [];
  const ctx = new Proxy(
    {
      fillText(text) {
        drawn.push([text, this.font]);
      }
    },
    { get: (target, key) => target[key] ?? (() => {}) }
  );
  paintAnnotation(ctx, layout, item);
  assert.equal(drawn[0][0], "🇷🇺");
  assert.match(drawn[0][1], /^32px "Terminal Emoji"/);
});

test("a selected emoji commits on its first chart click without opening an editor", () => {
  let state = {
    owner: "alice",
    preferences: {
      symbol: "GAZP",
      timeframe: "1h",
      chartSettings: {
        drawingTemplates: { "default:emoji": { settings: { text: "🚀", fontSize: 44 } } }
      }
    },
    activeTool: "emoji"
  };
  const added = [];
  const controller = {
    getSnapshot: () => state,
    chart: { plotSize: () => ({ width: 500, height: 300 }) },
    setPreview: (preview) => {
      state = { ...state, preview };
    },
    addDrawing: async (drawing) => {
      added.push(drawing);
    },
    drawingCreation: {
      begin() {
        assert.fail("Emoji must not open the text editor");
      }
    },
    notify(message) {
      assert.fail(message);
    }
  };
  const input = createDrawingInput(controller, () => ({ timestamp: 1000, value: 100 }));
  input.down(
    {
      preventDefault() {},
      stopPropagation() {},
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      ctrlKey: false,
      metaKey: false
    },
    { x: 120, y: 80 }
  );
  assert.equal(added.length, 1);
  assert.equal(added[0].name, "emoji");
  assert.equal(added[0].settings.text, "🚀");
  assert.equal(added[0].settings.fontSize, 44);
  assert.deepEqual(plain(added[0].points), [{ timestamp: 1000, value: 100 }]);
});

test("arming emoji saves only its own template and respects a changed owner", async () => {
  let state = {
    owner: "alice",
    preferences: {
      chartSettings: { drawingTemplates: { "default:text": { settings: { text: "Keep me" } } } }
    }
  };
  const chosen = [],
    session = {};
  const controller = {
    getSnapshot: () => state,
    sessionKey: () => session,
    tools: { scopeKey: () => state.owner, choose: async (tool) => chosen.push(tool) },
    setChartSettings: async (patch, current) => {
      assert.equal(current(), true);
      state = {
        ...state,
        preferences: { chartSettings: { ...state.preferences.chartSettings, ...patch } }
      };
    }
  };
  await chooseDrawingEmoji(controller, "🇷🇺");
  assert.deepEqual(chosen, ["emoji"]);
  assert.equal(
    state.preferences.chartSettings.drawingTemplates["default:emoji"].settings.text,
    "🇷🇺"
  );
  assert.equal(
    state.preferences.chartSettings.drawingTemplates["default:text"].settings.text,
    "Keep me"
  );
  controller.setChartSettings = async () => {
    state = { ...state, owner: "bob" };
  };
  await chooseDrawingEmoji(controller, "😀");
  assert.deepEqual(chosen, ["emoji"]);
});

test("emoji survives backup, clipboard and undo with its full Unicode sequence", () => {
  const item = emoji();
  const backup = {
    application: "personal-terminal",
    schemaVersion: 1,
    layout: {},
    drawings: [{ symbol: "GAZP", items: [item] }],
    images: [],
    history: []
  };
  assert.deepEqual(plain(validateBackup(backup)).drawings[0].items, [item]);
  assert.deepEqual(
    plain(parseObjectClipboard(encodeDrawingClipboard(item, "local")).drawing),
    item
  );
  const before = {
    owner: "alice",
    symbol: "GAZP",
    drawings: [item],
    images: [],
    selectedObject: item.id
  };
  const after = { ...before, drawings: [] },
    history = new DrawingUndoHistory();
  assert.equal(history.record(before, after), true);
  assert.equal(history.undo(before).drawings[0].settings.text, "🇷🇺");
  assert.deepEqual(history.redo(before).drawings, []);
});

test("late font completion cannot arm a closed palette or a different chart context", async () => {
  const previous = globalThis.document;
  try {
    for (const change of ["owner", "timeframe", "session", "closed", "activeTool"]) {
      let finishFont;
      globalThis.document = {
        fonts: {
          load: () =>
            new Promise((resolve) => {
              finishFont = resolve;
            })
        }
      };
      let state = { owner: "alice", preferences: { timeframe: "1h", chartSettings: {} } };
      let session = {};
      const writes = [],
        chosen = [],
        abort = new AbortController();
      const controller = {
        getSnapshot: () => state,
        sessionKey: () => session,
        tools: { scopeKey: () => state.owner, choose: async (tool) => chosen.push(tool) },
        setChartSettings: async (patch) => writes.push(patch)
      };
      const selecting = chooseDrawingEmoji(controller, "🇷🇺", abort.signal);
      if (change === "owner") state = { ...state, owner: "bob" };
      if (change === "timeframe")
        state = { ...state, preferences: { ...state.preferences, timeframe: "1d" } };
      if (change === "session") session = {};
      if (change === "closed") abort.abort();
      if (change === "activeTool") state = { ...state, activeTool: "segment" };
      finishFont([]);
      await selecting;
      assert.deepEqual(writes, [], change);
      assert.deepEqual(chosen, [], change);
    }
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

test("font faces use local WOFF2 assets and preserve upstream licenses", () => {
  const css = readFileSync(new URL("../public/emoji-font.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /https?:\/\//);
  const paths = [...css.matchAll(/url\(([^)]+)\)/g)].map((match) => match[1]);
  assert.equal(paths.length, 11);
  let bytes = 0;
  for (const path of paths) {
    const url = new URL(`../public/${path}`, import.meta.url);
    assert.equal(readFileSync(url).subarray(0, 4).toString(), "wOF2");
    bytes += statSync(url).size;
  }
  assert.ok(bytes < 3_000_000);
  assert.match(
    readFileSync(new URL("../public/fonts/emoji/OFL.txt", import.meta.url), "utf8"),
    /SIL OPEN FONT LICENSE/
  );
});
