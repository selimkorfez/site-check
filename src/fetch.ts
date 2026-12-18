import { lookup as dnsLookup } from "node:dns";
import ipaddr from "ipaddr.js";
import { Agent, fetch as undiciFetch } from "undici";

export const USER_AGENT =
  "KorfezSiteCheck/1.0 (+https://www.korfezstudio.dev/check)";

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB of HTML is already absurd
const MAX_REDIRECTS = 5;

export class CheckError extends Error {
  constructor(
    message: string,
    public code:
      | "bad_url"
      | "blocked_address"
      | "dns"
      | "timeout"
      | "too_big"
      | "http"
      | "blocked"
      | "not_html"
      | "network",
  ) {
    super(message);
  }
}

/** Only ordinary public internet addresses are allowed. */
export function isPublicAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return false;
  let ip = ipaddr.parse(address);
  if (ip.kind() === "ipv6" && (ip as ipaddr.IPv6).isIPv4MappedAddress()) {
    ip = (ip as ipaddr.IPv6).toIPv4Address();
  }
  return ip.range() === "unicast";
}

type LookupCb = (
  err: NodeJS.ErrnoException | null,
  address: string | { address: string; family: number }[],
  family?: number,
) => void;

/**
 * A DNS lookup that refuses private, loopback, link-local and other
 * non-public addresses. Used by the HTTP agent itself, so the check
 * happens at connect time and DNS-rebinding tricks don't get through.
 */
function guardedLookup(
  hostname: string,
  options: { all?: boolean; family?: number } | number,
  callback: LookupCb,
) {
  const opts = typeof options === "number" ? { family: options } : options;
  dnsLookup(hostname, { ...opts, all: true }, (err, addresses) => {
    if (err) return callback(err, opts.all ? [] : "", undefined);
    const list = addresses as { address: string; family: number }[];
    const bad = list.find((a) => !isPublicAddress(a.address));
    if (bad || list.length === 0) {
      const e = new Error(
        `Refusing to connect to non-public address ${bad?.address ?? "(none)"}`,
      ) as NodeJS.ErrnoException;
      e.code = "EBLOCKED";
      return callback(e, opts.all ? [] : "", undefined);
    }
    if (opts.all) return callback(null, list);
    callback(null, list[0].address, list[0].family);
  });
}

const publicAgent = new Agent({
  connect: { lookup: guardedLookup as any, timeout: 8000 },
  headersTimeout: 12000,
  bodyTimeout: 12000,
});
const openAgent = new Agent({
  connect: { timeout: 8000 },
  headersTimeout: 12000,
  bodyTimeout: 12000,
});

export function normaliseUrl(input: string): URL {
  let s = (input || "").trim();
  if (!s) throw new CheckError("Please enter a website address.", "bad_url");
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = "https://" + s;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new CheckError("That doesn't look like a website address.", "bad_url");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:")
    throw new CheckError("Only http and https addresses can be checked.", "bad_url");
  if (u.username || u.password)
    throw new CheckError("Addresses with a username or password can't be checked.", "bad_url");
  if (u.port && !["80", "443", ""].includes(u.port) && !process.env.SITE_CHECK_ANY_PORT) {
    // Non-standard ports are allowed only for local testing via allowPrivate,
    // which is checked by the caller.
  }
  u.hash = "";
  return u;
}

export interface FetchedPage {
  url: URL;
  status: number;
  headers: Headers;
  html: string;
  bytes: number;
  responseMs: number;
  redirects: URL[];
}

export interface FetchOpts {
  allowPrivate?: boolean;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  method?: "GET" | "HEAD";
  /** don't throw on non-HTML (used for robots.txt etc.) */
  anyType?: boolean;
  maxBytes?: number;
}

/** Fetch a URL, following redirects by hand so every hop is checked. */
export async function safeFetch(start: URL, opts: FetchOpts = {}): Promise<FetchedPage> {
  const timeoutMs = opts.timeoutMs ?? 15000;
  const maxBytes = opts.maxBytes ?? MAX_BYTES;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const redirects: URL[] = [];
  let url = start;
  const t0 = performance.now();
  try {
    for (let hop = 0; ; hop++) {
      if (!opts.allowPrivate) {
        if (url.port && url.port !== "80" && url.port !== "443")
          throw new CheckError("Only websites on the standard web ports can be checked.", "blocked_address");
        if (ipaddr.isValid(url.hostname.replace(/^\[|\]$/g, "")) &&
            !isPublicAddress(url.hostname.replace(/^\[|\]$/g, "")))
          throw new CheckError("That address is on a private network, so it can't be checked.", "blocked_address");
        if (/^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i.test(url.hostname))
          throw new CheckError("That address is on a private network, so it can't be checked.", "blocked_address");
      }
      let res: Response;
      try {
        const f = opts.fetchImpl ?? (undiciFetch as unknown as typeof fetch);
        const init: any = {
          method: opts.method ?? "GET",
          redirect: "manual",
          signal: ctrl.signal,
          headers: {
            "user-agent": USER_AGENT,
            accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
            "accept-language": "en-GB,en;q=0.8",
          },
        };
        if (!opts.fetchImpl) init.dispatcher = opts.allowPrivate ? openAgent : publicAgent;
        res = await f(url, init);
      } catch (e: any) {
        if (ctrl.signal.aborted) throw new CheckError("The website took too long to respond.", "timeout");
        const code = e?.cause?.code ?? e?.code;
        if (code === "EBLOCKED")
          throw new CheckError("That address is on a private network, so it can't be checked.", "blocked_address");
        if (code === "ENOTFOUND" || code === "EAI_AGAIN")
          throw new CheckError("We couldn't find that website. Check the address is spelled correctly.", "dns");
        throw new CheckError("We couldn't connect to that website.", "network");
      }
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        if (hop >= MAX_REDIRECTS)
          throw new CheckError("The website redirects too many times.", "http");
        await res.body?.cancel().catch(() => {});
        const next = new URL(res.headers.get("location")!, url);
        if (next.protocol !== "http:" && next.protocol !== "https:")
          throw new CheckError("The website redirects somewhere we can't follow.", "http");
        redirects.push(url);
        url = next;
        continue;
      }
      const responseMs = Math.round(performance.now() - t0);
      if (opts.method === "HEAD") {
        return { url, status: res.status, headers: res.headers, html: "", bytes: 0, responseMs, redirects };
      }
      const ct = res.headers.get("content-type") || "";
      if (!opts.anyType && res.ok && ct && !/html|xml/i.test(ct)) {
        await res.body?.cancel().catch(() => {});
        throw new CheckError("That address isn't a web page.", "not_html");
      }
      // Read the body with a size cap.
      const reader = res.body?.getReader();
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      if (reader) {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > maxBytes) {
            await reader.cancel().catch(() => {});
            if (opts.anyType) break;
            throw new CheckError("That page is too large to check.", "too_big");
          }
          chunks.push(value);
        }
      }
      const html = new TextDecoder("utf-8", { fatal: false }).decode(Buffer.concat(chunks));
      return { url, status: res.status, headers: res.headers, html, bytes, responseMs, redirects };
    }
  } catch (e: any) {
    if (e instanceof CheckError) throw e;
    if (ctrl.signal.aborted) throw new CheckError("The website took too long to respond.", "timeout");
    throw new CheckError("We couldn't load that website.", "network");
  } finally {
    clearTimeout(timer);
  }
}
