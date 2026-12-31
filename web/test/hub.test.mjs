// Virral hub mode (server/hubAuth.mjs): businesses from the hub, the hub's sign-in and roles.
// A fake hub runs here with its own key pair, so no secret or network is needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { exportJWK, generateKeyPair, jwtVerify, SignJWT } from "jose";
import { createApp } from "../server/app.mjs";
import { memoryAdapter } from "../server/store/memory.mjs";
import { hubConfig } from "../server/config.mjs";

const SECRET = "s".repeat(40);
const ORIGIN = "https://hub.example.com";

const MEMBERS = {
  biz_a: [
    { userId: "usr_owner", name: "Lan", email: "lan@example.com", role: "owner" },
    { userId: "usr_staff", name: "Minh", email: "minh@example.com", role: "staff" },
    { userId: "usr_mgr", name: "Hoa", email: "hoa@example.com", role: "manager" },
  ],
  biz_b: [{ userId: "usr_other", name: "Other", email: "o@example.com", role: "owner" }],
  biz_first: [{ userId: "usr_owner", name: "Lan", email: "lan@example.com", role: "owner" }],
  biz_named: [{ userId: "usr_owner", name: "Lan", email: "lan@example.com", role: "owner" }],
  biz_noname: [{ userId: "usr_owner", name: "Lan", email: "lan@example.com", role: "owner" }],
  biz_ai: [{ userId: "usr_owner", name: "Lan", email: "lan@example.com", role: "owner" }],
  biz_salon: [
    { userId: "usr_owner", name: "Lan", email: "lan@example.com", role: "owner" },
    { userId: "usr_staff", name: "Minh", email: "minh@example.com", role: "staff" },
  ],
  biz_perm: [
    { userId: "usr_owner", name: "Lan", email: "lan@example.com", role: "owner" },
    { userId: "usr_staff", name: "Minh", email: "minh@example.com", role: "staff" },
    { userId: "usr_mgr", name: "Hoa", email: "hoa@example.com", role: "manager" },
  ],
  biz_tools: [
    { userId: "usr_owner", name: "Lan", email: "lan@example.com", role: "owner" },
    { userId: "usr_mgr", name: "Hoa", email: "hoa@example.com", role: "manager" },
    { userId: "usr_staff", name: "Minh", email: "minh@example.com", role: "staff" },
  ],
  biz_down: [{ userId: "usr_owner", name: "Lan", email: "lan@example.com", role: "owner" }],
  // A business the hub knows but hasn't sent yet.
  biz_late: [{ userId: "usr_owner", name: "Lan", email: "lan@example.com", role: "owner" }],
};

/** The owner's per-person permission in the fake hub, by `${businessId}|${userId}` (none: the field is left out). */
const PERMISSIONS = {};

/** Each business's profile in the fake hub (the hub owns name, time zone, phone, website, address). */
const PROFILES = {};
const profileOf = (id) => PROFILES[id] ?? { businessId: id, name: "The Noodle House", type: "restaurant", timezone: "America/Chicago", phone: null, website: null, address: null };

/**
 * The fake hub: its public keys, a members list and profile per business, tokens signed with its key,
 * and /ai/run, which records every call and answers with `hub.ai(body, headers)`.
 */
async function fakeHub() {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "ES256", use: "sig" };
  let memberCalls = 0;
  const aiCalls = [];
  const state = { ai: () => [200, { type: "text", text: "Hello", provider: "deepseek", model: "deepseek-flash", agent: null, creditsCharged: 0 }] };
  const server = createServer(async (req, res) => {
    const send = (status, body, headers = {}) => res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(body));
    if (req.url === "/.well-known/jwks.json") return send(200, { keys: [jwk] });
    if (req.url === "/ai/run" && req.method === "POST") {
      let raw = "";
      for await (const c of req) raw += c;
      const body = JSON.parse(raw);
      aiCalls.push({ body, headers: { ...req.headers } });
      if (req.headers["x-service-secret"] !== SECRET) return send(401, { code: "unauthenticated" });
      const [status, answer, headers] = state.ai(body, req.headers);
      return send(status, answer, headers);
    }
    const m = req.url.match(/^\/businesses\/([\w-]+)(\/members)?$/);
    if (!m) return send(404, { code: "not_found" });
    if (m[2]) memberCalls++;
    let sub;
    try {
      sub = (await jwtVerify(String(req.headers.authorization).replace(/^Bearer /, ""), publicKey, { issuer: "virral-hub", audience: "virral" })).payload.sub;
    } catch {
      return send(401, { code: "unauthenticated" });
    }
    const members = MEMBERS[m[1]];
    if (!members) return send(404, { code: "not_found" });
    const me = members.find((x) => x.userId === sub);
    if (!me) return send(403, { code: "not_member" });
    const permission = PERMISSIONS[`${m[1]}|${sub}`];
    if (!m[2]) return send(200, { business: { ...profileOf(m[1]), role: me.role, ...(permission ? { permission } : {}) } });
    send(200, { members: members.map((x) => ({ ...x, joinedAt: "2026-12-01T00:00:00Z" })) });
  });
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const token = (sub, { key = privateKey, exp = "15m", aud = "virral", iss = "virral-hub" } = {}) =>
    new SignJWT({}).setProtectedHeader({ alg: "ES256", kid: "k1" }).setSubject(sub).setIssuer(iss).setAudience(aud).setIssuedAt().setExpirationTime(exp).sign(key);
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    token,
    memberCalls: () => memberCalls,
    aiCalls,
    set ai(fn) {
      state.ai = fn;
    },
    close: () => server.close(),
  };
}

async function boot(hub) {
  const dataDir = mkdtempSync(path.join(tmpdir(), "skipli-hub-test-"));
  const app = await createApp({
    port: 0, host: "127.0.0.1", store: "memory", appPassword: "", accounts: true, signup: true,
    goclaw: { url: "http://127.0.0.1:1", token: "", userId: "system", mock: true, mockDelayMs: 10 },
    agents: { scout: "content-scout", writer: "content-writer" },
    jobs: { concurrency: 1, timeoutMs: 60_000 },
    video: { dataDir, timeoutMs: 60_000, mock: true },
    hub,
  }, memoryAdapter());
  const server = app.app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const root = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, p, { body, headers = {} } = {}) => {
    const r = await fetch(root + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const type = r.headers.get("content-type") ?? "";
    return { status: r.status, headers: r.headers, body: type.includes("json") ? await r.json() : null, cookie: r.headers.get("set-cookie")?.split(";")[0] };
  };
  return { call, close: () => server.close() };
}

const business = (over = {}) => ({ businessId: "biz_a", name: "The Noodle House", type: "restaurant", timezone: "America/Chicago", ownerUserId: "usr_owner", ...over });
const send = (call, body, secret = SECRET) => call("POST", "/internal/businesses", { body, headers: { "x-service-secret": secret } });
const rpc = (call, token, biz, method, ...args) =>
  call("POST", "/api/social/rpc", { body: { method, args }, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(biz ? { "x-business-id": biz } : {}) } });
const draft = { caption: "Noodle Friday 🍜", media: [], targets: [], options: {}, scheduledAt: null, recurrence: null, campaignId: null };

test("hub config: both or neither", () => {
  assert.equal(hubConfig({}), null, "neither: hub mode off");
  assert.throws(() => hubConfig({ HUB_URL: "https://hub.example.com" }), /both/);
  assert.throws(() => hubConfig({ HUB_SERVICE_SECRET: SECRET }), /both/);
  assert.throws(() => hubConfig({ HUB_URL: "https://hub.example.com", HUB_SERVICE_SECRET: "short" }), /32/);
  // The secret travels to the hub: https, http only on this machine.
  assert.throws(() => hubConfig({ HUB_URL: "http://hub.example.com", HUB_SERVICE_SECRET: SECRET }), /https/);
  assert.throws(() => hubConfig({ HUB_URL: "ftp://localhost", HUB_SERVICE_SECRET: SECRET }), /https/);
  assert.equal(hubConfig({ HUB_URL: "http://localhost:4000", HUB_SERVICE_SECRET: SECRET }).url, "http://localhost:4000");
  assert.equal(hubConfig({ HUB_URL: "http://127.0.0.1:4000", HUB_SERVICE_SECRET: SECRET }).url, "http://127.0.0.1:4000");
  assert.deepEqual(hubConfig({ HUB_URL: "https://hub.example.com/", HUB_SERVICE_SECRET: SECRET, HUB_CORS_ORIGINS: `${ORIGIN}/, https://b.example.com` }), {
    url: "https://hub.example.com", secret: SECRET, origins: [ORIGIN, "https://b.example.com"],
  });
});

test("hub mode: businesses arrive with the service secret, and sending one twice keeps its data", async () => {
  const hub = await fakeHub();
  const { call, close } = await boot({ url: hub.url, secret: SECRET, origins: [ORIGIN] });
  try {
    assert.equal((await send(call, business({ businessId: "biz_first" }), "wrong")).status, 401, "wrong secret");
    assert.equal((await call("POST", "/internal/businesses", { body: business({ businessId: "biz_first" }) })).status, 401, "no secret");
    assert.equal((await send(call, business({ businessId: "acct_x" }))).status, 400, "only biz_ ids");
    assert.equal((await send(call, { businessId: "biz_a" })).status, 400, "fields missing");
    assert.equal((await send(call, business({ businessId: "biz_first" }))).status, 200);

    const owner = await hub.token("usr_owner");
    const s = await rpc(call, owner, "biz_first", "session.get");
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.equal(s.body.user.id, "usr_owner", "the hub's user id is the owner, not u_owner");
    assert.equal(s.body.user.role, "owner");
    assert.equal((await rpc(call, owner, "biz_first", "posts.create", draft, "draft")).status, 200);

    // Sent again (the hub retries): 2xx, and the draft is still there.
    assert.equal((await send(call, business({ businessId: "biz_first", name: "Renamed" }))).status, 200);
    assert.equal((await rpc(call, owner, "biz_first", "posts.list")).body.length, 1);
  } finally {
    close();
    hub.close();
  }
});

test("hub mode: the owner's name comes from the business the hub sends, \"Owner\" when it has none", async () => {
  const hub = await fakeHub();
  const { call, close } = await boot({ url: hub.url, secret: SECRET, origins: [] });
  try {
    const owner = await hub.token("usr_owner");
    assert.equal((await send(call, business({ businessId: "biz_named", ownerName: "  Lan Tran  " }))).status, 200);
    assert.equal((await rpc(call, owner, "biz_named", "session.get")).body.user.name, "Lan Tran");
    // Missing, empty or not a string: the business is still accepted, the owner shows as "Owner".
    assert.equal((await send(call, business({ businessId: "biz_noname", ownerName: 42 }))).status, 200);
    assert.equal((await rpc(call, owner, "biz_noname", "session.get")).body.user.name, "Owner");
    assert.equal((await send(call, business({ businessId: "biz_first_x", ownerName: "" }))).status, 200);
  } finally {
    close();
    hub.close();
  }
});

const CONTEXT = {
  restaurant: { name: "Glow Nails", address: "", phone: "", website: "", orderUrl: "", timezone: "America/Chicago" },
  user: { name: "Lan", role: "owner" },
  now: "Tuesday, December 29, 2026, 3:40 PM",
  pageKind: "business",
};

test("hub mode: AI goes through the hub's /ai/run, one charged call per request, errors passed on", async () => {
  const hub = await fakeHub();
  const { call, close } = await boot({ url: hub.url, secret: SECRET, origins: [] });
  // Any provider key here would be a way around the hub's charge: none may be used.
  const keys = ["DEEPSEEK_API_KEY", "GEMINI_API_KEY", "GROQ_API_KEY"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) process.env[k] = "must-not-be-used";
  const realFetch = globalThis.fetch;
  const providerHits = [];
  globalThis.fetch = (url, init) => {
    if (/deepseek|googleapis|groq/.test(String(url))) providerHits.push(String(url));
    return realFetch(url, init);
  };
  try {
    await send(call, business({ businessId: "biz_ai" }));
    const owner = await hub.token("usr_owner");
    const ai = (action, body) => call("POST", `/api/social/ai/${action}`, { body, headers: { authorization: `Bearer ${owner}`, "x-business-id": "biz_ai" } });
    const ok = (extra) => [200, { provider: "deepseek", model: "deepseek-flash", agent: null, creditsCharged: 1, ...extra }];

    hub.ai = () => ok({ type: "json", data: { captions: ["One", "Two", "Three"] } });
    const cap = await ai("captions", { request: { prompt: "gel nails", voice: "friendly", length: "short", emoji: "minimal" }, context: CONTEXT });
    assert.equal(cap.status, 200, JSON.stringify(cap.body));
    assert.deepEqual(cap.body.captions, ["One", "Two", "Three"]);

    hub.ai = () => ok({ type: "json", data: { posts: [] } });
    await ai("plan", { request: { brief: "Holiday week", startDate: "2027-01-04", count: 3, platforms: ["facebook"] }, context: CONTEXT });

    hub.ai = () => ok({ type: "json", data: { replies: ["Thanks!", "Thank you!", "Appreciate it!"] } });
    const rep = await ai("replies", { comment: { author: "Ann", text: "Love it", kind: "comment", platform: "facebook" }, context: CONTEXT });
    assert.equal(rep.status, 200, JSON.stringify(rep.body));

    // Chat with a tool round: the hub's tool call (signature kept) goes back with its answer right after it.
    hub.ai = () => ok({ type: "text", text: "", toolCalls: [{ id: "call_1", name: "list_posts", arguments: { status: "scheduled" }, signature: "sig-123" }] });
    const first = await ai("chat", { messages: [{ role: "user", text: "What's scheduled?" }], context: CONTEXT });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.deepEqual(first.body.message.toolCalls, [{ id: "call_1", name: "list_posts", args: { status: "scheduled" }, signature: "sig-123" }]);
    hub.ai = () => ok({ type: "text", text: "Nothing is scheduled." });
    const second = await ai("chat", {
      messages: [
        { role: "user", text: "What's scheduled?" },
        { role: "assistant", text: "", toolCalls: first.body.message.toolCalls },
        { role: "tool", callId: "call_1", name: "list_posts", result: { posts: [] } },
      ],
      context: CONTEXT,
    });
    assert.equal(second.body.message.text, "Nothing is scheduled.");

    // Exactly one hub call per request, with the right headers, action and body.
    assert.deepEqual(hub.aiCalls.map((c) => c.body.action), ["captions", "plan", "replies", "chat", "chat"]);
    for (const c of hub.aiCalls) {
      assert.equal(c.headers["x-service-secret"], SECRET);
      assert.equal(c.headers["x-user-id"], "usr_owner");
      assert.match(c.headers["idempotency-key"], /^[0-9a-f-]{36}$/);
      assert.equal(c.headers.authorization, undefined, "the user's token never goes to /ai/run");
      assert.equal(c.body.businessId, "biz_ai");
      assert.equal(c.body.service, "social");
      assert.deepEqual(Object.keys(c.body).sort(), ["action", "businessId", "input", "output", "service", ...(c.body.tools ? ["tools"] : [])].sort(), "only fields the hub knows");
      assert.equal(c.body.input[0].role, "system");
    }
    assert.equal(new Set(hub.aiCalls.map((c) => c.headers["idempotency-key"])).size, hub.aiCalls.length, "a new key per call");
    assert.deepEqual(hub.aiCalls.map((c) => c.body.output), ["json", "json", "json", "text", "text"]);
    assert.ok(hub.aiCalls[3].body.tools.some((t) => t.name === "list_posts"));
    assert.deepEqual(hub.aiCalls[4].body.input.slice(2), [
      { role: "assistant", toolCalls: [{ id: "call_1", name: "list_posts", arguments: { status: "scheduled" }, signature: "sig-123" }] },
      { role: "tool", toolCallId: "call_1", content: JSON.stringify({ posts: [] }) },
    ]);

    // A long chat (over 40 messages, with tool rounds): the newest messages are kept, and what goes to the
    // hub starts on a user turn, with every tool result right after its call.
    hub.aiCalls.length = 0;
    hub.ai = () => ok({ type: "text", text: "Done." });
    const long = [];
    for (let i = 0; i < 15; i++) {
      long.push({ role: "user", text: `question ${i}` });
      long.push({ role: "assistant", text: "", toolCalls: [{ id: `call_${i}`, name: "list_posts", args: {} }] });
      long.push({ role: "tool", callId: `call_${i}`, name: "list_posts", result: { posts: [] } });
    }
    long.push({ role: "user", text: "the newest question" });
    assert.equal((await ai("chat", { messages: long, context: CONTEXT })).status, 200);
    const sent = hub.aiCalls[0].body.input.slice(1);
    assert.equal(sent.at(-1).content, "the newest question", "the newest message is kept");
    assert.equal(sent[0].role, "user", "never starts on a tool result or a cut-off call");
    sent.forEach((m, i) => {
      if (m.role === "tool") assert.ok(sent[i - 1]?.toolCalls?.some((c) => c.id === m.toolCallId), `tool result ${m.toolCallId} follows its call`);
    });

    // A badly shaped answer is not asked again (that would charge twice).
    hub.aiCalls.length = 0;
    hub.ai = () => ok({ type: "json", data: { nothing: true } });
    assert.equal((await ai("captions", { request: { prompt: "x" }, context: CONTEXT })).status, 502);
    assert.equal(hub.aiCalls.length, 1);

    // The hub's refusals reach the browser with their status and code.
    for (const [status, code, extra] of [[402, "insufficient_credits", { needed: 1, balance: 0 }], [429, "rate_limited", { retryAfter: 20 }], [503, "ai_unavailable", {}], [403, "forbidden", {}]]) {
      hub.ai = () => [status, { code, message: "from hub", ...extra }];
      const r = await ai("captions", { request: { prompt: "x" }, context: CONTEXT });
      assert.equal(r.status, status);
      assert.equal(r.body.code, code);
      if (status === 429) assert.equal(r.headers.get("retry-after"), "20");
    }
    assert.deepEqual(providerHits, [], "no provider was called directly");
  } finally {
    globalThis.fetch = realFetch;
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    close();
    hub.close();
  }
});

test("hub mode: profile from the hub, neutral starter words, old accounts unchanged", async () => {
  const hub = await fakeHub();
  const { call, close } = await boot({ url: hub.url, secret: SECRET, origins: [] });
  try {
    PROFILES.biz_salon = { businessId: "biz_salon", name: "Glow Nails", type: "nail_salon", timezone: "America/New_York", phone: "+1 512 555 0100", website: "https://glow.example.com", address: "1 Main St, Austin, TX" };
    await send(call, business({ businessId: "biz_salon", name: "Glow Nails", type: "nail_salon" }));
    const owner = await hub.token("usr_owner");
    const s = await rpc(call, owner, "biz_salon", "session.get");
    assert.equal(s.status, 200, JSON.stringify(s.body));
    const r = s.body.restaurant;
    assert.deepEqual([r.name, r.timezone, r.phone, r.website, r.address], ["Glow Nails", "America/New_York", "+1 512 555 0100", "https://glow.example.com", "1 Main St, Austin, TX"]);

    // Neutral words for any kind of business; the AI writes for "a local business".
    const settings = (await rpc(call, owner, "biz_salon", "settings.get")).body;
    const ph = Object.fromEntries(settings.placeholders.map((p) => [p.key, p]));
    assert.equal(ph.business_name.label, "Business name");
    assert.equal(ph.business_name.value, "restaurant.name");
    assert.equal(ph.restaurant_name.value, "restaurant.name", "the old key still fills in");
    assert.equal(ph.order_link.label, "Link");
    assert.doesNotMatch(JSON.stringify(settings.placeholders), /Skipli|Online ordering|Restaurant name/);
    assert.equal(new Set(settings.placeholders.map((p) => p.id)).size, settings.placeholders.length, "unique placeholder ids");
    // {{order_link}} sends people to the website (hub businesses have no ordering link), and every key fills in.
    assert.equal(r.orderUrl, "https://glow.example.com");
    const { resolvePlaceholders } = await import("../client/src/social/domain/placeholders.ts");
    assert.equal(
      resolvePlaceholders("{{business_name}} · {{restaurant_name}} · {{order_link}} · {{phone}}", settings.placeholders, r),
      "Glow Nails · Glow Nails · https://glow.example.com · +1 512 555 0100",
    );
    const templates = (await rpc(call, owner, "biz_salon", "templates.list")).body;
    assert.ok(templates.some((t) => t.caption.includes("{{business_name}}")));
    assert.ok(!templates.some((t) => t.caption.includes("{{restaurant_name}}")));
    assert.equal(settings.ai.pageKind, "business");

    // A draft survives the profile changing in the hub; the change is picked up after the cache.
    assert.equal((await rpc(call, owner, "biz_salon", "posts.create", draft, "draft")).status, 200);
    PROFILES.biz_salon = { ...PROFILES.biz_salon, name: "Glow Nails & Spa", phone: null };
    const staff = await rpc(call, await hub.token("usr_staff"), "biz_salon", "session.get");
    assert.deepEqual([staff.body.restaurant.name, staff.body.restaurant.phone, staff.body.restaurant.website], ["Glow Nails & Spa", "", "https://glow.example.com"]);
    assert.equal((await rpc(call, owner, "biz_salon", "posts.list")).body.length, 1, "the draft is untouched");

    // This app's own accounts keep their restaurant words.
    await call("POST", "/api/setup", { body: { email: "boss@example.com", password: "admin-pass-1" } });
    const cookie = (await call("POST", "/api/signup", { body: { email: "pho@shop.com", password: "password-1", name: "Lan" } })).cookie;
    const own = await call("POST", "/api/social/rpc", { body: { method: "settings.get", args: [] }, headers: { cookie } });
    assert.equal(own.body.placeholders.find((p) => p.key === "restaurant_name").label, "Restaurant name");
    assert.equal(own.body.ai.pageKind, undefined);
  } finally {
    delete PROFILES.biz_salon;
    close();
    hub.close();
  }
});

test("hub mode: tokens, members, roles and business boundaries", async () => {
  const hub = await fakeHub();
  const { call, close } = await boot({ url: hub.url, secret: SECRET, origins: [ORIGIN] });
  try {
    await send(call, business());
    await send(call, business({ businessId: "biz_b", name: "Other Shop", ownerUserId: "usr_other" }));
    const owner = await hub.token("usr_owner");

    // No token goes the old way (this app's sign-in): 401.
    assert.equal((await rpc(call, null, "biz_a", "posts.list")).status, 401);
    // Expired, signed with another key, wrong audience or issuer, garbage: 401.
    const stranger = await generateKeyPair("ES256");
    for (const bad of [
      await hub.token("usr_owner", { exp: Math.floor(Date.now() / 1000) - 60 }),
      await hub.token("usr_owner", { key: stranger.privateKey }),
      await hub.token("usr_owner", { aud: "other" }),
      await hub.token("usr_owner", { iss: "someone" }),
      "not.a.token",
    ]) {
      const r = await rpc(call, bad, "biz_a", "posts.list");
      assert.equal(r.status, 401, `bad token: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.code, "unauthenticated");
    }

    // Header missing or malformed: 400.
    assert.equal((await rpc(call, owner, null, "posts.list")).status, 400);
    assert.equal((await rpc(call, owner, "acct_x", "posts.list")).status, 400);

    // Not a member: 403. A member of A can't open B by changing the header.
    const other = await hub.token("usr_other");
    const r403 = await rpc(call, other, "biz_a", "posts.list");
    assert.equal(r403.status, 403);
    assert.equal(r403.body.code, "not_member");
    assert.equal((await rpc(call, owner, "biz_b", "posts.list")).status, 403);
    assert.equal((await rpc(call, owner, "biz_unknown", "posts.list")).status, 403, "a business the hub doesn't know");

    // Known to the hub but not sent here yet: 404, and nothing is created.
    const late = await rpc(call, owner, "biz_late", "posts.list");
    assert.equal(late.status, 404);
    assert.equal(late.body.code, "business_not_found");

    // Data stays in its business.
    assert.equal((await rpc(call, owner, "biz_a", "posts.create", draft, "draft")).status, 200);
    assert.equal((await rpc(call, other, "biz_b", "posts.list")).body.length, 0);

    // Staff and manager from the hub, with the hub's names.
    const staff = await rpc(call, await hub.token("usr_staff"), "biz_a", "session.get");
    assert.equal(staff.status, 200);
    assert.deepEqual([staff.body.user.id, staff.body.user.name, staff.body.user.role], ["usr_staff", "Minh", "staff"]);
    const mgr = await rpc(call, await hub.token("usr_mgr"), "biz_a", "session.get");
    assert.deepEqual([mgr.body.user.name, mgr.body.user.role], ["Hoa", "manager"]);

    // The hub's answer is remembered (per user and business): repeated calls don't ask again.
    const before = hub.memberCalls();
    await rpc(call, owner, "biz_a", "posts.list");
    await rpc(call, owner, "biz_a", "posts.list");
    assert.equal(hub.memberCalls(), before);

    // CORS: the hub's origin only, no cookies.
    const pre = await call("OPTIONS", "/api/social/rpc", { headers: { origin: ORIGIN, "access-control-request-method": "POST", "access-control-request-headers": "authorization,x-business-id,content-type" } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get("access-control-allow-origin"), ORIGIN);
    assert.match(pre.headers.get("access-control-allow-headers"), /X-Business-Id/);
    assert.equal(pre.headers.get("access-control-allow-credentials"), null);
    assert.equal((await call("OPTIONS", "/api/social/rpc", { headers: { origin: "https://evil.example.com", "access-control-request-method": "POST" } })).status, 403);
    const real = await call("POST", "/api/social/rpc", { body: { method: "posts.list", args: [] }, headers: { origin: ORIGIN, authorization: `Bearer ${owner}`, "x-business-id": "biz_a" } });
    assert.equal(real.headers.get("access-control-allow-origin"), ORIGIN);

    // This app's own sign-in still works next to hub mode.
    await call("POST", "/api/setup", { body: { email: "boss@example.com", password: "admin-pass-1" } });
    const cookie = (await call("POST", "/api/signup", { body: { email: "pho@shop.com", password: "password-1", name: "Lan" } })).cookie;
    const own = await call("POST", "/api/social/rpc", { body: { method: "session.get", args: [] }, headers: { cookie } });
    assert.equal(own.status, 200);
    assert.equal(own.body.user.role, "owner");
  } finally {
    close();
    hub.close();
  }
});

test("hub mode: the owner's per-person permission: Social off is a 403, blocked tools kept, no permission allows all", async () => {
  const hub = await fakeHub();
  const { call, close } = await boot({ url: hub.url, secret: SECRET, origins: [ORIGIN] });
  try {
    await send(call, business({ businessId: "biz_perm" }));
    const all = { inviteMembers: true, editBusiness: true, viewBilling: true, services: { website: true, social: true, messaging: true }, blockedTools: [] };
    PERMISSIONS["biz_perm|usr_staff"] = { ...all, services: { ...all.services, social: false } };
    PERMISSIONS["biz_perm|usr_mgr"] = { ...all, blockedTools: ["social.reels", "website.builder"] };

    // Social off for this person: every request refused, AI included, and nothing reaches the hub's /ai/run.
    const staff = await hub.token("usr_staff");
    const off = await rpc(call, staff, "biz_perm", "posts.list");
    assert.equal(off.status, 403);
    assert.equal(off.body.code, "forbidden");
    const ai = await call("POST", "/api/social/ai/captions", { body: { brief: "Noodle Friday" }, headers: { authorization: `Bearer ${staff}`, "x-business-id": "biz_perm" } });
    assert.equal(ai.status, 403);
    assert.equal(hub.aiCalls.length, 0);

    // Social on with a blocked tool: still let in (no tool is reachable with a hub sign-in yet).
    assert.equal((await rpc(call, await hub.token("usr_mgr"), "biz_perm", "posts.list")).status, 200);
    // No permission from the hub (an older hub): everything allowed.
    assert.equal((await rpc(call, await hub.token("usr_owner"), "biz_perm", "posts.list")).status, 200);
  } finally {
    close();
    hub.close();
  }
});

test("hub mode: tools run for the business, every model call through the hub, kept inside the business", async () => {
  const hub = await fakeHub();
  const { call, close } = await boot({ url: hub.url, secret: SECRET, origins: [ORIGIN] });
  const as = (token, biz = "biz_tools") => ({ authorization: `Bearer ${token}`, "x-business-id": biz });
  const waitDone = async (token, id) => {
    for (let i = 0; i < 100; i++) {
      const r = await call("GET", `/api/jobs/${id}`, { headers: as(token) });
      if (!["queued", "running"].includes(r.body.job.status)) return r.body.job;
      await new Promise((ok) => setTimeout(ok, 30));
    }
    throw new Error("job did not finish");
  };
  try {
    await send(call, business({ businessId: "biz_tools" }));
    await send(call, business({ businessId: "biz_b", name: "Other Shop", ownerUserId: "usr_other" }));
    const owner = await hub.token("usr_owner");
    hub.ai = () => [200, { type: "text", text: "Noodle Friday is here!", provider: "deepseek", model: "deepseek-flash", agent: null, creditsCharged: 1 }];

    // A writing tool: one model call, to the hub, for this business and person, with the skill as the system message.
    const made = await call("POST", "/api/jobs", { body: { type: "write", input: { topic: "Noodle Friday", variants: 1 } }, headers: as(owner) });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const job = await waitDone(owner, made.body.job.id);
    assert.equal(job.status, "done", job.error);
    assert.match(job.result, /Noodle Friday is here/);
    assert.deepEqual(job.llm, { engine: "hub", calls: 1, credits: 1 });
    assert.equal(job.credits, undefined, "no credits taken here");
    assert.equal(hub.aiCalls.length, 1);
    const sent = hub.aiCalls[0];
    assert.equal(sent.body.businessId, "biz_tools");
    assert.equal(sent.body.service, "social");
    assert.equal(sent.body.output, "text");
    assert.equal(sent.body.action, undefined, "no action yet: 1 credit a call");
    assert.equal(sent.headers["x-user-id"], "usr_owner");
    assert.ok(sent.headers["idempotency-key"]);
    assert.deepEqual(sent.body.input.map((m) => m.role), ["system", "user"]);
    assert.match(sent.body.input[1].content, /Noodle Friday/);

    // Read in English: headings and labels of the result, title, steps and errors (with a code).
    hub.ai = () => [200, { type: "text", text: "## Phương án 1: Noodle Friday\nBig bowls tonight.\n\n---\n**Ghi chú cho chủ quán:** post at 6pm", provider: "deepseek", model: "m", agent: null, creditsCharged: 1 }];
    const viet = await call("POST", "/api/jobs", { body: { type: "write", input: { topic: "Noodle Friday", variants: 1, uiLang: "en" } }, headers: as(owner) });
    const englishRun = await waitDone(owner, viet.body.job.id);
    assert.match(englishRun.result, /^## Option 1: Noodle Friday/m);
    assert.match(englishRun.result, /\n---\n\*\*Notes for the owner:\*\* post at 6pm/);
    assert.equal(englishRun.title, "Facebook post · Noodle Friday");
    const viet2 = /[àáãăâđèéêìíĩòóõôơùúũưýạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;
    for (const p of englishRun.phases ?? []) assert.doesNotMatch(p.text, viet2);
    const listed = (await call("GET", "/api/jobs", { headers: as(owner) })).body.jobs;
    for (const j of listed) assert.doesNotMatch(`${j.title} ${j.phase ?? ""} ${j.error ?? ""}`, viet2);
    const bad = await call("POST", "/api/jobs", { body: { type: "write", input: {} }, headers: as(owner) });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.code, "invalid_input");
    assert.doesNotMatch(bad.body.error, viet2);
    // This app's own accounts still read their runs as stored.
    hub.ai = () => [200, { type: "text", text: "Noodle Friday is here!", provider: "deepseek", model: "deepseek-flash", agent: null, creditsCharged: 1 }];

    // Members of the business see its runs; another business and this app's own accounts don't.
    const mgr = await hub.token("usr_mgr");
    assert.equal((await call("GET", "/api/jobs", { headers: as(mgr) })).body.jobs.length, 2);
    const other = await hub.token("usr_other");
    assert.equal((await call("GET", `/api/jobs/${job.id}`, { headers: as(other, "biz_b") })).status, 404);
    assert.equal((await call("GET", "/api/jobs", { headers: as(other, "biz_b") })).body.jobs.length, 0);
    assert.equal((await call("GET", `/api/jobs/${job.id}`, { headers: as(owner, "biz_b") })).status, 403, "not a member of B");
    await call("POST", "/api/setup", { body: { email: "boss@example.com", password: "admin-pass-1" } });
    const cookie = (await call("POST", "/api/signup", { body: { email: "pho@shop.com", password: "password-1", name: "Shop" } })).cookie;
    assert.equal((await call("GET", "/api/jobs", { headers: { cookie } })).body.jobs.length, 0);
    assert.equal((await call("GET", `/api/jobs/${job.id}`, { headers: { cookie } })).status, 404);
    // An earlier result of another business can't be pulled into a run.
    const pulled = await call("POST", "/api/jobs", { body: { type: "write", input: { topic: "x", referenceJobId: job.id } }, headers: as(other, "biz_b") });
    assert.equal(pulled.status, 400);

    // Only the tool routes take a hub token: billing and the rest stay closed.
    assert.equal((await call("GET", "/api/billing", { headers: as(owner) })).status, 401);
    assert.equal((await call("POST", "/api/billing/checkout", { body: { pack: "p100" }, headers: as(owner) })).status, 401);
    assert.equal((await call("GET", "/api/library", { headers: as(owner) })).status, 401);
    // CORS for the hub's front end on the tool routes, DELETE included.
    const pre = await call("OPTIONS", "/api/jobs", { headers: { origin: ORIGIN, "access-control-request-method": "POST" } });
    assert.equal(pre.status, 204);
    assert.match(pre.headers.get("access-control-allow-methods"), /DELETE/);

    // Out of credits in the hub: the run fails with a clear message, nothing is taken here.
    hub.ai = () => [402, { code: "insufficient_credits", needed: 1, balance: -2 }];
    const broke = await call("POST", "/api/jobs", { body: { type: "write", input: { topic: "Pho week", variants: 1 } }, headers: as(owner) });
    const failed = await waitDone(owner, broke.body.job.id);
    assert.equal(failed.status, "failed");
    assert.equal(failed.error, "This business is out of credits. Add credits in Virral, then try again.");
    // Busy (503) is tried again with the same key, so a retry is never charged twice.
    let tries = 0;
    hub.ai = () => (++tries < 2 ? [503, { code: "ai_unavailable" }] : [200, { type: "text", text: "Back again", provider: "groq", model: "m", agent: null, creditsCharged: 1 }]);
    const before = hub.aiCalls.length;
    const busy = await call("POST", "/api/jobs", { body: { type: "write", input: { topic: "Bun bo", variants: 1 } }, headers: as(owner) });
    assert.equal((await waitDone(owner, busy.body.job.id)).status, "done");
    const keys = hub.aiCalls.slice(before).map((c) => c.headers["idempotency-key"]);
    assert.equal(keys.length, 2);
    assert.equal(keys[0], keys[1]);

    // Too many calls (429): waited out for retryAfter seconds, then the same call again with the same key.
    let rated = 0;
    hub.ai = () => (++rated < 2 ? [429, { code: "rate_limited", retryAfter: 1 }] : [200, { type: "text", text: "After the wait", provider: "deepseek", model: "m", agent: null, creditsCharged: 1 }]);
    const mark = hub.aiCalls.length;
    const waited = await call("POST", "/api/jobs", { body: { type: "write", input: { topic: "Pho rush", variants: 1 } }, headers: as(owner) });
    const afterWait = await waitDone(owner, waited.body.job.id);
    assert.equal(afterWait.status, "done", afterWait.error);
    assert.match(afterWait.result, /After the wait/);
    const rateKeys = hub.aiCalls.slice(mark).map((c) => c.headers["idempotency-key"]);
    assert.equal(rateKeys.length, 2);
    assert.equal(rateKeys[0], rateKeys[1]);

    // A tool the owner blocked for this person: 403 before anything runs; other tools still open.
    PERMISSIONS["biz_tools|usr_staff"] = { services: { social: true }, blockedTools: ["social.write", "social.reels"] };
    const staff = await hub.token("usr_staff");
    const blocked = await call("POST", "/api/jobs", { body: { type: "write", input: { topic: "Nope" } }, headers: as(staff) });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.code, "tool_blocked");
    assert.equal((await call("POST", "/api/jobs", { body: { type: "fb-reels", input: { url: "https://www.facebook.com/reel/123" } }, headers: as(staff) })).status, 403, "fb-reels is the hub's 'reels'");
    assert.equal((await call("GET", "/api/jobs", { headers: as(staff) })).status, 200);

    // Photos for the tools upload with the hub token.
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const up = await call("POST", "/api/uploads", { body: { dataUrl: png }, headers: as(owner) });
    assert.equal(up.status, 201, JSON.stringify(up.body));
    assert.equal((await call("POST", "/api/uploads", { body: { dataUrl: png } })).status, 401, "no token, no cookie");

    // A member can delete the business's run.
    assert.equal((await call("DELETE", `/api/jobs/${job.id}`, { headers: as(owner) })).status, 200);
  } finally {
    close();
    hub.close();
  }
});

test("hub mode: hub down is a 503, never a way in", async () => {
  const hub = await fakeHub();
  const token = await hub.token("usr_owner");
  hub.close();
  const { call, close } = await boot({ url: hub.url, secret: SECRET, origins: [] });
  try {
    await send(call, business({ businessId: "biz_down" }));
    const r = await rpc(call, token, "biz_down", "posts.list");
    assert.equal(r.status, 503, JSON.stringify(r.body));
    assert.equal(r.body.code, "hub_unavailable");
  } finally {
    close();
  }
});

test("hub mode off: no hub routes, a Bearer token changes nothing", async () => {
  const { call, close } = await boot(null);
  try {
    assert.notEqual((await send(call, business())).status, 200);
    const r = await rpc(call, "anything", "biz_a", "posts.list");
    assert.equal(r.status, 401);
  } finally {
    close();
  }
});
