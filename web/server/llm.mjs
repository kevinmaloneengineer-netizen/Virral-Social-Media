// Direct calls to OpenAI-compatible APIs for text: the in-app assistant and the jobs that need no
// tools. DeepSeek first when DEEPSEEK_API_KEY is set (cheap, no tight per-minute cap), Groq when it
// fails or isn't set. Going through GoClaw adds ~13k tokens of agent prompt and tool schemas per call,
// over Groq's free 8k tokens/minute; a skill's SKILL.md alone is ~1k. Photos and videos stay on Gemini
// (vision.mjs, watch.mjs).

import { readFile } from "node:fs/promises";
import path from "node:path";
import { WEB_ROOT } from "./config.mjs";
import { HUB_MAX_CHARS, hubInput, hubRun, inHub } from "./hubAi.mjs";

const GROQ_MODELS = (process.env.ASSISTANT_MODELS ?? "openai/gpt-oss-120b,qwen/qwen3.8-27b,openai/gpt-oss-20b").split(",");
const TPM = Number(process.env.LLM_TOKENS_PER_MINUTE) || 8000;
/** DeepSeek's context is 64k+ tokens and it has no per-minute token cap: a long request still fits. */
const DEEPSEEK_BUDGET = 48_000;
export const SKILLS_DIR = process.env.SKILLS_DIR ?? path.resolve(WEB_ROOT, "../skills");

const deepseekKey = () => process.env.DEEPSEEK_API_KEY?.trim() || undefined;
const groqKey = () => process.env.GROQ_API_KEY?.trim() || undefined;

/** A text model can be called directly (no GoClaw agent). A hub business always can: through the hub. */
export const directEnabled = () => !!inHub() || !!(deepseekKey() || groqKey());
/** Videos can be watched (Gemini) and their audio transcribed (Groq Whisper): unchanged by DeepSeek. A hub business's go to the hub. */
export const watchEnabled = () => !!inHub() || !!groqKey();
/** How many tokens one request may send: the hub's 200,000 characters, DeepSeek's room when it answers first, Groq's minute cap otherwise. */
export const inputBudget = () => (inHub() ? Math.floor(HUB_MAX_CHARS / 2.5) - 2000 : deepseekKey() ? DEEPSEEK_BUDGET : TPM);

/** Rough token count for Vietnamese text (it tokenizes at ~2.5 characters per token). */
export const estimateTokens = (text) => Math.ceil(text.length / 2.5);

/** One call to an OpenAI-compatible chat API. Throws an Error with `status` (0 = network / timeout). */
async function chat(base, key, model, body, { signal, maxTokens, timeoutMs }) {
  // Reasoning tokens count as output: keep thinking short so the answer fits.
  const reasoning = model.startsWith("openai/") ? { reasoning_effort: "low" } : model.startsWith("qwen/") ? { reasoning_effort: "none" } : {};
  let res;
  try {
    res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, max_tokens: maxTokens, temperature: 0.6, ...reasoning, ...body }),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw Object.assign(new Error(`network error (${e instanceof Error ? e.message : e})`), { status: 0 });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}: ${data.error?.message ?? res.statusText}`), { status: res.status });
  return data;
}

/**
 * One chat completion. DeepSeek first (when set); on any failure the same request goes to Groq.
 * On Groq each model has its own per-minute cap, so a rate-limited model hands over to the next one;
 * when all are capped, wait for the minute window to refill and try once more.
 * @returns the assistant message ({ content, tool_calls? })
 */
export async function complete(body, { signal, maxTokens = 1200, timeoutMs = 90_000, waitMs = 15_000 } = {}) {
  // A hub business: the hub's /ai/run (it charges the credits), never this server's keys.
  if (inHub()) {
    const out = await hubRun({ input: hubInput(body.messages), output: body.response_format?.type === "json_object" ? "json" : "text", signal, label: "text" });
    return { role: "assistant", content: out.text, usage: null, meta: { provider: "hub", model: out.model, tries: 1, waited: false } };
  }
  let lastError;
  let tries = 0;
  const ds = deepseekKey();
  if (ds) {
    const model = process.env.DEEPSEEK_MODEL ?? "deepseek-chat";
    tries++;
    try {
      // DeepSeek answers at most 8k tokens.
      const data = await chat(process.env.DEEPSEEK_API_BASE ?? "https://api.deepseek.com", ds, model, body, { signal, maxTokens: Math.min(maxTokens, 8000), timeoutMs });
      return { ...(data.choices?.[0]?.message ?? {}), usage: data.usage ?? null, meta: { provider: "deepseek", model, tries, waited: false } };
    } catch (e) {
      if (signal?.aborted) throw e;
      lastError = e;
      console.warn(`[llm] deepseek failed${groqKey() ? ", trying Groq" : ""}: ${e instanceof Error ? e.message : e}`);
      if (!groqKey()) throw e;
    }
  }
  const key = groqKey();
  for (const pass of [0, 1]) {
    for (const model of GROQ_MODELS) {
      tries++;
      try {
        const data = await chat(process.env.ASSISTANT_API_BASE ?? "https://api.groq.com/openai/v1", key, model, body, { signal, maxTokens, timeoutMs });
        return { ...(data.choices?.[0]?.message ?? {}), usage: data.usage ?? null, meta: { provider: "groq", model, tries, waited: pass > 0 } };
      } catch (e) {
        lastError = e;
        // 429 = per-minute cap, 413 = this model's single-request cap: both may pass on another model.
        if (e.status !== 429 && e.status !== 413) throw e;
      }
    }
    if (!pass) await new Promise((r) => setTimeout(r, waitMs));
  }
  throw lastError;
}

const skillCache = new Map();

/**
 * SKILL.md without its frontmatter: the same method the GoClaw agent would follow.
 * `from` (a heading regex) keeps only the part from that heading on, e.g. a scan skill's report
 * steps when the server already ran its collection scripts.
 */
export async function skillInstructions(name, from) {
  const key = `${name}|${from ?? ""}`;
  if (!skillCache.has(key)) {
    let text = (await readFile(path.join(SKILLS_DIR, name, "SKILL.md"), "utf8")).replace(/^---[\s\S]*?\n---\s*/, "").trim();
    if (from) {
      const m = text.match(new RegExp(`^#{2,3} .*${from.source}.*$`, "mi"));
      if (m) text = text.slice(m.index);
    }
    skillCache.set(key, text);
  }
  return skillCache.get(key);
}

/** The UI avoids dashes joining ideas: ranges ("Thứ 2 – Thứ 6", "16h–23h") become "đến" ("to" in English), other dashes ": ". */
export const fixDashes = (t, lang = "vi") => {
  const to = lang === "en" ? "to" : "đến";
  return t
    .replace(/(\d+[hg]?|\d{1,2}:\d{2}|thứ \w+|chủ nhật)[ \t]*[–—][ \t]*(?=\d|thứ|chủ nhật)/gi, `$1 ${to} `)
    .replace(/(\b\d{1,2}[hg]|\b\d{1,2}:\d{2})[ \t]*[‑-][ \t]*(?=\d{1,2}(?:[hg:]|\b))/gi, `$1 ${to} `) // "16h‑23h", "10:30-11:30"; dates like 2026‑07‑05 stay
    .replace(/[ \t]+[–—][ \t]+/g, ": ");
};

/** Run a no-tools skill: SKILL.md as the system prompt, the job prompt as the user turn. */
export async function runSkill({ skill, from, prompt, signal, lang = "vi", englishUi = false }) {
  // English interface: the skill's "in Vietnamese" (tips and notes for the owner) become English too.
  const method = await skillInstructions(skill, from);
  const system = `${englishUi ? method.replace(/\bin Vietnamese\b/gi, "in English") : method}\n\nYou cannot run tools or scripts here: the data is already collected and given in the request. Answer directly in the output format above.`;
  const room = inputBudget() - estimateTokens(system + prompt) - 200;
  if (room < 1200) throw new Error("Nội dung gửi cho AI quá dài, hãy rút gọn bớt thông tin.");
  const msg = await complete({ messages: [{ role: "system", content: system }, { role: "user", content: prompt }] }, { signal, maxTokens: Math.min(6000, room) });
  // Same rule as the UI copy: no dashes joining ideas ("Món A – mô tả" becomes "Món A: mô tả").
  const content = fixDashes(msg.content ?? "", lang).trim();
  if (!content) throw new Error("AI không trả về nội dung, hãy chạy lại.");
  return { content: tidyMarkdown(content), usage: msg.usage, meta: msg.meta };
}

/**
 * Small models copy template placeholders and skip blank lines, which glues a list onto the line
 * above in Markdown: drop "<link>" style tags, start every list with a blank line, "*" bullets → "-".
 */
export function tidyMarkdown(md) {
  const lines = md
    .replace(/<(?:link|url)>\s*/gi, "")
    .split("\n")
    // "Nội dung chính: • a • b" on one line → a nested list (only lines where a colon opens the bullets)
    .flatMap((l) => (/:\s*•/.test(l) ? l.replace(/\s*•\s*/g, "\n  - ").split("\n") : [l]));
  const out = [];
  const isItem = (l) => /^\s*(?:[-*+]|\d+\.)\s/.test(l);
  for (const raw of lines) {
    const line = raw.replace(/^(\s*)[*•]\s/, (m, sp) => `${sp}- `);
    const prev = out.at(-1) ?? "";
    if (isItem(line) && prev.trim() && !isItem(prev) && !/^\s*\|/.test(prev)) out.push("");
    out.push(line);
  }
  return out.join("\n");
}
