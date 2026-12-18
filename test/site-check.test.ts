import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { AddressInfo } from "node:net";
import { checkSite, CheckError, blocksEverything, isPublicAddress } from "../src/index.js";

const GOOD = `<!doctype html><html lang="en-GB"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Emergency Plumber in Leicester | Smith &amp; Sons</title>
<meta name="description" content="Fast, friendly plumbers covering Leicester and Leicestershire. Boilers, leaks and bathrooms, with fixed prices and same-day call-outs.">
<link rel="canonical" href="https://smith.example/">
<meta property="og:title" content="Smith &amp; Sons"><meta property="og:image" content="https://smith.example/og.jpg">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Plumber","name":"Smith & Sons"}</script>
<script src="/app.js" defer></script>
</head><body>
<header><a href="tel:+441162000000">0116 200 0000</a> <a href="/contact">Get a quote</a>
<button aria-label="Open menu"><svg></svg></button></header>
<h1>Plumbers in Leicester</h1>
<img src="/a.jpg" alt="New bathroom in Oadby" width="800" height="600">
<form action="/enquire"><label for="n">Name</label><input id="n" name="n"><label>Email <input type="email" name="e"></label><button>Send</button></form>
<footer>© 2026 Smith &amp; Sons Ltd · Registered in England and Wales No. 01234567 · 1 High St, Leicester LE1 1AA
<a href="/privacy">Privacy policy</a></footer>
</body></html>`;

const BAD = `<html><head>
<title>Home</title>
<meta name="robots" content="noindex">
<meta name="viewport" content="width=device-width, maximum-scale=1, user-scalable=no">
<script src="http://cdn.example/jquery.js"></script><script src="/a.js"></script><script src="/b.js"></script>
<script async src="https://www.googletagmanager.com/gtag/js?id=G-XXXX"></script>
<script>gtag('config','G-XXXX')</script>
</head><body>
<h1>Welcome</h1><h1>Our services</h1>
<p>Call us on 0116 200 0000</p>
<img src="/1.jpg"><img src="/2.jpg"><img src="/3.jpg"><img src="/4.jpg"><img src="/5.jpg">
<form><input placeholder="Your name"><input placeholder="Email"></form>
<a href="https://facebook.com/x"><i class="icon-fb"></i></a>
<footer>© 2019 Bob's Builders Ltd</footer>
</body></html>`;

let server: http.Server;
let base = "";
let flaky = 0;

before(async () => {
  server = http.createServer((req, res) => {
    const u = req.url || "/";
    if (u === "/good/" || u === "/good") { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(GOOD); }
    if (u === "/bad/" || u === "/bad") { res.writeHead(200, { "content-type": "text/html" }); return res.end(BAD); }
    if (u === "/hop1") { res.writeHead(301, { location: "/hop2" }); return res.end(); }
    if (u === "/hop2") { res.writeHead(302, { location: "/good/" }); return res.end(); }
    if (u === "/loop") { res.writeHead(302, { location: "/loop" }); return res.end(); }
    if (u === "/robots.txt") { res.writeHead(200, { "content-type": "text/plain" }); return res.end("User-agent: *\nAllow: /\nSitemap: /sitemap.xml\n"); }
    if (u === "/blocked") { res.writeHead(429, { "content-type": "text/html" }); return res.end("<h1>Too many requests</h1>"); }
    if (u === "/challenge") { res.writeHead(403, { "content-type": "text/html", "x-vercel-mitigated": "challenge" }); return res.end("<title>Vercel Security Checkpoint</title>"); }
    if (u === "/flaky") { flaky++; if (flaky === 1) { res.writeHead(429, { "content-type": "text/html" }); return res.end("slow down"); } res.writeHead(200, { "content-type": "text/html" }); return res.end(GOOD); }
    if (u === "/pdf") { res.writeHead(200, { "content-type": "application/pdf" }); return res.end("%PDF"); }
    res.writeHead(404, { "content-type": "text/html" }); res.end("<h1>Not found</h1>");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const now = new Date("2026-12-13T12:00:00Z");
const status = (r: Awaited<ReturnType<typeof checkSite>>, id: string) => r.findings.find((f) => f.id === id)?.status;

test("a well-built page scores well", async () => {
  const r = await checkSite(`${base}/good/`, { allowPrivate: true, now });
  for (const id of ["mobile.viewport", "mobile.tap-to-call", "google.title", "google.description", "google.h1",
    "google.indexable", "google.business-info", "google.share-preview", "google.canonical", "google.sitemap",
    "contact.phone", "contact.way-in", "contact.address", "legal.privacy", "legal.cookies",
    "legal.company-details", "access.lang", "access.alt", "access.labels", "access.names", "trust.fresh", "speed.blocking"]) {
    assert.equal(status(r, id), "pass", id);
  }
  assert.equal(status(r, "trust.https"), "fail"); // served over http in the test
  assert.ok(r.score >= 75, `score ${r.score}`);
});

test("a poorly built page gets the right warnings", async () => {
  const r = await checkSite(`${base}/bad/`, { allowPrivate: true, now });
  assert.equal(status(r, "google.indexable"), "fail");
  assert.equal(status(r, "google.h1"), "warn");
  assert.equal(status(r, "google.description"), "fail");
  assert.equal(status(r, "google.title"), "warn");
  assert.equal(status(r, "mobile.tap-to-call"), "fail");
  assert.equal(status(r, "legal.cookies"), "fail");
  assert.equal(status(r, "legal.privacy"), "fail");
  assert.equal(status(r, "legal.company-details"), "warn");
  assert.equal(status(r, "access.zoom"), "fail");
  assert.equal(status(r, "access.alt"), "fail");
  assert.equal(status(r, "access.labels"), "warn");
  assert.equal(status(r, "access.lang"), "warn");
  assert.equal(status(r, "trust.fresh"), "warn");
  assert.equal(status(r, "speed.lazy"), "warn");
  assert.equal(status(r, "speed.blocking"), "warn");
  assert.ok(r.score < 60, `score ${r.score}`);
  assert.equal(r.findings[0].status, "fail", "fails come first");
});

test("follows redirects and reports them", async () => {
  const r = await checkSite(`${base}/hop1`, { allowPrivate: true, now });
  assert.ok(r.finalUrl.endsWith("/good/"));
  assert.equal(status(r, "speed.redirects"), "warn");
});

test("gives up on redirect loops", async () => {
  await assert.rejects(checkSite(`${base}/loop`, { allowPrivate: true }), (e: any) => e instanceof CheckError && e.code === "http");
});

test("refuses non-HTML", async () => {
  await assert.rejects(checkSite(`${base}/pdf`, { allowPrivate: true }), (e: any) => e.code === "not_html");
});

test("blocks private and local addresses by default", async () => {
  for (const u of [`${base}/good/`, "http://localhost/", "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/", "http://10.0.0.1/", "http://192.168.1.1/", "http://printer.local/", "http://[::ffff:127.0.0.1]/"]) {
    await assert.rejects(checkSite(u), (e: any) => e instanceof CheckError && e.code === "blocked_address", u);
  }
});

test("rejects bad input", async () => {
  for (const u of ["", "ftp://x.com", "javascript:alert(1)", "http://user:pass@example.com"]) {
    await assert.rejects(checkSite(u), (e: any) => e.code === "bad_url", u);
  }
});

test("public address detection", () => {
  assert.equal(isPublicAddress("8.8.8.8"), true);
  assert.equal(isPublicAddress("2606:4700:4700::1111"), true);
  for (const a of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.0.1", "169.254.169.254", "0.0.0.0", "::1", "fc00::1", "fe80::1", "100.64.0.1", "::ffff:10.0.0.1"])
    assert.equal(isPublicAddress(a), false, a);
});

test("robots.txt parsing", () => {
  assert.equal(blocksEverything("User-agent: *\nDisallow: /"), true);
  assert.equal(blocksEverything("User-agent: *\nDisallow: /admin\n"), false);
  assert.equal(blocksEverything("User-agent: BadBot\nDisallow: /\n\nUser-agent: *\nDisallow:"), false);
  assert.equal(blocksEverything("User-agent: Googlebot\nDisallow: /"), true);
});

test("never scores an error or blocked page", async () => {
  await assert.rejects(checkSite(`${base}/blocked`, { allowPrivate: true, retryDelayMs: 10 }),
    (e: any) => e.code === "blocked" && /blocked our check \(error 429\)/.test(e.message));
  await assert.rejects(checkSite(`${base}/challenge`, { allowPrivate: true, retryDelayMs: 10 }),
    (e: any) => e.code === "blocked");
  await assert.rejects(checkSite(`${base}/nope`, { allowPrivate: true }),
    (e: any) => e.code === "http" && /doesn't exist \(error 404\)/.test(e.message));
});

test("retries once after a 429", async () => {
  const r = await checkSite(`${base}/flaky`, { allowPrivate: true, retryDelayMs: 10, now });
  assert.equal(flaky, 2);
  assert.equal(r.findings.find((f) => f.id === "google.h1")?.status, "pass");
});
