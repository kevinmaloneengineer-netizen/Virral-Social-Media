// Model calls for a Virral hub business: every call a tool makes goes to the hub's /ai/run (or /ai/jobs for
// video), which picks the provider and charges the business's credits. Never this server's own keys or
// GoClaw for them, or the run would not be charged. Contract: main-hub-backend README, "AI".
//
// A hub job runs inside `hubScope.run(scope, …)` (server/jobs.mjs). llm.mjs, vision.mjs and watch.mjs ask
// `inHub()` and send their call here instead of to a provider, so the tools' code needs no other change.

import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

/** @typedef {{ url: string, secret: string, businessId: string, userId: string, calls: number, credits: number }} HubScope */

/** @type {AsyncLocalStorage<HubScope>} */
export const hubScope = new AsyncLocalStorage();

/** The hub business this code is running for, or null (this app's own accounts). */
export const inHub = () => hubScope.getStore() ?? null;

/** A new scope for one run: who it is for, and a count of the model calls it made. */
export const newScope = (hub, job) => ({ url: hub.url, secret: hub.secret, businessId: job.hub.businessId, userId: job.hub.userId, calls: 0, credits: 0 });

/** The hub refused or couldn't answer. `message` is what the person reads (English). */
export class HubAiError extends Error {
  constructor(status, code, message, retryAfter) {
    super(message);
    this.status = status;
    this.code = code;
    if (retryAfter) this.retryAfter = retryAfter;
  }
}

/** What the person reads for each hub answer (the hub's own wording stays in the server log). */
export function hubMessage(status, code) {
  if (status === 402) return "This business is out of credits. Add credits in Virral, then try again.";
  if (status === 429) return "Virral AI is getting a lot of requests from this business. Please wait a minute and try again.";
  if (status === 403) return code === "not_member" ? "You’re not a member of this business." : "You can’t use AI for this business.";
  if (status === 401) return "Please sign in again.";
  if (status === 400) return "This request couldn’t be sent to Virral AI. Please change it and try again.";
  return "Virral AI is busy right now. Please try again in a moment.";
}

/** Answers worth waiting for without asking the person: nothing was charged. */
const RETRY = new Set([409, 503]);
const RETRIES = 3;
/**
 * 429: the hub's limits (30 calls a minute per business, 4 videos at once for everyone). Waited out with
 * the same key for up to this long in total, so a long run that already paid for earlier calls goes on.
 */
const RATE_WAIT_MS = 4 * 60_000;
const RUN_TIMEOUT_MS = 75_000; // /ai/run answers within about 60 s
const JOB_TIMEOUT_MS = 15 * 60_000;
const POLL_MS = 3000;
/** The hub refuses more than 200,000 characters of input. */
export const HUB_MAX_CHARS = 200_000;

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), reject(signal.reason ?? new Error("canceled"))), { once: true });
  });

/**
 * One model call for the current hub business.
 * @param {{ input: object[], output?: "text"|"json", long?: boolean, signal?: AbortSignal, label?: string, scope?: HubScope }} req
 *   `long`: through /ai/jobs (video, or anything that may pass a minute).
 * @returns {Promise<{ text: string, data: any, provider: string|null, model: string|null }>}
 */
export async function hubRun({ input, output = "text", long = false, signal, label = "tool", scope = inHub() }) {
  if (!scope) throw new Error("hubRun outside a hub business");
  const body = { businessId: scope.businessId, service: "social", input, output };
  // The hub counts the text only; pictures and video have their own size checks (vision.mjs, watch.mjs).
  const size = input.reduce((n, m) => n + (typeof m?.content === "string" ? m.content.length : 0), 0);
  if (size > HUB_MAX_CHARS) throw new HubAiError(400, "too_long", "What this tool sends to Virral AI is too long. Use less text or fewer items.");
  // One key per model call: a retry of the same call is not charged twice.
  const key = randomUUID();
  const headers = { "content-type": "application/json", "x-service-secret": scope.secret, "x-user-id": scope.userId, "idempotency-key": key };
  const started = Date.now();
  let last;
  let wait = 0;
  for (let retries = 0; ; ) {
    if (wait) await sleep(wait, signal);
    try {
      const answer = long ? await viaJob(scope, headers, body, signal) : await post(`${scope.url}/ai/run`, headers, body, signal, RUN_TIMEOUT_MS);
      scope.calls += 1;
      scope.credits += Number(answer?.creditsCharged) || 0;
      console.log(`[hub-ai] ${label} → ${answer?.provider ?? "?"} ok in ${Date.now() - started}ms, ${answer?.creditsCharged ?? 0} credit(s)`);
      const text = answer?.type === "json" ? JSON.stringify(answer.data ?? null) : String(answer?.text ?? "");
      return { text: text.trim(), data: answer?.type === "json" ? answer.data : null, provider: answer?.provider ?? null, model: answer?.model ?? null };
    } catch (e) {
      if (signal?.aborted) throw e;
      last = e;
      if (!(e instanceof HubAiError)) break;
      if (e.status === 429) {
        // The hub says when to come back; never past the total wait.
        wait = Math.min(Math.max(1, e.retryAfter ?? 10) * 1000, 60_000);
        if (Date.now() + wait - started > RATE_WAIT_MS) break;
        console.log(`[hub-ai] ${label}: busy (429), trying again in ${Math.round(wait / 1000)}s`);
        continue;
      }
      if (!RETRY.has(e.status) || retries >= RETRIES) break;
      retries += 1;
      wait = 1500 * retries;
    }
  }
  console.warn(`[hub-ai] ${label} failed in ${Date.now() - started}ms: ${last?.status ?? ""} ${last?.code ?? last?.message ?? last}`);
  throw last instanceof HubAiError ? last : new HubAiError(503, "ai_unavailable", hubMessage(503));
}

/** POST, answer as JSON; any refusal becomes a HubAiError with the person's message. */
async function post(url, headers, body, signal, timeoutMs) {
  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      redirect: "error", // it carries the service secret: never follow a redirect
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new HubAiError(503, "ai_unavailable", hubMessage(503));
  }
  return answerOf(res);
}

async function answerOf(res) {
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const code = typeof data?.code === "string" ? data.code : "ai_unavailable";
    const after = Number(data?.retryAfter ?? res.headers.get("retry-after")) || undefined;
    throw new HubAiError(res.status, code, hubMessage(res.status, code), after);
  }
  if (!data) throw new HubAiError(503, "ai_unavailable", hubMessage(503));
  return data;
}

/** /ai/jobs, then GET /ai/jobs/:jobId every few seconds until it is done or failed. */
async function viaJob(scope, headers, body, signal) {
  const { jobId } = await post(`${scope.url}/ai/jobs`, headers, body, signal, RUN_TIMEOUT_MS);
  if (typeof jobId !== "string" || !jobId) throw new HubAiError(503, "ai_unavailable", hubMessage(503));
  const end = Date.now() + JOB_TIMEOUT_MS;
  const ask = { "x-service-secret": scope.secret, "x-user-id": scope.userId, accept: "application/json" };
  while (Date.now() < end) {
    await sleep(POLL_MS, signal);
    let res;
    try {
      res = await fetch(`${scope.url}/ai/jobs/${encodeURIComponent(jobId)}`, { headers: ask, redirect: "error", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000) });
    } catch (e) {
      if (signal?.aborted) throw e;
      continue; // a missed poll: ask again
    }
    const job = await answerOf(res);
    if (job.status === "done") return job.result;
    if (job.status === "failed") {
      const code = job.error?.code ?? "ai_unavailable";
      const status = code === "insufficient_credits" ? 402 : code === "rate_limited" ? 429 : code === "forbidden" || code === "not_member" ? 403 : 503;
      throw new HubAiError(status, code, hubMessage(status, code), Number(job.error?.retryAfter) || undefined);
    }
  }
  throw new HubAiError(503, "ai_unavailable", hubMessage(503));
}

/**
 * A chat-completion body (OpenAI shape, as llm.mjs builds it) as the hub's messages: system, user and
 * assistant turns with plain text. Tools are not sent (no tool runs for a hub business here).
 */
export function hubInput(messages) {
  return (messages ?? [])
    .filter((m) => m && (m.role === "system" || m.role === "user" || m.role === "assistant"))
    .map((m) => ({ role: m.role, content: typeof m.content === "string" ? m.content : Array.isArray(m.content) ? m.content.map((p) => p?.text ?? "").join("\n") : String(m.content ?? "") }))
    .filter((m) => m.content);
}
