import { test } from "node:test";
import assert from "node:assert/strict";
import { complete, directEnabled, inputBudget, watchEnabled } from "../server/llm.mjs";

const KEYS = ["DEEPSEEK_API_KEY", "GROQ_API_KEY", "DEEPSEEK_MODEL", "DEEPSEEK_API_BASE", "ASSISTANT_API_BASE"];

/** Runs `fn` with these env keys and a fake fetch (url, body) → { status, data }; puts everything back after. */
async function withFake(env, reply, fn) {
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  const realFetch = globalThis.fetch;
  const calls = [];
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, env);
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ host: new URL(url).hostname, model: body.model, auth: init.headers.Authorization });
    const { status, data } = reply(new URL(url).hostname, body);
    return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
  };
  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = realFetch;
    for (const k of KEYS) (saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]));
  }
}
const answer = (text) => ({ status: 200, data: { choices: [{ message: { role: "assistant", content: text } }], usage: { total_tokens: 10 } } });

test("AI text: DeepSeek answers first when its key is set", () =>
  withFake({ DEEPSEEK_API_KEY: "ds-key", GROQ_API_KEY: "groq-key" }, (host) => (host === "api.deepseek.com" ? answer("from deepseek") : answer("from groq")), async (calls) => {
    const msg = await complete({ messages: [{ role: "user", content: "hi" }] });
    assert.equal(msg.content, "from deepseek");
    assert.equal(msg.meta.provider, "deepseek");
    assert.deepEqual(calls.map((c) => [c.host, c.model, c.auth]), [["api.deepseek.com", "deepseek-chat", "Bearer ds-key"]]);
    assert.ok(directEnabled());
    assert.ok(inputBudget() > 8000, "DeepSeek has room for long requests");
  }));

test("AI text: when DeepSeek fails (no balance, busy, down) the same request goes to Groq", () =>
  withFake(
    { DEEPSEEK_API_KEY: "ds-key", GROQ_API_KEY: "groq-key" },
    (host) => (host === "api.deepseek.com" ? { status: 402, data: { error: { message: "Insufficient Balance" } } } : answer("from groq")),
    async (calls) => {
      const msg = await complete({ messages: [{ role: "user", content: "hi" }] });
      assert.equal(msg.content, "from groq");
      assert.equal(msg.meta.provider, "groq");
      assert.deepEqual(calls.map((c) => c.host), ["api.deepseek.com", "api.groq.com"]);
    },
  ));

test("AI text: without a DeepSeek key everything stays on Groq, and DeepSeek alone doesn't turn on video watching", async () => {
  await withFake({ GROQ_API_KEY: "groq-key" }, () => answer("from groq"), async (calls) => {
    const msg = await complete({ messages: [{ role: "user", content: "hi" }] });
    assert.equal(msg.meta.provider, "groq");
    assert.deepEqual(calls.map((c) => c.host), ["api.groq.com"]);
    assert.equal(inputBudget(), 8000);
  });
  await withFake({ DEEPSEEK_API_KEY: "ds-key" }, () => ({ status: 503, data: { error: { message: "busy" } } }), async () => {
    assert.ok(directEnabled());
    assert.equal(watchEnabled(), false);
    await assert.rejects(complete({ messages: [{ role: "user", content: "hi" }] }), /HTTP 503/);
  });
});

test("Social AI: DeepSeek first, then Gemini, then Groq", async () => {
  const { complete: socialComplete } = await import("../server/social/ai/providers.ts");
  const saved = { GEMINI_API_KEY: process.env.GEMINI_API_KEY };
  process.env.GEMINI_API_KEY = "gem-key";
  try {
    await withFake({ DEEPSEEK_API_KEY: "ds-key", GROQ_API_KEY: "groq-key" }, (host) => (host === "api.deepseek.com" ? answer("caption from deepseek") : answer("other")), async (calls) => {
      const out = await socialComplete({ system: "Write a caption.", messages: [{ role: "user", text: "pho" }], label: "test" });
      assert.equal(out.provider, "deepseek");
      assert.equal(out.text, "caption from deepseek");
      assert.deepEqual(calls.map((c) => c.host), ["api.deepseek.com"]);
    });
  } finally {
    if (saved.GEMINI_API_KEY === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = saved.GEMINI_API_KEY;
  }
});
