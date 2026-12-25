import test from "node:test";
import assert from "node:assert/strict";
import worker, { RelayDropDO, RelayRateLimitDO } from "../src/index.js";

function createStorage() {
  const values = new Map();
  return {
    async get(key) {
      if (Array.isArray(key)) return new Map(key.map((k) => [k, values.get(k)]));
      return values.get(key);
    },
    async put(key, value) {
      if (typeof key === "object" && key !== null) {
        for (const [entryKey, entryValue] of Object.entries(key)) values.set(entryKey, entryValue);
      } else {
        values.set(key, value);
      }
    },
    async delete(key) {
      values.delete(key);
    },
    async deleteAll() {
      values.clear();
    },
    async setAlarm() {},
    async deleteAlarm() {},
    values,
  };
}

function createState() {
  return { storage: createStorage() };
}

function validDrop(id = "a".repeat(24)) {
  return {
    id,
    nonce: "nonce",
    ciphertext: "encrypted-payload",
    tokenHash: "b".repeat(64),
    deleteTokenHash: "c".repeat(64),
    ttlSecs: 60,
    maxDownloads: 1,
  };
}

test("RelayRateLimitDO returns 429 after the configured bucket is full", async () => {
  const state = createState();
  const limiter = new RelayRateLimitDO(state);
  const headers = {
    "x-rate-limit-max": "2",
    "x-rate-limit-window-ms": "60000",
  };
  assert.equal((await limiter.fetch(new Request("https://relay.internal/rate", { method: "POST", headers }))).status, 204);
  assert.equal((await limiter.fetch(new Request("https://relay.internal/rate", { method: "POST", headers }))).status, 204);
  const limited = await limiter.fetch(new Request("https://relay.internal/rate", { method: "POST", headers }));
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "60");
  assert.equal(limited.headers.get("X-RateLimit-Remaining"), "0");
});

test("/v1/drop fails closed when the rate limiter binding is missing", async () => {
  const response = await worker.fetch(
    new Request("https://relay.example/v1/drop", {
      method: "POST",
      body: JSON.stringify(validDrop()),
      headers: { "content-type": "application/json" },
    }),
    { RELAY_DROPS: { idFromName() {}, get() {} } }
  );
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "rate_limiter_unavailable");
});

test("/v1/drop checks the per-address limiter before creating a drop", async () => {
  const state = createState();
  const drop = new RelayDropDO(state, {});
  let limiterCalls = 0;
  const env = {
    RELAY_LIMITER: {
      idFromName(name) {
        assert.match(name, /^[a-f0-9]{64}$/);
        return name;
      },
      get() {
        return {
          async fetch() {
            limiterCalls += 1;
            return new Response(null, { status: 204 });
          },
        };
      },
    },
    RELAY_DROPS: {
      idFromName(name) {
        return name;
      },
      get() {
        return {
          fetch(input, init) {
            return drop.fetch(input instanceof Request ? input : new Request(input, init));
          },
        };
      },
    },
  };
  const response = await worker.fetch(
    new Request("https://relay.example/v1/drop", {
      method: "POST",
      body: JSON.stringify(validDrop()),
      headers: {
        "content-type": "application/json",
        "CF-Connecting-IP": "203.0.113.4",
      },
    }),
    env
  );
  assert.equal(response.status, 201);
  assert.equal(limiterCalls, 1);
});

function createRelay(overrides = {}) {
  const limits = new Map();
  const drops = new Map();
  const forwarded = [];
  const env = {
    DROP_RATE_LIMIT: "2",
    DROP_RATE_WINDOW_SECS: "60",
    RELAY_LIMITER: {
      idFromName(key) {
        assert.match(key, /^[a-f0-9]{64}$/);
        return key;
      },
      get(key) {
        if (!limits.has(key)) limits.set(key, createState());
        // Recreate the DO on every call to exercise persisted counters.
        const limiter = new RelayRateLimitDO(limits.get(key));
        return { fetch: (input, init) => limiter.fetch(new Request(input, init)) };
      },
    },
    RELAY_DROPS: {
      idFromName(key) { return key; },
      get(key) {
        if (!drops.has(key)) drops.set(key, new RelayDropDO(createState(), env));
        return {
          fetch(input, init) {
            forwarded.push([key, init.method]);
            return drops.get(key).fetch(new Request(input, init));
          },
        };
      },
    },
    ...overrides,
  };
  const req = (method, path, { ip = "203.0.113.1", body, headers } = {}) => {
    const request = new Request(`https://relay.example${path}`, {
      method,
      headers: { "CF-Connecting-IP": ip, ...headers },
      body,
    });
    return worker.fetch(request, env);
  };
  return { req, forwarded, limits };
}

test("drop downloads share a sliding IP window across IDs and survive limiter restarts", async (t) => {
  let now = 100_000;
  t.mock.method(Date, "now", () => now);
  const { req, forwarded, limits } = createRelay();
  const get = (id, ip) => req("GET", "/v1/drop/" + id.repeat(24), {
    ip, headers: { "x-relay-token": "not-found", "X-Forwarded-For": `192.0.2.${now}` },
  });
  assert.equal((await get("a")).status, 404);
  now += 45_000;
  assert.equal((await get("b")).status, 404);
  const limited = await get("c");
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "15");
  assert.deepEqual(await limited.json(), { error: "rate_limited", retryAfter: 15 });
  assert.equal(forwarded.length, 2);
  assert.equal(limits.size, 1);
  const state = [...limits.values()][0];
  assert.equal((await get("c", "203.0.113.2")).status, 404);
  now += 15_000;
  // A delayed alarm from the first request must not delete newer timestamps.
  const limiter = new RelayRateLimitDO(state);
  await limiter.alarm();
  assert.equal((await get("d")).status, 404);
  const atBoundary = await get("e");
  assert.equal(atBoundary.status, 429);
  assert.equal(atBoundary.headers.get("Retry-After"), "45");
  now += 45_000;
  assert.equal((await get("e")).status, 404);
  now += 60_000;
  await limiter.alarm();
  assert.equal(await state.storage.get("bucket"), undefined);
});

test("cloud methods share one quota per IP across slots, separate from drop creation and downloads", async () => {
  const { req, forwarded } = createRelay({ CLOUD_RATE_LIMIT: "4", DROP_GET_RATE_LIMIT: "1" });
  const headers = { "x-sync-token": crypto.randomUUID() };
  const slot = "/v1/cloud/shared";
  assert.equal((await req("PUT", slot, { headers, body: "encrypted" })).status, 200);
  assert.equal((await req("HEAD", slot, { headers })).status, 200);
  assert.equal(await (await req("GET", slot, { headers })).text(), "encrypted");
  assert.equal((await req("DELETE", slot, { headers })).status, 200);
  for (const method of ["GET", "PUT", "HEAD", "DELETE"]) {
    const limited = await req(method, "/v1/cloud/another", { headers });
    assert.equal(limited.status, 429, method);
    assert.equal(limited.headers.get("X-RateLimit-Limit"), "4");
    assert.equal(limited.headers.get("X-RateLimit-Remaining"), "0");
    if (method === "HEAD") assert.equal(limited.body, null);
    else assert.equal((await limited.json()).error, "rate_limited");
  }
  assert.equal(forwarded.length, 4);
  assert.equal((await req("HEAD", slot, { headers, ip: "203.0.113.2" })).status, 404);

  const drop = validDrop();
  const path = `/v1/drop/${drop.id}`;
  assert.equal((await req("GET", path)).status, 403);
  assert.equal((await req("GET", path, { headers: { "x-relay-token": "anything" } })).status, 429);
  assert.equal((await req("POST", "/v1/drop", { body: JSON.stringify(drop) })).status, 201);
});

test("cloud requests use the sliding window even when credentials are missing", async (t) => {
  let now = 200_000;
  t.mock.method(Date, "now", () => now);
  const { req, forwarded } = createRelay({ CLOUD_RATE_WINDOW_SECS: "10" });
  const path = "/v1/cloud/test";
  assert.equal((await req("HEAD", path)).status, 403);
  now += 7_000;
  assert.equal((await req("PUT", path)).status, 403);
  const blocked = await req("DELETE", path);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get("Retry-After"), "3");
  now += 3_000;
  assert.equal((await req("GET", path)).status, 403);
  const retry = await req("HEAD", path);
  assert.equal(retry.status, 429);
  assert.equal(retry.headers.get("Retry-After"), "7");
  assert.equal(forwarded.length, 0);
});

test("protected routes fail closed when the limiter is missing or unavailable", async () => {
  for (const binding of [undefined, { idFromName() { throw new Error("offline"); } }]) {
    const { req, forwarded } = createRelay({ RELAY_LIMITER: binding });
    const routes = [
      ["GET", "/v1/drop/" + "a".repeat(24)],
      ...["GET", "PUT", "DELETE", "HEAD"].map((method) => [method, "/v1/cloud/slot"]),
    ];
    for (const [method, path] of routes) {
      const res = await req(method, path);
      assert.equal(res.status, 503);
      if (method === "HEAD") assert.equal(res.body, null);
      else assert.equal((await res.json()).error, "rate_limiter_unavailable");
    }
    assert.equal(forwarded.length, 0);
  }
});
