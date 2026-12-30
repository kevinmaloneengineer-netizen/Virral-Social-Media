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
  biz_down: [{ userId: "usr_owner", name: "Lan", email: "lan@example.com", role: "owner" }],
  // A business the hub knows but hasn't sent yet.
  biz_late: [{ userId: "usr_owner", name: "Lan", email: "lan@example.com", role: "owner" }],
};

/** The fake hub: its public keys, a members list per business, and tokens signed with its key. */
async function fakeHub() {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "ES256", use: "sig" };
  let memberCalls = 0;
  const server = createServer(async (req, res) => {
    const send = (status, body) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (req.url === "/.well-known/jwks.json") return send(200, { keys: [jwk] });
    const m = req.url.match(/^\/businesses\/([\w-]+)\/members$/);
    if (!m) return send(404, { code: "not_found" });
    memberCalls++;
    let sub;
    try {
      sub = (await jwtVerify(String(req.headers.authorization).replace(/^Bearer /, ""), publicKey, { issuer: "virral-hub", audience: "virral" })).payload.sub;
    } catch {
      return send(401, { code: "unauthenticated" });
    }
    const members = MEMBERS[m[1]];
    if (!members) return send(404, { code: "not_found" });
    if (!members.some((x) => x.userId === sub)) return send(403, { code: "not_member" });
    send(200, { members: members.map((x) => ({ ...x, joinedAt: "2026-12-01T00:00:00Z" })) });
  });
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const token = (sub, { key = privateKey, exp = "15m", aud = "virral", iss = "virral-hub" } = {}) =>
    new SignJWT({}).setProtectedHeader({ alg: "ES256", kid: "k1" }).setSubject(sub).setIssuer(iss).setAudience(aud).setIssuedAt().setExpirationTime(exp).sign(key);
  return { url: `http://127.0.0.1:${server.address().port}`, token, memberCalls: () => memberCalls, close: () => server.close() };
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

    // AI waits for the hub's /ai/run.
    const ai = await call("POST", "/api/social/ai/captions", { body: {}, headers: { authorization: `Bearer ${owner}`, "x-business-id": "biz_a" } });
    assert.equal(ai.status, 503);
    assert.equal(ai.body.code, "ai_unavailable");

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
