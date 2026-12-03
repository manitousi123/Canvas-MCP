const BASE_URL = (process.env.QUERCUS_BASE_URL ?? "https://q.utoronto.ca/api/v1").replace(/\/+$/, "");
const BASE_ORIGIN = new URL(BASE_URL).origin;
const TOKEN = process.env.QUERCUS_API_TOKEN;

/** The Quercus web origin, e.g. https://q.utoronto.ca. */
export const quercusOrigin = BASE_ORIGIN;

if (!TOKEN) {
  throw new Error(
    "QUERCUS_API_TOKEN is not set. Generate a token at https://q.utoronto.ca/profile/settings " +
      "(Approved Integrations > New Access Token) and set it in your environment."
  );
}

export interface CanvasRequestOptions {
  params?: Record<string, string | number | string[] | undefined>;
  maxPages?: number;
}

/** A list result. `truncated` is true when more pages existed than maxPages allowed. */
export interface CanvasList<T> {
  items: T[];
  truncated: boolean;
}

function buildQuery(params: CanvasRequestOptions["params"]): string {
  if (!params) return "";
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const v of value) search.append(`${key}[]`, v);
    } else {
      search.append(key, String(value));
    }
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}

/** Returns the rel="next" URL, but only if it points at the same Canvas host, so the token is never sent elsewhere. */
function parseNextLink(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(",")) {
    const match = part.match(/<([^>]+)>;\s*rel="next"/);
    if (match) {
      try {
        return new URL(match[1]).origin === BASE_ORIGIN ? match[1] : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Retry / rate limiting
// ---------------------------------------------------------------------------

const MAX_RETRIES = 4;
const MAX_BACKOFF_MS = 30_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Milliseconds to wait before retry number `attempt` (0-based). Honours Retry-After when present. */
function backoffMs(res: Response | null, attempt: number): number {
  const retryAfter = res?.headers.get("Retry-After");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds)) return Math.min(seconds * 1000, MAX_BACKOFF_MS);
    const date = Date.parse(retryAfter);
    if (!Number.isNaN(date)) return Math.min(Math.max(date - Date.now(), 0), MAX_BACKOFF_MS);
  }
  const base = 1000 * 2 ** attempt;
  return Math.min(base + Math.random() * 500, MAX_BACKOFF_MS);
}

/**
 * Canvas signals throttling with "403 Forbidden (Rate Limit Exceeded)"; some deployments use 429.
 * 5xx responses are treated as transient too.
 */
async function isRetryable(res: Response): Promise<boolean> {
  if (res.status === 429 || res.status >= 500) return true;
  if (res.status === 403) {
    const body = await res.clone().text().catch(() => "");
    return /rate limit exceeded/i.test(body);
  }
  return false;
}

/** fetch() with retry on throttling, transient server errors and network failures. */
async function fetchWithRetry(url: string, init: RequestInit): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, init);
    } catch (err) {
      if (attempt >= MAX_RETRIES) throw err;
      await sleep(backoffMs(null, attempt));
      continue;
    }
    if (attempt < MAX_RETRIES && (await isRetryable(res))) {
      await res.body?.cancel().catch(() => {});
      await sleep(backoffMs(res, attempt));
      continue;
    }
    return res;
  }
}

/** Strips the query string, which for file downloads holds a per-file `verifier` secret. */
function redactUrl(url: string): string {
  try {
    const u = new URL(url);
    return u.search ? `${u.origin}${u.pathname}?…` : url;
  } catch {
    return url;
  }
}

/** A non-2xx response from Quercus. `status` lets tools explain common cases (e.g. a hidden tab → 403). */
export class CanvasApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** True when Quercus rejected the access token itself (expired, deleted or wrong), not one request. */
    readonly tokenRejected = false
  ) {
    super(message);
    this.name = "CanvasApiError";
  }
}

/** The first `errors[].message` of a Canvas error body, if it has one. */
function canvasErrorMessage(body: string): string | undefined {
  try {
    const msg = (JSON.parse(body) as { errors?: { message?: unknown }[] }).errors?.[0]?.message;
    return typeof msg === "string" ? msg : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Canvas answers 401 both for a bad token ("Invalid access token.") and for an action the user may not do
 * ("user not authorized to perform that action", e.g. a hidden Files tab). Only the first is a token problem.
 */
export function isTokenRejection(status: number, body: string): boolean {
  return status === 401 && /access[ _]token|token (has )?expired/i.test(canvasErrorMessage(body) ?? body);
}

/**
 * The message for a rejected token. It tells Claude that only the user can fix this, because without it Claude
 * tried the built-in browser (stuck at the U of T sign-in) and the user's Google Drive instead.
 */
export function tokenRejectedMessage(detail: string): string {
  return (
    `The Quercus access token was rejected: it has expired, been deleted, or is wrong (Quercus said: "${detail}"). ` +
    "No Quercus data can be read until the user replaces it, and only the user can do that: in Quercus, go to " +
    "Account → Settings → Approved Integrations → New Access Token, put the new token in QUERCUS_API_TOKEN in " +
    "the Claude config (never in the chat), then fully quit and reopen Claude. Tell the user this now. Don't look " +
    "for the course material in a browser (it needs the user's U of T sign-in) or in other sources instead."
  );
}

async function apiError(res: Response, url: string): Promise<CanvasApiError> {
  const body = await res.text().catch(() => "");
  // Only Quercus itself judges the token; a storage-host error is about its own signed URL.
  if (new URL(url).origin === BASE_ORIGIN && isTokenRejection(res.status, body)) {
    const detail = canvasErrorMessage(body) ?? (body.slice(0, 200) || res.statusText);
    return new CanvasApiError(res.status, tokenRejectedMessage(detail), true);
  }
  return new CanvasApiError(
    res.status,
    `Quercus API error ${res.status} ${res.statusText} for ${redactUrl(url)}: ${body.slice(0, 500)}`
  );
}

/** Authenticated GET against the Canvas API host. */
async function apiGet(url: string): Promise<Response> {
  const res = await fetchWithRetry(url, { headers: { Authorization: `Bearer ${TOKEN}` } });
  if (!res.ok) throw await apiError(res, url);
  return res;
}

// ---------------------------------------------------------------------------
// JSON API
// ---------------------------------------------------------------------------

/** Calls the Canvas/Quercus REST API, following pagination up to maxPages (default 10). */
export async function canvasGet<T = unknown>(path: string, options: CanvasRequestOptions = {}): Promise<CanvasList<T>> {
  const maxPages = options.maxPages ?? 10;
  let url = `${BASE_URL}${path}${buildQuery(options.params)}`;
  const items: T[] = [];
  let page = 0;

  while (url && page < maxPages) {
    const res = await apiGet(url);
    const data = (await res.json()) as T | T[];
    if (Array.isArray(data)) items.push(...data);
    else items.push(data);

    url = parseNextLink(res.headers.get("Link")) ?? "";
    page++;
  }

  return { items, truncated: url !== "" };
}

export async function canvasGetOne<T = unknown>(path: string, options: CanvasRequestOptions = {}): Promise<T> {
  const url = `${BASE_URL}${path}${buildQuery(options.params)}`;
  const res = await apiGet(url);
  return (await res.json()) as T;
}

// ---------------------------------------------------------------------------
// File download
// ---------------------------------------------------------------------------

const MAX_REDIRECTS = 5;

/**
 * Downloads a file from the `url` field of a Canvas file object.
 *
 * Redirects are followed by hand so the API token is only ever sent to the Quercus host.
 * Canvas redirects downloads to a storage host (S3 / inscloudgate); those hops get no
 * Authorization header, since the signed URL carries its own credentials.
 */
export async function downloadFile(fileUrl: string, maxBytes: number): Promise<Uint8Array> {
  let url = fileUrl;
  if (new URL(url).origin !== BASE_ORIGIN) {
    throw new Error(`Refusing to download from ${redactUrl(url)}: not on ${BASE_ORIGIN}.`);
  }

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const target = new URL(url);
    const sameOrigin = target.origin === BASE_ORIGIN;
    const headers: Record<string, string> = sameOrigin ? { Authorization: `Bearer ${TOKEN}` } : {};
    const res = await fetchWithRetry(url, { headers, redirect: "manual" });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("Location");
      await res.body?.cancel().catch(() => {});
      if (!location) throw new Error(`Redirect without Location from ${redactUrl(url)}`);
      const next = new URL(location, url);
      if (target.protocol === "https:" && next.protocol !== "https:") {
        throw new Error(`Refusing redirect from HTTPS to ${next.protocol} (${redactUrl(next.href)})`);
      }
      url = next.href;
      continue;
    }

    if (!res.ok) throw await apiError(res, url);
    return readLimited(res, maxBytes);
  }

  throw new Error(`Too many redirects while downloading ${redactUrl(fileUrl)}`);
}

async function readLimited(res: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get("Content-Length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`File is ${(declared / 1e6).toFixed(1)} MB, over the ${(maxBytes / 1e6).toFixed(0)} MB limit.`);
  }
  if (!res.body) return new Uint8Array(await res.arrayBuffer());

  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error(`File is over the ${(maxBytes / 1e6).toFixed(0)} MB limit.`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}
