// Run with: node scripts/test-chat-drafts.mjs. Synthetic in-memory fixtures only.
import assert from "node:assert/strict";
import test from "node:test";
import { build } from "vite";

async function loadModule(entry) {
  const [bundle] = await build({
    configFile: false,
    logLevel: "error",
    build: {
      write: false,
      lib: { entry, formats: ["es"] },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  });
  const source = Buffer.from(bundle.output[0].code).toString("base64");
  return import(`data:text/javascript;base64,${source}`);
}

const {
  createDraftStore,
  discardChatDrafts,
  DRAFT_MAX_TEXT_LENGTH,
  DRAFT_MAX_ENTRIES,
  DRAFT_MAX_TOTAL_CHARS,
} = await loadModule("src/utils/chatDrafts.ts");

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

function makeStore(storage, extra = {}) {
  const store = createDraftStore({
    storage,
    storageKey: "maam.drafts.test.v1",
    debounceMs: 100000,
    ...extra,
  });
  return store;
}

test("round trip persists versioned payload and restores text", () => {
  const storage = memoryStorage();
  const store = makeStore(storage);
  store.set("muse:one", "line 1\nline 2");
  store.set("group:team", "hello");
  assert.equal(storage.getItem("maam.drafts.test.v1"), null, "writes are debounced");
  store.flush();
  const raw = storage.getItem("maam.drafts.test.v1");
  assert.ok(raw);
  const payload = JSON.parse(raw);
  assert.equal(payload.version, 1);
  assert.equal(payload.entries["muse:one"].text, "line 1\nline 2");
  assert.equal(typeof payload.entries["muse:one"].updatedAt, "number");

  const restored = makeStore(storage);
  const loaded = restored.load();
  assert.deepEqual(loaded, { "muse:one": "line 1\nline 2", "group:team": "hello" });
  assert.equal(restored.get("muse:one"), "line 1\nline 2");
  assert.equal(restored.get("missing"), "");
});

test("blank text removes the entry and clears storage when empty", () => {
  const storage = memoryStorage();
  const store = makeStore(storage);
  store.set("a", "hello");
  store.flush();
  assert.ok(storage.getItem("maam.drafts.test.v1"));
  store.set("a", "   \n\t ");
  assert.equal(store.get("a"), "");
  store.flush();
  assert.equal(storage.getItem("maam.drafts.test.v1"), null);
  store.set("", "ignored");
  assert.equal(store.get(""), "");
});

test("account deletion flushes only the removed provider's drafts and attachments", () => {
  const storage = memoryStorage();
  const direct = makeStore(storage);
  direct.set("muse:one", "old");
  direct.set("muse:two", "old two");
  direct.set("cue:one", "keep");
  direct.flush();
  const drafts = direct.load();
  const attachments = { "muse:one": ["private"], "cue:one": ["keep"] };
  direct.set("muse:one", "pending");
  direct.set("cue:one", "newer");
  drafts["cue:one"] = "newer";
  discardChatDrafts(direct, drafts, attachments, ["muse:one", "muse:two"]);
  assert.deepEqual(drafts, { "cue:one": "newer" });
  assert.deepEqual(attachments, { "cue:one": ["keep"] });
  assert.deepEqual(makeStore(storage).load(), drafts);
});

test("group deletion persists even during a debounced send and leaves direct drafts alone", () => {
  const storage = memoryStorage();
  const direct = makeStore(storage);
  const group = makeStore(storage, { storageKey: "groups" });
  direct.set("cue:team", "keep");
  direct.flush();
  group.set("team", "pending send");
  group.flush();
  const drafts = group.load();
  const attachments = { team: ["private"] };
  group.remove("team");
  discardChatDrafts(group, drafts, attachments, ["team"]);
  assert.deepEqual(drafts, {});
  assert.deepEqual(attachments, {});
  assert.equal(storage.getItem("groups"), null);
  assert.deepEqual(makeStore(storage).load(), { "cue:team": "keep" });
});

test("debounce persists automatically after the configured delay", async () => {
  const storage = memoryStorage();
  const store = makeStore(storage, { debounceMs: 25 });
  store.set("a", "delayed");
  assert.equal(storage.getItem("maam.drafts.test.v1"), null);
  await new Promise((resolve) => setTimeout(resolve, 80));
  const payload = JSON.parse(storage.getItem("maam.drafts.test.v1"));
  assert.equal(payload.entries.a.text, "delayed");
});

test("invalid JSON, wrong version and malformed entries are filtered safely", () => {
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    const storage = memoryStorage({ "maam.drafts.test.v1": "{not json" });
    const store = makeStore(storage);
    assert.deepEqual(store.load(), {});
    assert.ok(warnings.some((line) => line.includes("invalid JSON")));

    const badVersion = makeStore(memoryStorage({
      "maam.drafts.test.v1": JSON.stringify({ version: 2, entries: { a: { text: "x", updatedAt: 1 } } }),
    }));
    assert.deepEqual(badVersion.load(), {});

    const nonObjectEntries = makeStore(memoryStorage({
      "maam.drafts.test.v1": JSON.stringify({ version: 1, entries: ["not", "object"] }),
    }));
    assert.deepEqual(nonObjectEntries.load(), {});

    const mixed = makeStore(memoryStorage({
      "maam.drafts.test.v1": JSON.stringify({
        version: 1,
        entries: {
          good: { text: "ok", updatedAt: 10 },
          noText: { updatedAt: 10 },
          numberText: { text: 5, updatedAt: 10 },
          blank: { text: "   ", updatedAt: 10 },
          nullEntry: null,
          long: { text: "x".repeat(DRAFT_MAX_TEXT_LENGTH + 50), updatedAt: 11 },
        },
      }),
    }));
    const loaded = mixed.load();
    assert.deepEqual(Object.keys(loaded).sort(), ["good", "long"]);
    assert.equal(loaded.good, "ok");
    assert.equal(loaded.long.length, DRAFT_MAX_TEXT_LENGTH);
  } finally {
    console.warn = originalWarn;
  }
});

test("single draft is truncated to the max length", () => {
  const storage = memoryStorage();
  const store = makeStore(storage);
  store.set("long", "a".repeat(DRAFT_MAX_TEXT_LENGTH + 123));
  assert.equal(store.get("long").length, DRAFT_MAX_TEXT_LENGTH);
  store.flush();
  const payload = JSON.parse(storage.getItem("maam.drafts.test.v1"));
  assert.equal(payload.entries.long.text.length, DRAFT_MAX_TEXT_LENGTH);
});

test("entry count limit evicts the oldest drafts", () => {
  const storage = memoryStorage();
  const store = makeStore(storage);
  for (let i = 0; i <= DRAFT_MAX_ENTRIES; i += 1) {
    store.set(`k${i}`, `v${i}`);
  }
  assert.equal(store.get("k0"), "", "oldest entry is evicted");
  assert.equal(store.get("k1"), "v1");
  assert.equal(store.get(`k${DRAFT_MAX_ENTRIES}`), `v${DRAFT_MAX_ENTRIES}`);
  store.flush();
  const payload = JSON.parse(storage.getItem("maam.drafts.test.v1"));
  assert.equal(Object.keys(payload.entries).length, DRAFT_MAX_ENTRIES);
});

test("total character limit evicts the oldest drafts", () => {
  const storage = memoryStorage();
  const store = makeStore(storage);
  const big = "b".repeat(DRAFT_MAX_TEXT_LENGTH);
  const count = Math.floor(DRAFT_MAX_TOTAL_CHARS / DRAFT_MAX_TEXT_LENGTH) + 1;
  for (let i = 0; i < count; i += 1) store.set(`big${i}`, big);
  assert.equal(store.get("big0"), "", "oldest big draft is evicted");
  assert.equal(store.get("big1"), big);
  assert.equal(store.get(`big${count - 1}`), big);
  store.flush();
  const payload = JSON.parse(storage.getItem("maam.drafts.test.v1"));
  const total = Object.values(payload.entries).reduce((sum, entry) => sum + entry.text.length, 0);
  assert.ok(total <= DRAFT_MAX_TOTAL_CHARS);
});

test("clear removes all drafts and storage", () => {
  const storage = memoryStorage();
  const store = makeStore(storage);
  store.set("a", "one");
  store.set("b", "two");
  store.flush();
  store.clear();
  assert.equal(store.get("a"), "");
  store.flush();
  assert.equal(storage.getItem("maam.drafts.test.v1"), null);
});

test("storage quota errors fall back to memory with a warning", () => {
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    const brokenSet = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {},
    };
    const store = makeStore(brokenSet);
    assert.doesNotThrow(() => store.set("a", "still here"));
    assert.doesNotThrow(() => store.flush());
    assert.equal(store.get("a"), "still here");
    assert.ok(warnings.some((line) => line.includes("failed to persist")));

    const brokenGet = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {},
      removeItem: () => {},
    };
    const store2 = makeStore(brokenGet);
    assert.deepEqual(store2.load(), {});
    assert.ok(warnings.some((line) => line.includes("failed to read")));

    const nullStorage = makeStore(null);
    assert.doesNotThrow(() => nullStorage.set("x", "y"));
    assert.equal(nullStorage.get("x"), "y");
    assert.doesNotThrow(() => nullStorage.flush());
  } finally {
    console.warn = originalWarn;
  }
});

test("stores with different storage keys do not interfere", () => {
  const storage = memoryStorage();
  const direct = makeStore(storage, { storageKey: "maam.drafts.direct.v1" });
  const group = makeStore(storage, { storageKey: "maam.drafts.group.v1" });
  direct.set("a", "direct text");
  group.set("a", "group text");
  direct.flush();
  group.flush();
  assert.equal(direct.load().a, "direct text");
  assert.equal(group.load().a, "group text");
  direct.clear();
  direct.flush();
  assert.equal(storage.getItem("maam.drafts.direct.v1"), null);
  assert.ok(storage.getItem("maam.drafts.group.v1"));
  assert.equal(makeStore(storage, { storageKey: "maam.drafts.group.v1" }).load().a, "group text");
});
