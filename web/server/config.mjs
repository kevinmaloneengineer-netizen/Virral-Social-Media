import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const WEB_ROOT = path.resolve(here, "..");

/** Load deploy/.env (or ENV_FILE) for local dev; real env vars win. */
function loadEnvFile() {
  const file = process.env.ENV_FILE ?? path.resolve(WEB_ROOT, "../deploy/.env");
  if (!existsSync(file)) return;
  const before = { ...process.env };
  process.loadEnvFile(file);
  // loadEnvFile overwrites; restore anything already set by the real environment.
  for (const [k, v] of Object.entries(before)) process.env[k] = v;
}

function int(name, fallback, min, max) {
  const n = Number.parseInt(process.env[name] ?? "", 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function loadConfig() {
  loadEnvFile();
  const env = process.env;
  const mock = env.GOCLAW_MOCK === "1";
  const config = {
    port: int("PORT", 3000, 1, 65535),
    host: env.HOST ?? "127.0.0.1",
    store: env.STORE ?? (env.FIREBASE_PROJECT_ID || env.FIRESTORE_EMULATOR_HOST ? "firestore" : ""),
    firebase: {
      projectId: env.FIREBASE_PROJECT_ID || env.GCLOUD_PROJECT || "demo-skipli",
      serviceAccount: env.FIREBASE_SERVICE_ACCOUNT || "",
      databaseId: env.FIRESTORE_DATABASE_ID || "",
      prefix: env.FIRESTORE_PREFIX ?? "content_",
    },
    appPassword: env.APP_PASSWORD ?? "",
    accounts: env.ACCOUNTS === "1", // one login per customer (server/accounts.mjs)
    signup: env.SIGNUP === "1", // with ACCOUNTS=1: customers sign up themselves and buy credits (server/billing.mjs)
    signupPerIp: int("SIGNUP_PER_IP", 0, 0, 1000), // accounts one IP address may create (0 = no cap, the default)
    trustProxy: /^\d+$/.test(env.TRUST_PROXY ?? "") ? Number(env.TRUST_PROXY) : env.TRUST_PROXY || 0, // hops of reverse proxy in front
    goclaw: {
      url: (env.GOCLAW_URL ?? "http://localhost:18790").replace(/\/+$/, ""),
      token: env.GOCLAW_GATEWAY_TOKEN ?? "",
      userId: env.GOCLAW_USER_ID || "system",
      mock,
      // Mock delay lets the UI be tested with realistic queued/running states.
      mockDelayMs: int("GOCLAW_MOCK_DELAY_MS", 4000, 0, 600_000),
    },
    facebook: {
      apifyToken: env.APIFY_TOKEN || "",
      actor: env.APIFY_FB_REELS_ACTOR || "apify~facebook-reels-scraper",
      cacheHours: int("REEL_LIST_CACHE_HOURS", 6, 0, 168),
    },
    agents: {
      scout: env.AGENT_SCOUT || "content-scout",
      writer: env.AGENT_WRITER || "content-writer",
    },
    video: {
      dataDir: env.DATA_DIR || path.join(WEB_ROOT, ".data"),
      timeoutMs: int("VIDEO_TIMEOUT_MIN", 90, 5, 360) * 60_000,
      mock,
    },
    jobs: {
      concurrency: int("JOB_CONCURRENCY", 1, 1, 8),
      // Parallel lanes: quick writing jobs, scans (one Chrome / Apify), GPU jobs (one worker).
      lanes: { light: int("LIGHT_JOB_CONCURRENCY", 3, 1, 8), scan: int("JOB_CONCURRENCY", 1, 1, 8), gpu: 1 },
      timeoutMs: int("JOB_TIMEOUT_MIN", 20, 1, 120) * 60_000,
    },
    // Virral hub mode (server/hubAuth.mjs): on only when both are set; see hubConfig.
    hub: hubConfig(env),
  };
  if (config.store !== "firestore" && config.store !== "memory") {
    throw new Error("Set FIREBASE_PROJECT_ID (Firestore) or STORE=memory (demo, data lost on restart).");
  }
  if (!mock && !config.goclaw.token) {
    throw new Error("GOCLAW_GATEWAY_TOKEN is not set (deploy/.env or env). Use GOCLAW_MOCK=1 to run without GoClaw.");
  }
  return config;
}

/**
 * Virral hub mode: the hub signs people in and owns businesses (server/hubAuth.mjs). Off with neither
 * HUB_URL nor HUB_SERVICE_SECRET (the app behaves as before); with only one of them the server refuses
 * to start, so a half-made setup is never live.
 */
export function hubConfig(env) {
  const url = (env.HUB_URL ?? "").trim().replace(/\/+$/, "");
  const secret = (env.HUB_SERVICE_SECRET ?? "").trim();
  if (!url && !secret) return null;
  if (!url || !secret) throw new Error("Set both HUB_URL and HUB_SERVICE_SECRET for Virral hub mode, or neither.");
  if (secret.length < 32) throw new Error("HUB_SERVICE_SECRET must be at least 32 characters.");
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("HUB_URL must be an https address.");
  }
  // The service secret goes to the hub with every AI call: https, except on this machine.
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  if (parsed.protocol !== "https:" && !(local && parsed.protocol === "http:")) throw new Error("HUB_URL must be an https address (http only for localhost).");
  const origins = (env.HUB_CORS_ORIGINS ?? "").split(",").map((o) => o.trim().replace(/\/+$/, "")).filter(Boolean);
  return { url, secret, origins };
}
