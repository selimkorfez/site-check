import { runChecks, CATEGORY_INFO, blocksEverything, jsonLdTypes } from "./checks.js";
import { safeFetch, normaliseUrl, CheckError, isPublicAddress, USER_AGENT } from "./fetch.js";
import type { Category, CategoryId, CheckOptions, Finding, PageSpeed, Report } from "./types.js";

export * from "./types.js";
export { CheckError, normaliseUrl, isPublicAddress, blocksEverything, jsonLdTypes, CATEGORY_INFO, USER_AGENT };

export const VERSION = "1.0.1";
const TOOL = { name: "Korfez Site Check", version: VERSION, url: "https://www.korfezstudio.dev/check" };

const VALUE = { pass: 1, warn: 0.5, fail: 0, info: 0 } as const;

export function scoreCategories(findings: Finding[]): { categories: Category[]; score: number } {
  const ids = Object.keys(CATEGORY_INFO) as CategoryId[];
  const categories: Category[] = ids.map((id) => {
    const scored = findings.filter((x) => x.category === id && x.status !== "info");
    const total = scored.reduce((s, x) => s + x.weight, 0);
    const got = scored.reduce((s, x) => s + x.weight * VALUE[x.status], 0);
    return {
      id,
      name: CATEGORY_INFO[id].name,
      blurb: CATEGORY_INFO[id].blurb,
      score: total ? Math.round((100 * got) / total) : null,
    };
  });
  let w = 0, s = 0;
  for (const c of categories) {
    if (c.score === null) continue;
    w += CATEGORY_INFO[c.id].weight;
    s += CATEGORY_INFO[c.id].weight * c.score;
  }
  return { categories, score: w ? Math.round(s / w) : 0 };
}

export function gradeFor(score: number): string {
  return score >= 90 ? "Great" : score >= 75 ? "Good" : score >= 50 ? "Needs work" : "Poor";
}

/** Order: fails first (by weight), then warnings, then passes. */
export function sortFindings(findings: Finding[]): Finding[] {
  const rank = { fail: 0, warn: 1, info: 2, pass: 3 } as const;
  return [...findings].sort((a, b) => rank[a.status] - rank[b.status] || b.weight - a.weight);
}

async function quiet<T>(p: Promise<T>): Promise<T | null> {
  try { return await p; } catch { return null; }
}

export async function checkSite(input: string, opts: CheckOptions = {}): Promise<Report> {
  const requested = normaliseUrl(input);
  const fo = { allowPrivate: opts.allowPrivate, timeoutMs: opts.timeoutMs ?? 15000, fetchImpl: opts.fetchImpl };

  let page: Awaited<ReturnType<typeof safeFetch>>;
  try {
    page = await safeFetch(requested, fo);
  } catch (e) {
    // If https failed and the user didn't type a scheme, try plain http once.
    if (e instanceof CheckError && ["network", "timeout"].includes(e.code) &&
        requested.protocol === "https:" && !/^https:\/\//i.test(input.trim())) {
      const alt = new URL(requested.href.replace(/^https:/, "http:"));
      page = await safeFetch(alt, fo);
    } else throw e;
  }

  // A busy or protected site may answer 429/503. Try once more after a short pause.
  if (page.status === 429 || page.status === 503) {
    await new Promise((r) => setTimeout(r, opts.retryDelayMs ?? 2000));
    page = await safeFetch(page.url, fo);
  }
  // Never score an error page: everything on it would be wrong.
  if (page.status >= 400) throw errorFor(page.status, page.headers, page.html);

  const origin = page.url.origin;
  const side = { ...fo, timeoutMs: 6000, anyType: true, maxBytes: 512 * 1024 };
  const [robots, sitemap, httpVersion, psi] = await Promise.all([
    quiet(safeFetch(new URL("/robots.txt", origin), side)),
    quiet(safeFetch(new URL("/sitemap.xml", origin), { ...side, method: "HEAD" as const })),
    page.url.protocol === "https:"
      ? quiet(safeFetch(new URL(page.url.href.replace(/^https:/, "http:")), { ...side, method: "HEAD" as const }))
      : Promise.resolve(null),
    opts.pageSpeedKey ? quiet(pageSpeed(page.url.href, opts.pageSpeedKey)) : Promise.resolve(null),
  ]);

  const robotsTxt = robots && robots.status === 200 && !/<html/i.test(robots.html) ? robots.html : null;
  const sitemapInRobots = !!robotsTxt && /^\s*sitemap\s*:/im.test(robotsTxt);
  const sitemapFound = sitemapInRobots
    ? true
    : sitemap
      ? sitemap.status === 200 && /sitemap/i.test(sitemap.url.pathname)
      : null;
  const httpRedirectsToHttps = httpVersion ? httpVersion.url.protocol === "https:" : null;

  const findings = runChecks({
    url: page.url,
    status: page.status,
    headers: page.headers,
    html: page.html,
    bytes: page.bytes,
    responseMs: page.responseMs,
    redirects: page.redirects,
    robotsTxt,
    sitemapFound,
    httpRedirectsToHttps,
    now: opts.now ?? new Date(),
  });

  if (psi) findings.push(...psiFindings(psi));

  const { categories, score } = scoreCategories(findings);
  return {
    tool: TOOL,
    checkedAt: (opts.now ?? new Date()).toISOString(),
    requestedUrl: requested.href,
    finalUrl: page.url.href,
    score,
    grade: gradeFor(score),
    categories,
    findings: sortFindings(findings),
    pageSpeed: psi ?? undefined,
    timings: { responseMs: page.responseMs, htmlKb: Math.round(page.bytes / 1024) },
  };
}

/** Explain why we couldn't read the page instead of scoring an error page. */
export function errorFor(status: number, headers: Headers, html: string): CheckError {
  const h = (n: string) => (headers.get(n) || "").toLowerCase();
  const challenged =
    !!h("x-vercel-mitigated") || !!h("cf-mitigated") ||
    /just a moment|attention required|checking your browser|cf-chl|captcha|vercel security checkpoint|ddos protection/i.test(html.slice(0, 20000));
  if (challenged || status === 429 || status === 403 || status === 401) {
    return new CheckError(
      `This website blocked our check (error ${status}), so we can't see the real page. ` +
      "It probably has bot protection or a firewall switched on. Real visitors and Google are normally let through, " +
      "but it's worth checking your hosting's firewall settings if you didn't expect this.",
      "blocked",
    );
  }
  if (status === 404 || status === 410) {
    return new CheckError(`That page doesn't exist (error ${status}). Check the address is right and the page is published.`, "http");
  }
  return new CheckError(`The website returned an error (${status}), so there's nothing to check right now. Try again in a few minutes.`, "http");
}

/** Google PageSpeed Insights (real Lighthouse run on Google's servers). */
export async function pageSpeed(url: string, key: string): Promise<PageSpeed> {
  const api = new URL("https://www.googleapis.com/pagespeedonline/v5/runPagespeed");
  api.searchParams.set("url", url);
  api.searchParams.set("strategy", "mobile");
  for (const c of ["performance", "accessibility", "seo", "best-practices"]) api.searchParams.append("category", c);
  api.searchParams.set("key", key);
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 60000);
  try {
    const res = await fetch(api, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`PageSpeed API ${res.status}`);
    const j: any = await res.json();
    const cats = j?.lighthouseResult?.categories ?? {};
    const audits = j?.lighthouseResult?.audits ?? {};
    const pct = (c: any) => (typeof c?.score === "number" ? Math.round(c.score * 100) : null);
    return {
      strategy: "mobile",
      performance: pct(cats.performance),
      accessibility: pct(cats.accessibility),
      seo: pct(cats.seo),
      bestPractices: pct(cats["best-practices"]),
      lcpSeconds: typeof audits["largest-contentful-paint"]?.numericValue === "number"
        ? Math.round(audits["largest-contentful-paint"].numericValue / 100) / 10 : null,
      cls: typeof audits["cumulative-layout-shift"]?.numericValue === "number"
        ? Math.round(audits["cumulative-layout-shift"].numericValue * 100) / 100 : null,
    };
  } finally {
    clearTimeout(t);
  }
}

function psiFindings(p: PageSpeed): Finding[] {
  const out: Finding[] = [];
  if (p.performance !== null) {
    const st = p.performance >= 90 ? "pass" : p.performance >= 50 ? "warn" : "fail";
    out.push({
      id: "speed.lighthouse", category: "speed", status: st, weight: 3,
      title: `Google's mobile speed score: ${p.performance}/100`,
      why: "This is the score Google's own speed test gives your page on a mid-range phone.",
      fix: st === "pass" ? "" : "Compress and resize images, remove unused plugins and scripts, and use a fast host. Over 90 is the target.",
      detail: [p.lcpSeconds !== null && `Main content shows after ${p.lcpSeconds}s (target under 2.5s)`, p.cls !== null && `Layout shift ${p.cls} (target under 0.1)`].filter(Boolean).join("\n") || undefined,
    });
  }
  return out;
}
