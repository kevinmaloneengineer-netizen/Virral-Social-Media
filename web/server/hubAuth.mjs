// Virral hub mode: who is calling, and for which business, when the hub signs people in.
// Contract: main-hub-backend/docs/connect-a-service.md (steps 1 and 2).
//
// - The hub sends each new business to POST /internal/businesses with our service secret (checkSecret).
// - The front end sends `Authorization: Bearer <hub access token>` and `X-Business-Id: biz_…`. The token
//   says who it is (ES256, checked against the hub's public keys); the hub's members list says whether
//   that person may open this business, and with which role and name. Never let anyone in because the
//   hub is down: no answer from the hub is a 503.
import { createHash, timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";

export const BUSINESS_ID = /^biz_[\w-]{1,100}$/;
const HUB_TIMEOUT_MS = 5000;
/** How long one person's role in one business is remembered (the contract allows a minute at most). */
const MEMBER_CACHE_MS = 60_000;

export class HubAuthError extends Error {
  /** @param {number} status @param {string} code */
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const sha = (text) => createHash("sha256").update(String(text ?? "")).digest();

/**
 * @param {{ url: string, secret: string }} hub
 * @param {{ fetchFn?: typeof fetch, now?: () => number }} [opts]
 */
export function createHubAuth(hub, { fetchFn = fetch, now = Date.now } = {}) {
  const expected = sha(hub.secret);
  const jwks = createRemoteJWKSet(new URL(`${hub.url}/.well-known/jwks.json`), { timeoutDuration: HUB_TIMEOUT_MS });
  /** `${userId}|${businessId}` → { at, member } */
  const cache = new Map();

  /** The service secret the hub sends, compared in constant time. */
  const checkSecret = (value) => timingSafeEqual(sha(value), expected);

  /** The person in a hub access token (usr_…). Throws HubAuthError 401, or 503 when the hub's keys can't be read. */
  async function userOf(authorization) {
    const token = /^Bearer\s+(\S+)$/i.exec(authorization ?? "")?.[1];
    if (!token) throw new HubAuthError(401, "unauthenticated", "Please sign in again.");
    try {
      const { payload } = await jwtVerify(token, jwks, { algorithms: ["ES256"], issuer: "virral-hub", audience: "virral" });
      if (typeof payload.sub !== "string" || !payload.sub) throw new HubAuthError(401, "unauthenticated", "Please sign in again.");
      return payload.sub;
    } catch (e) {
      if (e instanceof HubAuthError) throw e;
      // jose names token problems ERR_JWT_* / ERR_JWS_* / ERR_JWKS_NO_MATCHING_KEY; anything else (timeout,
      // network, a broken key set) means we couldn't ask the hub.
      const code = e?.code ?? "";
      if (/^ERR_(JWT|JWS)_/.test(code) || code === "ERR_JWKS_NO_MATCHING_KEY" || code === "ERR_JOSE_NOT_SUPPORTED" || code === "ERR_JOSE_ALG_NOT_ALLOWED") {
        throw new HubAuthError(401, "unauthenticated", "Please sign in again.");
      }
      console.warn(`[hub] keys unavailable: ${e instanceof Error ? e.message : e}`);
      throw new HubAuthError(503, "hub_unavailable", "Sign-in can’t be checked right now. Please try again in a minute.");
    }
  }

  /** GET {HUB_URL}<pathname> with the user's own token. Throws HubAuthError 401/403/503. */
  async function hubGet(token, pathname, what) {
    let res;
    try {
      res = await fetchFn(`${hub.url}${pathname}`, {
        headers: { authorization: token, accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(HUB_TIMEOUT_MS),
      });
    } catch (e) {
      console.warn(`[hub] ${what} unavailable: ${e instanceof Error ? e.message : e}`);
      throw new HubAuthError(503, "hub_unavailable", "Your access can’t be checked right now. Please try again in a minute.");
    }
    if (res.status === 401) throw new HubAuthError(401, "unauthenticated", "Please sign in again.");
    if (res.status === 403 || res.status === 404) throw new HubAuthError(403, "not_member", "You’re not a member of this business.");
    if (!res.ok) throw new HubAuthError(503, "hub_unavailable", "Your access can’t be checked right now. Please try again in a minute.");
    const data = await res.json().catch(() => null);
    if (!data) throw new HubAuthError(503, "hub_unavailable", "Your access can’t be checked right now. Please try again in a minute.");
    return data;
  }

  /**
   * This person in this business: role and name from the members list, and the business's profile
   * (the hub owns name, time zone, phone, website, address). Both read together, kept together.
   */
  async function memberOf(token, userId, businessId) {
    const key = `${userId}|${businessId}`;
    const hit = cache.get(key);
    if (hit && now() - hit.at < MEMBER_CACHE_MS) return hit.member;
    const id = encodeURIComponent(businessId);
    const [list, one] = await Promise.all([hubGet(token, `/businesses/${id}/members`, `members of ${businessId}`), hubGet(token, `/businesses/${id}`, `business ${businessId}`)]);
    const member = Array.isArray(list?.members) ? list.members.find((m) => m?.userId === userId) : null;
    if (!member) throw new HubAuthError(403, "not_member", "You’re not a member of this business.");
    const role = ["owner", "manager", "staff"].includes(member.role) ? member.role : "staff";
    const entry = { role, name: typeof member.name === "string" ? member.name.slice(0, 80) : "", profile: profileOf(one?.business), ...permissionOf(one?.business?.permission) };
    if (cache.size > 5000) cache.clear();
    cache.set(key, { at: now(), member: entry });
    return entry;
  }

  /**
   * Who is calling and for which business: { userId, businessId, role, name, profile, social, blockedTools }.
   * @param {{ headers: Record<string, string | string[] | undefined> }} req
   */
  async function identify(req) {
    const authorization = String(req.headers.authorization ?? "");
    const userId = await userOf(authorization);
    const businessId = String(req.headers["x-business-id"] ?? "").trim();
    if (!BUSINESS_ID.test(businessId)) throw new HubAuthError(400, "invalid_request", "Choose a business first.");
    const member = await memberOf(authorization, userId, businessId);
    // The owner turned Social off for this person (the hub's per-person permission).
    if (!member.social) throw new HubAuthError(403, "forbidden", "You don’t have access to AI Social Media in this business. Ask the owner.");
    return { userId, businessId, ...member };
  }

  return { checkSecret, identify };
}

/**
 * CORS for the hub's front end: only the listed origins, no cookies, the headers hub mode needs.
 * Answers the preflight itself.
 * @param {string[]} origins
 */
export function hubCors(origins) {
  const allowed = new Set(origins);
  return (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowed.has(origin)) {
      res.set({
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Business-Id",
        "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
        "Access-Control-Max-Age": "600",
      });
    }
    res.vary("Origin");
    if (req.method === "OPTIONS") return res.status(origin && allowed.has(origin) ? 204 : 403).end();
    next();
  };
}

/**
 * What the owner lets this person use (the hub's `business.permission`): `social` false refuses every
 * request; `blockedTools` holds Social's tool ids from "social.<tool>" entries (e.g. "reels"). A hub that
 * sends no permission (an older hub) allows everything. blockedTools is kept for the tools: none of them
 * is reachable with a hub sign-in yet, so nothing checks it today.
 */
function permissionOf(p) {
  if (!p || typeof p !== "object") return { social: true, blockedTools: [] };
  const blocked = Array.isArray(p.blockedTools) ? p.blockedTools : [];
  return {
    social: p.services?.social !== false,
    blockedTools: blocked.filter((t) => typeof t === "string" && t.startsWith("social.")).map((t) => t.slice(7)).slice(0, 200),
  };
}

/** The parts of the hub's business that Social keeps a copy of; null when the hub didn't send one. */
function profileOf(b) {
  if (!b || typeof b !== "object") return null;
  const text = (v, max) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
  return {
    name: text(b.name, 120) ?? "",
    timezone: typeof b.timezone === "string" ? validZone(b.timezone) : null,
    phone: text(b.phone, 40),
    website: text(b.website, 300),
    address: text(b.address, 300),
  };
}

/** The business the hub sends (step 1), checked. Returns null when something is missing or malformed. */
export function readBusiness(body) {
  const { businessId, name, type, timezone, ownerUserId, ownerName } = body ?? {};
  if (![businessId, name, type, timezone, ownerUserId].every((v) => typeof v === "string")) return null;
  if (!BUSINESS_ID.test(businessId) || !/^usr_[\w-]{1,100}$/.test(ownerUserId) || !name.trim()) return null;
  // ownerName is for display only and may be missing or empty: the owner is then shown as "Owner".
  const owner = typeof ownerName === "string" ? ownerName.trim().slice(0, 80) : "";
  return { businessId, name: name.trim().slice(0, 120), type, timezone: validZone(timezone), ownerUserId, ownerName: owner };
}

function validZone(tz) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}
