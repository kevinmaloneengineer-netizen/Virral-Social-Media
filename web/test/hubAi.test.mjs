// server/hubAi.mjs: model calls of a hub business, against a fake hub that takes bodies as large as the real
// one (5 MB on /ai/run, 20 MB on /ai/jobs). Realistic sizes: a 2 MB photo, a 10 MB reel, text over the limit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { HUB_MAX_CHARS, hubRun, hubScope } from "../server/hubAi.mjs";
import { describePhoto } from "../server/vision.mjs";

const LIMIT = { "/ai/run": 5 * 1024 * 1024, "/ai/jobs": 20 * 1024 * 1024 };

async function fakeHub() {
  const calls = [];
  const jobs = new Map();
  const server = createServer(async (req, res) => {
    const send = (status, body) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    const poll = req.url.match(/^\/ai\/jobs\/([\w-]+)$/);
    if (poll && req.method === "GET") return send(200, jobs.get(poll[1]) ?? { status: "failed", error: { code: "job_not_found" } });
    if (req.url.startsWith("/refuse")) return send(400, { code: "invalid_request" });
    let size = 0;
    const chunks = [];
    for await (const c of req) {
      size += c.length;
      chunks.push(c);
    }
    if (size > LIMIT[req.url]) return send(413, { code: "too_large" });
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    calls.push({ url: req.url, size, body, headers: { ...req.headers } });
    const answer = { type: "text", text: `seen ${req.url}`, provider: "gemini", model: "m", agent: null, creditsCharged: 1 };
    if (req.url === "/ai/jobs") {
      const id = `job_${calls.length}`;
      jobs.set(id, { status: "done", result: answer });
      return send(202, { jobId: id });
    }
    send(200, answer);
  });
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const scope = { url: `http://127.0.0.1:${server.address().port}`, secret: "s".repeat(40), businessId: "biz_a", userId: "usr_a", calls: 0, credits: 0 };
  return { scope, calls, close: () => server.close() };
}

const base64Of = (bytes) => Buffer.alloc(bytes, 7).toString("base64");

test("hub AI: a 2 MB photo and a 10 MB reel reach the hub; text over 200,000 characters is refused", async () => {
  const hub = await fakeHub();
  try {
    const photo = await hubRun({ scope: hub.scope, input: [{ role: "user", content: "Describe", images: [{ mimeType: "image/jpeg", data: base64Of(2 * 1024 * 1024) }] }] });
    assert.equal(photo.text, "seen /ai/run");
    assert.ok(hub.calls[0].size > 2.6 * 1024 * 1024, "the whole picture was sent");

    const reel = await hubRun({ scope: hub.scope, long: true, input: [{ role: "user", content: "Watch", video: { mimeType: "video/mp4", data: base64Of(10 * 1024 * 1024) } }] });
    assert.equal(reel.text, "seen /ai/jobs");
    assert.equal(hub.calls[1].url, "/ai/jobs");
    assert.ok(hub.calls[1].size > 13 * 1024 * 1024);

    const before = hub.calls.length;
    await assert.rejects(hubRun({ scope: hub.scope, input: [{ role: "system", content: "x".repeat(1000) }, { role: "user", content: "y".repeat(HUB_MAX_CHARS) }] }), (e) => e.status === 400 && e.code === "too_long");
    assert.equal(hub.calls.length, before, "nothing sent");
    assert.equal(hub.scope.calls, 2);
  } finally {
    hub.close();
  }
});

test("hub AI: a 2 MB photo file is described through the hub inside a hub run", async () => {
  const hub = await fakeHub();
  try {
    const dir = mkdtempSync(path.join(tmpdir(), "hub-ai-"));
    const file = path.join(dir, "dish.jpg");
    writeFileSync(file, Buffer.alloc(2 * 1024 * 1024, 7));
    const text = await hubScope.run(hub.scope, () => describePhoto(file));
    assert.equal(text, "seen /ai/run");
    assert.equal(hub.calls[0].body.input[0].images[0].mimeType, "image/jpeg");
    assert.equal(hub.calls[0].body.service, "social");
  } finally {
    hub.close();
  }
});

test("hub AI: a photo over the hub's limit is skipped, and a 400 for one photo doesn't end the run", async () => {
  const hub = await fakeHub();
  try {
    const dir = mkdtempSync(path.join(tmpdir(), "hub-ai-"));
    const big = path.join(dir, "big.jpg");
    writeFileSync(big, Buffer.alloc(3_100_000, 7)); // 4,133,336 base64 characters: over the hub's 4,000,000
    assert.equal(await hubScope.run(hub.scope, () => describePhoto(big)), null);
    assert.equal(hub.calls.length, 0, "not sent");
    // The hub refuses one picture with 400 (e.g. a format it can't read): no description, no failure.
    const odd = path.join(dir, "odd.png");
    writeFileSync(odd, Buffer.alloc(1000, 7));
    const refusing = { ...hub.scope, url: `${hub.scope.url}/refuse` };
    assert.equal(await hubScope.run(refusing, () => describePhoto(odd)), null);
  } finally {
    hub.close();
  }
});
