/**
 * Talks to the AI providers (all text here). DeepSeek first when its key is set,
 * then Gemini, then Groq: if one fails (busy, rate-limited, slow, down) the same
 * request goes to the next. After a capacity error a provider is skipped for a
 * short cooldown so users don't wait on it every time.
 *
 * Keys come from the server environment (.env.local locally, the host's
 * settings in production): DEEPSEEK_API_KEY, GEMINI_API_KEY, GROQ_API_KEY. Never VITE_*.
 */
import type { AiMessage, AiProvider, AiToolCall, AgentToolName, JsonSchema } from '@social/api/ai-protocol'

export interface CompletionRequest {
  system: string
  messages: AiMessage[]
  tools?: readonly { name: string; description: string; parameters: JsonSchema }[]
  /** Ask for a JSON object reply. */
  json?: boolean
  /** Short label for the server log. */
  label: string
  /**
   * A Virral hub business: the call goes to the hub's /ai/run (which picks the provider and charges the
   * business's credits) and never to this server's own provider keys.
   */
  hub?: HubAiCall
}

/** The hub call's who and what (server/social/session.ts HubSession, plus the priced action). */
export interface HubAiCall {
  url: string
  secret: string
  userId: string
  businessId: string
  action: 'captions' | 'plan' | 'chat' | 'replies'
}

/** The hub refused or couldn't answer: its status and code are passed on to the browser. */
export class HubAiError extends Error {
  readonly status: number
  readonly code: string
  readonly retryAfter?: number
  constructor(status: number, code: string, message: string, retryAfter?: number) {
    super(message)
    this.status = status
    this.code = code
    this.retryAfter = retryAfter
  }
}

export interface Completion {
  text: string
  toolCalls: AiToolCall[]
  provider: AiProvider
}

export class AiUnavailableError extends Error {}

const env = (k: string) => process.env[k]?.trim() || undefined

const TIMEOUT_MS = 12_000
const COOLDOWN_MS = 2 * 60_000
const cooldownUntil: Partial<Record<AiProvider, number>> = {}

class ProviderError extends Error {
  /** Busy / rate limited / down / timed out: worth trying again later. */
  readonly capacity: boolean
  constructor(message: string, capacity: boolean) {
    super(message)
    this.capacity = capacity
  }
}

export async function complete(req: CompletionRequest): Promise<Completion> {
  if (req.hub) return viaHub(req, req.hub)
  const providers: { id: AiProvider; key: string | undefined; run: (r: CompletionRequest, key: string) => Promise<Omit<Completion, 'provider'>> }[] = [
    { id: 'deepseek', key: env('DEEPSEEK_API_KEY'), run: deepseek },
    { id: 'gemini', key: env('GEMINI_API_KEY'), run: gemini },
    { id: 'groq', key: env('GROQ_API_KEY'), run: groq },
  ]
  const usable = providers.filter((p) => p.key)
  if (!usable.length) throw new AiUnavailableError('AI is not set up: add DEEPSEEK_API_KEY, GEMINI_API_KEY or GROQ_API_KEY to the server’s settings and restart it.')

  // Providers in cooldown go last instead of being dropped, so there is always something to try.
  const now = Date.now()
  const ordered = [...usable.filter((p) => !(cooldownUntil[p.id]! > now)), ...usable.filter((p) => cooldownUntil[p.id]! > now)]

  const failures: string[] = []
  for (const p of ordered) {
    const started = Date.now()
    try {
      const out = await p.run(req, p.key!)
      console.log(`[ai] ${req.label} → ${p.id} ok in ${Date.now() - started}ms${failures.length ? ` (after: ${failures.join('; ')})` : ''}`)
      return { ...out, provider: p.id }
    } catch (e) {
      const err = e instanceof ProviderError ? e : new ProviderError(e instanceof Error ? e.message : String(e), true)
      if (err.capacity) cooldownUntil[p.id] = Date.now() + COOLDOWN_MS
      failures.push(`${p.id}: ${err.message}`)
      console.warn(`[ai] ${req.label} → ${p.id} failed in ${Date.now() - started}ms: ${err.message}`)
    }
  }
  throw new AiUnavailableError(`All AI providers failed. ${failures.join(' | ')}`)
}

// ── Virral hub (/ai/run) ──────────────────────────────────────────────────

/** The hub may try several providers before it answers. */
const HUB_TIMEOUT_MS = 60_000

/**
 * One call to the hub's /ai/run: exactly one request (one charge), no retry and no fallback to this
 * server's keys. Contract: main-hub-backend README "AI" and docs/connect-a-service.md step 3.
 */
async function viaHub(req: CompletionRequest, hub: HubAiCall): Promise<Completion> {
  const input: any[] = [{ role: 'system', content: req.system }]
  for (const m of req.messages) {
    if (m.role === 'user') input.push({ role: 'user', content: m.text })
    else if (m.role === 'assistant') {
      const msg: any = { role: 'assistant' }
      if (m.text) msg.content = m.text
      // Sent back exactly as the hub gave them (signature included), each answered right after by its tool message.
      if (m.toolCalls?.length) msg.toolCalls = m.toolCalls.map((c) => ({ id: c.id, name: c.name, arguments: c.args, ...(c.signature ? { signature: c.signature } : {}) }))
      input.push(msg)
    } else input.push({ role: 'tool', toolCallId: m.callId, content: JSON.stringify(m.result ?? null) })
  }
  const body: any = { businessId: hub.businessId, service: 'social', action: hub.action, input, output: req.json ? 'json' : 'text' }
  if (req.tools?.length) body.tools = req.tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }))

  const started = Date.now()
  let res: Response
  try {
    res = await fetch(`${hub.url}/ai/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-service-secret': hub.secret, 'x-user-id': hub.userId, 'idempotency-key': crypto.randomUUID() },
      body: JSON.stringify(body),
      // It carries the service secret: never follow a redirect.
      redirect: 'error',
      signal: AbortSignal.timeout(HUB_TIMEOUT_MS),
    })
  } catch (e) {
    console.warn(`[ai] ${req.label} → hub failed in ${Date.now() - started}ms: ${e instanceof Error ? e.message : e}`)
    throw new HubAiError(503, 'ai_unavailable', 'Virral AI is busy right now. Please try again in a moment.')
  }
  const data: any = await res.json().catch(() => null)
  if (!res.ok) {
    const code = typeof data?.code === 'string' ? data.code : 'ai_unavailable'
    console.warn(`[ai] ${req.label} → hub ${res.status} ${code} in ${Date.now() - started}ms`)
    throw new HubAiError(res.status, code, hubMessage(res.status, code), Number(data?.retryAfter) || undefined)
  }
  console.log(`[ai] ${req.label} → hub (${data?.provider ?? '?'}) ok in ${Date.now() - started}ms, ${data?.creditsCharged ?? 0} credit(s)`)
  const text = data?.type === 'json' ? JSON.stringify(data.data ?? null) : String(data?.text ?? '')
  const toolCalls: AiToolCall[] = Array.isArray(data?.toolCalls)
    ? data.toolCalls.map((c: any) => ({ id: String(c.id), name: c.name, args: typeof c.arguments === 'string' ? safeJson(c.arguments) : (c.arguments ?? {}), ...(c.signature ? { signature: c.signature } : {}) }))
    : []
  const provider = (['deepseek', 'gemini', 'groq'] as const).find((p) => p === data?.provider) ?? 'deepseek'
  return { text: text.trim(), toolCalls, provider }
}

function safeJson(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text) ?? {}
  } catch {
    return {}
  }
}

/** What the person reads for each hub answer (the hub's own wording stays in the server log). */
function hubMessage(status: number, code: string) {
  if (status === 402) return 'This business is out of credits. Add credits in Virral, then try again.'
  if (status === 429) return 'Virral AI is getting a lot of requests from this business. Please wait a minute and try again.'
  if (status === 403) return code === 'not_member' ? 'You’re not a member of this business.' : 'You can’t use AI for this business.'
  if (status === 401) return 'Please sign in again.'
  return 'Virral AI is busy right now. Please try again in a moment.'
}

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<any> {
  let res: Response
  try {
    res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (e) {
    const timeout = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')
    throw new ProviderError(timeout ? `timed out after ${TIMEOUT_MS / 1000}s` : `network error (${e instanceof Error ? e.message : e})`, true)
  }
  const text = await res.text()
  if (!res.ok) {
    let msg = text.slice(0, 200)
    try {
      msg = JSON.parse(text).error?.message ?? msg
    } catch {
      /* keep raw text */
    }
    throw new ProviderError(`${res.status} ${msg}`, res.status === 429 || res.status >= 500)
  }
  return JSON.parse(text)
}

let callSeq = 0
const newCallId = () => `call_${Date.now().toString(36)}_${(callSeq++).toString(36)}`

// ── Gemini ────────────────────────────────────────────────────────────────

/** Gemini 3 needs a signature on earlier function calls; this documented value is for calls made by another model. */
const FOREIGN_SIGNATURE = 'skip_thought_signature_validator'

async function gemini(req: CompletionRequest, key: string) {
  const model = env('GEMINI_MODEL') ?? 'gemini-flash-latest'
  const contents: any[] = []
  for (const m of req.messages) {
    if (m.role === 'user') contents.push({ role: 'user', parts: [{ text: m.text }] })
    else if (m.role === 'assistant') {
      const parts: any[] = []
      if (m.text) parts.push({ text: m.text })
      for (const c of m.toolCalls ?? []) parts.push({ functionCall: { name: c.name, args: c.args }, thoughtSignature: c.signature ?? FOREIGN_SIGNATURE })
      if (parts.length) contents.push({ role: 'model', parts })
    } else {
      const part = { functionResponse: { name: m.name, response: { result: m.result } } }
      const last = contents.at(-1)
      // All results for one turn go back together, in one user message.
      if (last?.role === 'user' && last.parts.every((x: any) => x.functionResponse)) last.parts.push(part)
      else contents.push({ role: 'user', parts: [part] })
    }
  }
  const body: any = {
    systemInstruction: { parts: [{ text: req.system }] },
    contents,
    generationConfig: req.json ? { responseMimeType: 'application/json' } : {},
  }
  if (req.tools?.length) {
    body.tools = [
      {
        functionDeclarations: req.tools.map((t) => ({
          name: t.name,
          description: t.description,
          ...(Object.keys(t.parameters.properties ?? {}).length ? { parameters: t.parameters } : {}),
        })),
      },
    ]
  }
  const data = await post(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { 'x-goog-api-key': key }, body)
  const cand = data.candidates?.[0]
  if (!cand?.content?.parts) throw new ProviderError(`no answer (${cand?.finishReason ?? data.promptFeedback?.blockReason ?? 'empty'})`, false)
  let text = ''
  const toolCalls: AiToolCall[] = []
  for (const p of cand.content.parts) {
    if (p.thought) continue
    if (typeof p.text === 'string') text += p.text
    if (p.functionCall) toolCalls.push({ id: p.functionCall.id ?? newCallId(), name: p.functionCall.name as AgentToolName, args: p.functionCall.args ?? {}, signature: p.thoughtSignature })
  }
  return { text: text.trim(), toolCalls }
}

// ── DeepSeek and Groq (OpenAI-compatible) ─────────────────────────────────

const deepseek = (req: CompletionRequest, key: string) =>
  openAiCompatible(req, key, `${env('DEEPSEEK_API_BASE') ?? 'https://api.deepseek.com'}/chat/completions`, env('DEEPSEEK_MODEL') ?? 'deepseek-chat')
const groq = (req: CompletionRequest, key: string) =>
  openAiCompatible(req, key, 'https://api.groq.com/openai/v1/chat/completions', env('GROQ_MODEL') ?? 'openai/gpt-oss-120b')

async function openAiCompatible(req: CompletionRequest, key: string, url: string, model: string) {
  const messages: any[] = [{ role: 'system', content: req.system }]
  for (const m of req.messages) {
    if (m.role === 'user') messages.push({ role: 'user', content: m.text })
    else if (m.role === 'assistant')
      messages.push({
        role: 'assistant',
        content: m.text || null,
        ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}),
      })
    else messages.push({ role: 'tool', tool_call_id: m.callId, content: JSON.stringify(m.result) })
  }
  const body: any = { model, messages }
  if (req.tools?.length) body.tools = req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }))
  if (req.json) body.response_format = { type: 'json_object' }
  const headers = { authorization: `Bearer ${key}` }
  let data: any
  try {
    data = await post(url, headers, body)
  } catch (e) {
    // A strict JSON mode sometimes rejects a good answer (Groq); ask again without it (the prompt still asks for JSON).
    if (!(req.json && e instanceof ProviderError && /generate JSON/i.test(e.message))) throw e
    delete body.response_format
    data = await post(url, headers, body)
  }
  const msg = data.choices?.[0]?.message
  if (!msg) throw new ProviderError('no answer', false)
  const toolCalls: AiToolCall[] = (msg.tool_calls ?? []).map((c: any) => {
    let args: Record<string, unknown> = {}
    try {
      args = JSON.parse(c.function.arguments || '{}')
    } catch {
      /* the agent loop reports bad arguments back to the model */
    }
    return { id: c.id ?? newCallId(), name: c.function.name, args }
  })
  return { text: (msg.content ?? '').trim(), toolCalls }
}
