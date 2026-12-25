// Persistent chat drafts stored in localStorage with size caps and safe fallbacks.
// Pure TypeScript, no DOM globals: callers pass a Storage-like object.

export interface DraftStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface DraftStoreOptions {
  storage?: DraftStorageLike | null;
  storageKey: string;
  debounceMs?: number;
}

export interface DraftStore {
  load(): Record<string, string>;
  get(key: string): string;
  set(key: string, text: string): void;
  remove(key: string): void;
  clear(): void;
  flush(): void;
}

// Call only after deletion succeeds. A pending send may already have removed
// the in-memory entry while its debounced storage update is still outstanding.
export function discardChatDrafts(
  store: DraftStore,
  drafts: Record<string, string>,
  attachments: Record<string, unknown>,
  keys: readonly string[]
): void {
  for (const key of keys) {
    delete drafts[key];
    delete attachments[key];
    store.remove(key);
  }
  store.flush();
}

export const DRAFT_PAYLOAD_VERSION = 1;
export const DRAFT_MAX_TEXT_LENGTH = 20_000;
export const DRAFT_MAX_ENTRIES = 300;
export const DRAFT_MAX_TOTAL_CHARS = 200_000;
const DEFAULT_DEBOUNCE_MS = 300;

interface DraftEntry {
  text: string;
  updatedAt: number;
}

interface DraftPayload {
  version: number;
  entries: Record<string, DraftEntry>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function warn(message: string, error?: unknown): void {
  if (error === undefined) console.warn(`[chatDrafts] ${message}`);
  else console.warn(`[chatDrafts] ${message}`, error);
}

export function createDraftStore(options: DraftStoreOptions): DraftStore {
  const { storage = null, storageKey } = options;
  const debounceMs =
    typeof options.debounceMs === "number" && Number.isFinite(options.debounceMs)
      ? Math.max(0, options.debounceMs)
      : DEFAULT_DEBOUNCE_MS;
  let entries: Record<string, DraftEntry> = {};
  let persistTimer: ReturnType<typeof setTimeout> | null = null;
  let lastUpdatedAt = 0;

  const nextUpdatedAt = (): number => {
    const now = Date.now();
    lastUpdatedAt = now > lastUpdatedAt ? now : lastUpdatedAt + 1;
    return lastUpdatedAt;
  };

  const snapshotText = (): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const [key, entry] of Object.entries(entries)) out[key] = entry.text;
    return out;
  };

  const enforceLimits = (): void => {
    const countExceeded = () => Object.keys(entries).length > DRAFT_MAX_ENTRIES;
    const totalExceeded = () => {
      let total = 0;
      for (const entry of Object.values(entries)) total += entry.text.length;
      return total > DRAFT_MAX_TOTAL_CHARS;
    };
    while (countExceeded() || totalExceeded()) {
      let oldestKey: string | null = null;
      let oldestAt = Number.POSITIVE_INFINITY;
      for (const [key, entry] of Object.entries(entries)) {
        if (entry.updatedAt < oldestAt) {
          oldestAt = entry.updatedAt;
          oldestKey = key;
        }
      }
      if (oldestKey === null) break;
      delete entries[oldestKey];
    }
  };

  const flush = (): void => {
    if (persistTimer !== null) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    if (!storage) return;
    try {
      if (Object.keys(entries).length === 0) {
        storage.removeItem(storageKey);
      } else {
        const payload: DraftPayload = { version: DRAFT_PAYLOAD_VERSION, entries };
        storage.setItem(storageKey, JSON.stringify(payload));
      }
    } catch (error) {
      warn(`failed to persist ${storageKey}`, error);
    }
  };

  const schedulePersist = (): void => {
    if (persistTimer !== null) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      persistTimer = null;
      flush();
    }, debounceMs);
  };

  const load = (): Record<string, string> => {
    entries = {};
    if (!storage) return {};
    let raw: string | null;
    try {
      raw = storage.getItem(storageKey);
    } catch (error) {
      warn(`failed to read ${storageKey}`, error);
      return {};
    }
    if (!raw) return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      warn(`invalid JSON in ${storageKey}`, error);
      return {};
    }
    if (
      !isPlainObject(parsed) ||
      parsed.version !== DRAFT_PAYLOAD_VERSION ||
      !isPlainObject(parsed.entries)
    ) {
      warn(`invalid payload in ${storageKey}; falling back to empty drafts`);
      return {};
    }
    for (const [key, value] of Object.entries(parsed.entries)) {
      if (!key || !isPlainObject(value)) continue;
      const text = value.text;
      if (typeof text !== "string" || !text.trim()) continue;
      const updatedAt =
        typeof value.updatedAt === "number" && Number.isFinite(value.updatedAt)
          ? value.updatedAt
          : 0;
      const clipped =
        text.length > DRAFT_MAX_TEXT_LENGTH ? text.slice(0, DRAFT_MAX_TEXT_LENGTH) : text;
      entries[key] = { text: clipped, updatedAt };
      if (updatedAt > lastUpdatedAt) lastUpdatedAt = updatedAt;
    }
    enforceLimits();
    return snapshotText();
  };

  const get = (key: string): string => entries[key]?.text ?? "";

  const remove = (key: string): void => {
    if (!Object.prototype.hasOwnProperty.call(entries, key)) return;
    delete entries[key];
    schedulePersist();
  };

  const set = (key: string, text: string): void => {
    if (!key) return;
    if (typeof text !== "string" || !text.trim()) {
      remove(key);
      return;
    }
    const clipped =
      text.length > DRAFT_MAX_TEXT_LENGTH ? text.slice(0, DRAFT_MAX_TEXT_LENGTH) : text;
    entries[key] = { text: clipped, updatedAt: nextUpdatedAt() };
    enforceLimits();
    schedulePersist();
  };

  const clear = (): void => {
    entries = {};
    schedulePersist();
  };

  return { load, get, set, remove, clear, flush };
}
