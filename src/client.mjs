export const DEFAULT_ORIGIN = "https://geoseotest.com";
export const VERSION = "1.0.3";

export function resolveOrigin(origin) {
  const fromArg = typeof origin === "string" ? origin.trim() : "";
  const fromEnv =
    typeof process.env.GEOSEOTEST_ORIGIN === "string" ? process.env.GEOSEOTEST_ORIGIN.trim() : "";
  const raw = fromArg || fromEnv || DEFAULT_ORIGIN;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw);
  const candidate = hasScheme ? raw : `https://${raw}`;
  const parsed = new URL(candidate);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported origin protocol: ${parsed.protocol}`);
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
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  const parsed = new URL(withScheme);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported URL protocol: ${parsed.protocol}`);
  }
  return parsed.toString();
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
