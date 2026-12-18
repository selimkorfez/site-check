# Korfez Site Check

**A plain-English health check for small business websites.**

Paste in a website address and get a score out of 100, plus a list of what to fix first, written for business owners rather than developers. It covers seven areas:

| Area | What it looks at |
|---|---|
| **Speed** | Server response time, page weight, compression, render-blocking scripts, lazy-loaded images, layout shift, redirect chains. Optionally, Google's own mobile speed score. |
| **Phones** | Mobile viewport, tap-to-call links, tiny text |
| **Google** | Title, description, a single H1, noindex/robots.txt blocks, sitemap, LocalBusiness schema, share previews, canonical URL |
| **Security & trust** | HTTPS, the http → https redirect, insecure (mixed) content, an out-of-date © year, error pages |
| **Getting in touch** | Phone number, a way to contact you (form, email, WhatsApp, quote link), UK postcode |
| **UK legal basics** | A privacy policy link (UK GDPR), tracking cookies without a consent banner (PECR), company details for Ltd companies (Companies Act) |
| **Accessibility** | `lang`, image alt text, form labels, zoom blocking, icon-only buttons |

Try it online: **https://www.korfezstudio.dev/check**

## Command line

```bash
npx @korfez/site-check yourbusiness.co.uk
```

```
  https://www.yourbusiness.co.uk/
  Overall: 62/100 · Needs work

  Speed              ███████░░░  67
  Phones             ██████░░░░  60
  Google             ██████░░░░  63
  ...

  What to fix (most important first)

  ✗ Tracking cookies (Google Analytics) with no cookie banner [legal]
    Why: UK law (PECR) says you must ask before setting analytics or advertising cookies…
    Fix: Add a cookie consent banner that blocks tracking until the visitor clicks "Accept"…
```

| Option | |
|---|---|
| `--json` | Print the full report as JSON |
| `--all` | Show passed checks too |
| `--pagespeed-key KEY` | Add Google's mobile speed score (or set `PAGESPEED_API_KEY`). [Get a free key](https://developers.google.com/speed/docs/insights/v5/get-started). |
| `--min-score N` | Exit with code 1 if the score is below N. Useful in CI before a launch. |
| `--allow-private` | Allow localhost and private addresses, for testing your own dev server |

### In CI (GitHub Actions)

```yaml
- run: npx @korfez/site-check https://staging.example.co.uk --min-score 80
```

## As a library

```ts
import { checkSite } from "@korfez/site-check";

const report = await checkSite("example.co.uk", {
  pageSpeedKey: process.env.PAGESPEED_API_KEY, // optional
});

report.score;      // 0–100
report.grade;      // "Great" | "Good" | "Needs work" | "Poor"
report.categories; // [{ id: "speed", name: "Speed", score: 67, ... }, ...]
report.findings;   // fails first: [{ id, category, status, title, why, fix, detail, weight }]
```

### Safe to run on a public server

`checkSite` is built to sit behind a public form:

- Only `http`/`https` on ports 80 and 443, with no usernames or passwords in the address.
- **Private, loopback, link-local and cloud-metadata addresses are refused.** The check happens inside the HTTP client's own DNS lookup, so it covers every redirect hop and DNS-rebinding tricks too.
- Redirects are followed by hand (at most 5), with a 15 s timeout and a 5 MB size cap. Only HTML is read.
- Only the page you ask for is fetched, plus `/robots.txt`, a HEAD request to `/sitemap.xml`, and a HEAD request to the `http://` version of the address.

Add your own rate limiting in front of it. See `examples/next` for a Next.js route that does this.

## How scoring works

Each check has a weight from 1 to 3. A pass scores full marks, a warning half, a fail nothing, and "info" findings don't count. A category's score is its weighted average. The overall score is a weighted average of the categories: Speed and Google count 1.2, Phones, Security and Accessibility 1, Getting in touch 0.9, and UK legal basics 0.8. Everything lives in [`src/checks.ts`](src/checks.ts) and is easy to read.

## Limits

It checks **one page** using its HTML, without running JavaScript. Sites that build everything in the browser (some Wix and single-page apps) may show missing titles or links that a real browser would see. It's a quick health check, not a full audit, and it isn't legal advice.

If a site answers with an error or a bot-protection challenge (401, 403, 429, 404, 5xx), the check stops and says so, rather than scoring the error page. A 429 or 503 gets one retry after 2 seconds.

## Development

```bash
npm install
npm test          # node:test with a local fixture server
npm run build
node dist/cli.js https://example.com
```

Contributions are welcome, especially new checks that matter to small businesses. Keep the wording plain: say **why** it matters to the business and **what to do**, in one or two sentences each.

## Licence

MIT © Selim Korfez / [Korfez Studio](https://www.korfezstudio.dev)
