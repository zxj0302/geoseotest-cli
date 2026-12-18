import { readFileSync } from "node:fs";

export const DEFAULT_ORIGIN = "https://geoseotest.com";
export const VERSION = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;

const EXPLICIT_SCHEME_OR_URI_RE =
  /^(?:[a-z][a-z0-9+.-]*:\/\/|(?:javascript|data|vbscript|file|mailto|tel):)/i;

export function resolveOrigin(origin) {
  const fromArg = typeof origin === "string" ? origin.trim() : "";
  const fromEnv =
    typeof process.env.GEOSEOTEST_ORIGIN === "string" ? process.env.GEOSEOTEST_ORIGIN.trim() : "";
  const raw = fromArg || fromEnv || DEFAULT_ORIGIN;
  const candidate = EXPLICIT_SCHEME_OR_URI_RE.test(raw) ? raw : `https://${raw}`;
  const parsed = new URL(candidate);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported origin protocol: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("Origin URL must not include embedded credentials.");
  }
  return parsed.origin.replace(/\/+$/, "");
}

export function normalizeUrl(input) {
  if (typeof input !== "string") {
    throw new Error("Target URL must be a non-empty string.");
  }
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("Target URL cannot be empty.");
  }
  const withScheme = EXPLICIT_SCHEME_OR_URI_RE.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  const parsed = new URL(withScheme);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported URL protocol: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("Target URL must not include embedded credentials.");
  }
  return parsed.toString();
}

export function hasAiSearchWafBlock(probeSummary) {
  if (!probeSummary || typeof probeSummary !== "object") return false;
  const probes = Array.isArray(probeSummary.probes) ? probeSummary.probes : [];
  if (probes.length > 0) {
    return probes.some(
      (p) =>
        p.category === "ai-search" &&
        (Boolean(p.wafBlocked) || p.discrepancy === "waf-blocked-despite-robots-allow"),
    );
  }
  return Number(probeSummary.wafMismatchCount ?? 0) > 0;
}

async function postJson(path, body, options = {}) {
  const baseOrigin = resolveOrigin(options.origin);
  const endpoint = `${baseOrigin}${path}`;
  const timeoutMs = options.timeoutMs ?? 45_000;

  let res;
  try {
    res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "user-agent": `geoseotest-cli/${VERSION} (+https://github.com/zxj0302/geoseotest-cli)`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`Request to ${endpoint} failed: ${reason}`);
  }

  const rawText = await res.text();
  let parsed = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
  }

  if (res.status === 429) {
    const retryAfter = res.headers.get("retry-after");
    const retryHint = retryAfter ? ` Retry after ${retryAfter}s.` : "";
    const serverMsg =
      (parsed && (parsed.error || parsed.message)) ||
      "Rate limit exceeded (public API allows 10 POST requests/min per IP).";
    throw new Error(`HTTP 429 from ${endpoint}: ${serverMsg}${retryHint}`);
  }

  if (!res.ok) {
    const serverMsg =
      (parsed && (parsed.error || parsed.message)) ||
      rawText.slice(0, 240) ||
      res.statusText;
    const detailsText =
      parsed && parsed.details !== undefined
        ? ` (${typeof parsed.details === "string" ? parsed.details : JSON.stringify(parsed.details)})`
        : "";
    throw new Error(`HTTP ${res.status} from ${endpoint}: ${serverMsg}${detailsText}`);
  }

  if (!parsed || typeof parsed !== "object") {
    throw new Error(`Unexpected non-JSON response from ${endpoint}`);
  }

  return parsed;
}

export async function runAudit({ url, fresh = true, save = false, origin, timeoutMs } = {}) {
  const targetUrl = normalizeUrl(url);
  return postJson(
    "/api/audit",
    { url: targetUrl, fresh: Boolean(fresh), save: Boolean(save) },
    { origin, timeoutMs },
  );
}

export async function runAiBotCheck({ url, origin, timeoutMs } = {}) {
  const targetUrl = normalizeUrl(url);
  return postJson(
    "/api/tools/robots-txt",
    { action: "analyze", url: targetUrl },
    { origin, timeoutMs },
  );
}

export async function runLlmsTxtCheck({ url, origin, timeoutMs } = {}) {
  const targetUrl = normalizeUrl(url);
  return postJson(
    "/api/tools/llms-txt",
    { action: "validate", url: targetUrl },
    { origin, timeoutMs },
  );
}

export async function runCompare({ urlA, urlB, save = false, origin, timeoutMs } = {}) {
  const normA = normalizeUrl(urlA);
  const normB = normalizeUrl(urlB);
  return postJson(
    "/api/compare",
    { urlA: normA, urlB: normB, save: Boolean(save) },
    { origin, timeoutMs },
  );
}
