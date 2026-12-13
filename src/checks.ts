import { parse, HTMLElement } from "node-html-parser";
import type { CategoryId, Finding, Status } from "./types.js";

export interface PageContext {
  url: URL;
  status: number;
  headers: Headers;
  html: string;
  bytes: number;
  responseMs: number;
  redirects: URL[];
  /** robots.txt body, or null if missing */
  robotsTxt: string | null;
  /** true / false / null (couldn't tell) */
  sitemapFound: boolean | null;
  /** Does http:// redirect to https://? null = couldn't tell */
  httpRedirectsToHttps: boolean | null;
  now: Date;
}

type Mk = Omit<Finding, "fix" | "status"> & { fix?: string };

function f(status: Status, x: Mk): Finding {
  return { ...x, status, fix: status === "pass" ? "" : x.fix ?? "" };
}

const TRACKERS: [RegExp, string][] = [
  [/googletagmanager\.com\/gtag|gtag\(\s*['"]config|google-analytics\.com|\bga\(\s*['"]create/i, "Google Analytics"],
  [/googletagmanager\.com\/gtm\.js|GTM-[A-Z0-9]{4,}/i, "Google Tag Manager"],
  [/connect\.facebook\.net|fbq\(\s*['"]init/i, "Meta (Facebook) Pixel"],
  [/static\.hotjar\.com|hotjar\.com\/c\/hotjar/i, "Hotjar"],
  [/clarity\.ms\/tag/i, "Microsoft Clarity"],
  [/analytics\.tiktok\.com/i, "TikTok Pixel"],
  [/snap\.licdn\.com|linkedin\.com\/px/i, "LinkedIn Insight"],
  [/googleadservices\.com|googlesyndication\.com|doubleclick\.net/i, "Google Ads"],
];

const CONSENT =
  /cookiebot|onetrust|cookielaw\.org|cookieyes|termly\.io|iubenda|complianz|cookie-?script|usercentrics|quantcast\.mgr|didomi|osano|klaro|cookieconsent|cookie-?consent|cookie[_-]?banner|cookie[_-]?notice|gdpr-?banner|\bcmplz/i;

const UK_POSTCODE = /\b(GIR ?0AA|[A-PR-UWYZ][A-HK-Y]?[0-9][0-9A-HJKMNPR-Y]? ?[0-9][ABD-HJLNP-UW-Z]{2})\b/i;
const UK_PHONE = /(?:\+44\s?\(?0?\)?\s?|\b0)(?:\d[\s-]?){9,10}\b/;

function visibleText(html: string): string {
  const root = parse(html, { comment: false, blockTextElements: { script: false, style: false, noscript: false, pre: true } });
  const body = root.querySelector("body") ?? root;
  return body.text.replace(/\s+/g, " ").trim();
}

function attr(el: HTMLElement, name: string): string {
  return (el.getAttribute(name) ?? "").trim();
}

function linksMatching(root: HTMLElement, re: RegExp): HTMLElement[] {
  return root.querySelectorAll("a").filter((a) => re.test(attr(a, "href")) || re.test(a.text));
}

export function runChecks(ctx: PageContext): Finding[] {
  const root = parse(ctx.html, { comment: false });
  const head = root.querySelector("head") ?? root;
  const text = visibleText(ctx.html);
  const out: Finding[] = [];
  const isHttps = ctx.url.protocol === "https:";
  const htmlKb = Math.round(ctx.bytes / 1024);
  const metas = root.querySelectorAll("meta");
  const meta = (n: string) =>
    metas.find((m) => attr(m, "name").toLowerCase() === n || attr(m, "property").toLowerCase() === n);

  // ---------------------------------------------------------------- speed
  {
    const ms = ctx.responseMs;
    const st: Status = ms < 800 ? "pass" : ms < 1800 ? "warn" : "fail";
    out.push(f(st, {
      id: "speed.response", category: "speed", weight: 3,
      title: st === "pass" ? `Your server answers quickly (${(ms / 1000).toFixed(1)}s)`
        : `Your server is slow to answer (${(ms / 1000).toFixed(1)}s)`,
      why: "Over half of mobile visitors leave if a page takes more than about 3 seconds. The server's first response is where that clock starts.",
      fix: "Ask your host about caching, or move to a faster host or a CDN (Vercel, Netlify and Cloudflare are all quick for small sites).",
      detail: `Time to first byte including ${ctx.redirects.length} redirect(s): ${ms} ms`,
    }));
  }
  {
    const st: Status = htmlKb < 200 ? "pass" : htmlKb < 600 ? "warn" : "fail";
    out.push(f(st, {
      id: "speed.html", category: "speed", weight: 1,
      title: st === "pass" ? "The page itself is a sensible size" : `The page's code is heavy (${htmlKb} KB before images)`,
      why: "A heavy page takes longer to download on 4G and costs visitors data.",
      fix: "This usually comes from page builders or plugins. Remove unused sections and plugins, or rebuild the page more simply.",
      detail: `HTML: ${htmlKb} KB`,
    }));
  }
  {
    const enc = (ctx.headers.get("content-encoding") || "").toLowerCase();
    if (htmlKb >= 10) {
      const ok = /br|gzip|zstd|deflate/.test(enc);
      out.push(f(ok ? "pass" : "warn", {
        id: "speed.compression", category: "speed", weight: 1,
        title: ok ? "Your pages are compressed" : "Your pages aren't compressed",
        why: "Compression makes pages download 3–5 times faster, for free.",
        fix: "Turn on gzip or Brotli compression in your hosting settings. On most hosts it's a single switch.",
        detail: `content-encoding: ${enc || "(none)"}`,
      }));
    }
  }
  {
    const blocking = head.querySelectorAll("script").filter((s) =>
      attr(s, "src") && !s.hasAttribute("async") && !s.hasAttribute("defer") && attr(s, "type") !== "module");
    const n = blocking.length;
    const st: Status = n <= 1 ? "pass" : n <= 4 ? "warn" : "fail";
    out.push(f(st, {
      id: "speed.blocking", category: "speed", weight: 2,
      title: st === "pass" ? "Scripts don't hold up the page" : `${n} scripts make visitors wait before anything shows`,
      why: "Scripts loaded at the top of the page stop the browser drawing anything until they've downloaded.",
      fix: "Add `defer` to these scripts, or remove ones you no longer use (old chat widgets, trackers and sliders are the usual culprits).",
      detail: blocking.slice(0, 6).map((s) => attr(s, "src")).join("\n"),
    }));
  }
  {
    const imgs = root.querySelectorAll("img");
    if (imgs.length >= 4) {
      const lazy = imgs.filter((i) => attr(i, "loading").toLowerCase() === "lazy").length;
      const ok = lazy >= Math.min(3, imgs.length - 2);
      out.push(f(ok ? "pass" : "warn", {
        id: "speed.lazy", category: "speed", weight: 2,
        title: ok ? "Images further down load only when needed" : `All ${imgs.length} images load at once`,
        why: "Loading every image up front slows down the part of the page visitors actually see first.",
        fix: "Add `loading=\"lazy\"` to images below the first screen. Most website builders have a setting for it.",
        detail: `${lazy} of ${imgs.length} images use loading="lazy"`,
      }));
    }
    if (imgs.length >= 1) {
      const noSize = imgs.filter((i) => !attr(i, "width") || !attr(i, "height")).length;
      const share = noSize / imgs.length;
      const st: Status = share <= 0.25 ? "pass" : share <= 0.6 ? "warn" : "fail";
      out.push(f(st, {
        id: "speed.cls", category: "speed", weight: 1,
        title: st === "pass" ? "Images have their sizes set, so the page doesn't jump" : "The page may jump around while images load",
        why: "When images have no set size, text moves as they appear and people tap the wrong thing. Google measures this.",
        fix: "Give every image a width and height (or a fixed aspect ratio in CSS).",
        detail: `${noSize} of ${imgs.length} images have no width/height attributes`,
      }));
    }
  }
  if (ctx.redirects.length >= 2) {
    out.push(f("warn", {
      id: "speed.redirects", category: "speed", weight: 1,
      title: `Your address redirects ${ctx.redirects.length} times before the page loads`,
      why: "Each redirect adds a round trip, often a third of a second on mobile.",
      fix: "Point links and your domain straight at the final address so there's at most one redirect.",
      detail: [...ctx.redirects.map((u) => u.href), ctx.url.href].join(" → "),
    }));
  }

  // --------------------------------------------------------------- mobile
  const viewport = attr(meta("viewport") ?? parse("<i/>"), "content").toLowerCase();
  {
    const ok = /width\s*=\s*device-width/.test(viewport);
    out.push(f(ok ? "pass" : "fail", {
      id: "mobile.viewport", category: "mobile", weight: 3,
      title: ok ? "The page is set up for phones" : "The page isn't set up for phones",
      why: "Without this setting, phones show a tiny zoomed-out desktop page. Most visitors to small business sites are on a phone.",
      fix: 'Add <meta name="viewport" content="width=device-width, initial-scale=1"> to the page head, then check the layout on a phone.',
    }));
  }
  {
    const tel = root.querySelectorAll('a[href^="tel:"]');
    const hasNumber = UK_PHONE.test(text);
    if (tel.length > 0) {
      out.push(f("pass", {
        id: "mobile.tap-to-call", category: "mobile", weight: 2,
        title: "Visitors can tap your number to call",
        why: "Tap-to-call is the quickest way for a phone visitor to become a customer.",
      }));
    } else if (hasNumber) {
      out.push(f("fail", {
        id: "mobile.tap-to-call", category: "mobile", weight: 2,
        title: "Your phone number shows, but visitors can't tap it to call",
        why: "On a phone, people expect to tap a number. Making them copy it loses calls.",
        fix: 'Make the number a link: <a href="tel:+441162000000">0116 200 0000</a>.',
      }));
    }
  }
  {
    const tiny = /font-size\s*:\s*(?:[0-9]|1[01])px/i.test(ctx.html.slice(0, 400000));
    if (tiny) {
      out.push(f("warn", {
        id: "mobile.text-size", category: "mobile", weight: 1,
        title: "Some text may be too small to read on a phone",
        why: "Text under 12px is hard to read on a phone screen, and Google flags it.",
        fix: "Keep body text at 16px or more, and small print no smaller than 12px.",
        detail: "Found CSS font-size below 12px",
      }));
    }
  }

  // --------------------------------------------------------------- google
  {
    const title = (root.querySelector("title")?.text ?? "").replace(/\s+/g, " ").trim();
    const len = title.length;
    const st: Status = !title ? "fail" : len < 15 || len > 70 ? "warn" : "pass";
    out.push(f(st, {
      id: "google.title", category: "google", weight: 3,
      title: !title ? "Your page has no title for Google"
        : st === "pass" ? "Your page title is a good length"
        : len < 15 ? "Your page title is too short to describe you" : "Your page title is too long and will be cut off in Google",
      why: "The title is the blue headline people click in Google results. A clear one gets more clicks.",
      fix: "Write a title of 30–60 characters with what you do and where, e.g. \"Emergency Plumber in Leicester | Smith & Sons\".",
      detail: title ? `"${title}" (${len} characters)` : undefined,
    }));
  }
  {
    const d = attr(meta("description") ?? parse("<i/>"), "content").replace(/\s+/g, " ");
    const len = d.length;
    const st: Status = !d ? "fail" : len < 50 || len > 170 ? "warn" : "pass";
    out.push(f(st, {
      id: "google.description", category: "google", weight: 2,
      title: !d ? "Your page has no description for Google"
        : st === "pass" ? "Your Google description is a good length"
        : len < 50 ? "Your Google description is very short" : "Your Google description is too long and will be cut off",
      why: "This is the grey text under your link in Google. Without it, Google picks random text from your page.",
      fix: "Write 120–160 characters saying what you offer, where, and why people should pick you.",
      detail: d ? `"${d}" (${len} characters)` : undefined,
    }));
  }
  {
    const h1s = root.querySelectorAll("h1");
    const st: Status = h1s.length === 1 ? "pass" : h1s.length === 0 ? "fail" : "warn";
    out.push(f(st, {
      id: "google.h1", category: "google", weight: 2,
      title: st === "pass" ? "The page has one clear main heading"
        : h1s.length === 0 ? "The page has no main heading" : `The page has ${h1s.length} main headings`,
      why: "Google and screen readers use the main heading (H1) to understand what the page is about.",
      fix: "Use exactly one H1 per page, saying what you do. Make other headings H2 or H3.",
    }));
  }
  {
    const robotsMeta = attr(meta("robots") ?? parse("<i/>"), "content").toLowerCase();
    const xr = (ctx.headers.get("x-robots-tag") || "").toLowerCase();
    const robotsAll = ctx.robotsTxt ? blocksEverything(ctx.robotsTxt) : false;
    const blocked = robotsMeta.includes("noindex") || xr.includes("noindex") || robotsAll;
    out.push(f(blocked ? "fail" : "pass", {
      id: "google.indexable", category: "google", weight: 3,
      title: blocked ? "Your site is telling Google NOT to list it" : "Google is allowed to list this page",
      why: "A \"noindex\" or a robots.txt block means the page won't appear in Google at all. It's often left over from when the site was being built.",
      fix: "Remove the noindex tag or the \"Disallow: /\" rule, then ask Google to recrawl in Search Console.",
      detail: [robotsMeta && `meta robots: ${robotsMeta}`, xr && `X-Robots-Tag: ${xr}`, robotsAll && "robots.txt: Disallow: / for all crawlers"]
        .filter(Boolean).join("\n") || undefined,
    }));
  }
  {
    const st: Status = ctx.sitemapFound === null ? "info" : ctx.sitemapFound ? "pass" : "warn";
    if (st !== "info") out.push(f(st, {
      id: "google.sitemap", category: "google", weight: 1,
      title: st === "pass" ? "You have a sitemap for Google" : "No sitemap found",
      why: "A sitemap lists all your pages so Google finds new ones quickly.",
      fix: "Most website builders can create /sitemap.xml automatically. Then submit it in Google Search Console.",
    }));
  }
  {
    const types = jsonLdTypes(root);
    const local = types.some((t) => /LocalBusiness|Organization|Store|Restaurant|Cafe|Plumber|Electrician|Dentist|MedicalBusiness|ProfessionalService|HomeAndConstructionBusiness|AutoRepair|Bakery|BeautySalon|HairSalon|LegalService|AccountingService|RealEstateAgent|Hotel|FoodEstablishment|HealthAndBeautyBusiness|Physician|Attorney/i.test(t));
    out.push(f(local ? "pass" : "warn", {
      id: "google.business-info", category: "google", weight: 2,
      title: local ? "Your business details are marked up for Google" : "Google can't read your business details easily",
      why: "Structured business data (name, address, opening hours, phone) helps you show up properly in local searches and on Maps.",
      fix: "Add LocalBusiness schema (JSON-LD) with your name, address, phone and opening hours, matching your Google Business Profile.",
      detail: types.length ? `Found schema types: ${types.join(", ")}` : "No JSON-LD found",
    }));
  }
  {
    const ogImg = attr(meta("og:image") ?? parse("<i/>"), "content");
    const ogTitle = attr(meta("og:title") ?? parse("<i/>"), "content");
    const ok = !!ogImg && !!ogTitle;
    out.push(f(ok ? "pass" : "warn", {
      id: "google.share-preview", category: "google", weight: 1,
      title: ok ? "Links to your site show a proper preview when shared" : "Links to your site have no proper preview on WhatsApp and Facebook",
      why: "When someone shares your link, a picture and title make it far more likely to be clicked.",
      fix: "Add Open Graph tags (og:title, og:description, og:image) with a 1200×630 image.",
    }));
  }
  {
    const canon = root.querySelectorAll('link').find((l) => attr(l, "rel").toLowerCase() === "canonical");
    out.push(f(canon ? "pass" : "warn", {
      id: "google.canonical", category: "google", weight: 1,
      title: canon ? "The page says which address is the real one" : "The page doesn't say which address is the real one",
      why: "Without this, Google can treat www and non-www, or addresses with tracking codes, as duplicate pages.",
      fix: 'Add <link rel="canonical" href="https://your-site/page"> to each page.',
    }));
  }

  // ---------------------------------------------------------------- trust
  out.push(f(isHttps ? "pass" : "fail", {
    id: "trust.https", category: "trust", weight: 3,
    title: isHttps ? "Your site is secure (HTTPS)" : "Your site isn't secure. Browsers show \"Not secure\"",
    why: "Chrome and Safari warn visitors on sites without HTTPS, and forms on them can be read by others. Google also ranks them lower.",
    fix: "Turn on a free SSL certificate in your hosting (Let's Encrypt), then redirect all http:// traffic to https://.",
  }));
  if (isHttps && ctx.httpRedirectsToHttps !== null) {
    out.push(f(ctx.httpRedirectsToHttps ? "pass" : "warn", {
      id: "trust.http-redirect", category: "trust", weight: 1,
      title: ctx.httpRedirectsToHttps ? "Old http:// links move people to the secure version" : "The http:// version of your site doesn't switch to the secure one",
      why: "Old links and typed addresses may still use http://, and visitors would see a \"Not secure\" warning.",
      fix: "Add a permanent (301) redirect from http:// to https:// in your hosting settings.",
    }));
  }
  if (isHttps) {
    const insecure = root.querySelectorAll("img,script,iframe,source,video,audio,link")
      .filter((e) => e.tagName !== "LINK" || /stylesheet|icon|preload|manifest/i.test(attr(e, "rel")))
      .map((e) => attr(e, e.tagName === "LINK" ? "href" : "src"))
      .filter((s, i, arr) => /^http:\/\//i.test(s) && arr.indexOf(s) === i);
    const n = insecure.length;
    const st: Status = n === 0 ? "pass" : "fail";
    out.push(f(st, {
      id: "trust.mixed", category: "trust", weight: 2,
      title: n === 0 ? "Everything on the page loads securely" : `${n} file${n > 1 ? "s" : ""} load insecurely`,
      why: "Insecure images or scripts can break the padlock and get blocked by browsers, leaving gaps in the page.",
      fix: "Change these addresses from http:// to https:// (or upload the files to your own site).",
      detail: insecure.slice(0, 6).join("\n") || undefined,
    }));
  }
  {
    const years = [...text.matchAll(/(?:©|&copy;|copyright)\s*(?:\d{4}\s*[-–]\s*)?((?:19|20)\d{2})/gi)].map((m) => +m[1]);
    if (years.length) {
      const y = Math.max(...years);
      const age = ctx.now.getFullYear() - y;
      const st: Status = age <= 1 ? "pass" : "warn";
      out.push(f(st, {
        id: "trust.fresh", category: "trust", weight: 1,
        title: st === "pass" ? "The site looks up to date" : `The footer still says © ${y}`,
        why: "An old copyright year makes visitors wonder whether the business is still trading.",
        fix: "Update the year, or have the site fill it in automatically. Then check the rest of the content is current.",
      }));
    }
  }
  if (ctx.status >= 400) {
    out.push(f("fail", {
      id: "trust.status", category: "trust", weight: 3,
      title: `The page returned an error (${ctx.status})`,
      why: "Visitors and Google see an error instead of your page.",
      fix: "Check the address is right and the page is published.",
    }));
  }

  // -------------------------------------------------------------- contact
  {
    const tel = root.querySelectorAll('a[href^="tel:"]').length > 0 || UK_PHONE.test(text);
    out.push(f(tel ? "pass" : "warn", {
      id: "contact.phone", category: "contact", weight: 2,
      title: tel ? "Your phone number is on the page" : "No phone number on this page",
      why: "Many customers, especially for trades and local services, would rather call than fill in a form.",
      fix: "Put your number in the header or near the top of every page, as a tap-to-call link.",
    }));
  }
  {
    const forms = root.querySelectorAll("form").filter((fm) => !/search/i.test(attr(fm, "role") + attr(fm, "action") + attr(fm, "class")));
    const mail = root.querySelectorAll('a[href^="mailto:"]').length > 0;
    const wa = root.querySelectorAll("a").some((a) => /wa\.me|whatsapp\.com/i.test(attr(a, "href")));
    const contactLink = linksMatching(root, /contact|get[- ]in[- ]touch|enquir|quote|book/i).length > 0;
    const ok = forms.length > 0 || mail || wa || contactLink;
    out.push(f(ok ? "pass" : "fail", {
      id: "contact.way-in", category: "contact", weight: 3,
      title: ok ? "Visitors have an easy way to get in touch" : "There's no obvious way to contact you from this page",
      why: "If people can't see how to reach you within a few seconds, they go back to Google and pick someone else.",
      fix: "Add a clear \"Get a quote\" or \"Contact us\" button near the top, linking to a short form, WhatsApp or email.",
      detail: [forms.length && `${forms.length} form(s)`, mail && "email link", wa && "WhatsApp link", contactLink && "contact/quote link"].filter(Boolean).join(", ") || undefined,
    }));
  }
  {
    const pc = UK_POSTCODE.test(text);
    out.push(f(pc ? "pass" : "info", {
      id: "contact.address", category: "contact", weight: 1,
      title: pc ? "Your address or area is on the page" : "No UK postcode found on this page",
      why: "Showing where you are (or the areas you cover) builds trust and helps you appear in local searches.",
      fix: "If you serve local customers, add your address or \"Serving Leicester and Leicestershire\" to the footer.",
    }));
  }

  // ---------------------------------------------------------------- legal
  const trackers = TRACKERS.filter(([re]) => re.test(ctx.html)).map(([, n]) => n);
  const hasForm = root.querySelectorAll("form").length > 0;
  {
    const priv = root.querySelectorAll("a").some((a) => /privacy|data[- ]protection|gizlilik|kvkk/i.test(attr(a, "href") + " " + a.text));
    const needs = hasForm || trackers.length > 0;
    out.push(f(priv ? "pass" : needs ? "fail" : "warn", {
      id: "legal.privacy", category: "legal", weight: 3,
      title: priv ? "There's a link to your privacy policy" : "No privacy policy link found",
      why: "Under UK GDPR, a site that collects any personal data (contact forms, analytics, emails) must explain how it uses it.",
      fix: "Add a privacy policy page and link to it in the footer and next to every form. The ICO website has guidance for small businesses.",
    }));
  }
  {
    const consent = CONSENT.test(ctx.html);
    if (trackers.length) {
      out.push(f(consent ? "pass" : "fail", {
        id: "legal.cookies", category: "legal", weight: 3,
        title: consent ? `Tracking (${trackers.join(", ")}) comes with a cookie banner`
          : `Tracking cookies (${trackers.join(", ")}) with no cookie banner`,
        why: "UK law (PECR) says you must ask before setting analytics or advertising cookies. The ICO (the UK data regulator) actively checks websites for this.",
        fix: "Add a cookie consent banner that blocks tracking until the visitor clicks \"Accept\", or switch to cookie-free analytics such as Vercel Analytics, Plausible or Fathom.",
        detail: consent ? "Consent tool detected" : "No consent tool detected (checked common providers and cookie banner markup)",
      }));
    } else {
      out.push(f("pass", {
        id: "legal.cookies", category: "legal", weight: 1,
        title: "No tracking cookies found",
        why: "Without analytics or advertising cookies, you don't need a cookie banner.",
        detail: consent ? "A consent tool is present anyway" : undefined,
      }));
    }
  }
  {
    const ltd = /\b(ltd|limited|llp)\b/i.test(text);
    if (ltd) {
      const reg = /(company\s*(?:no|number|reg(?:istration)?)|registered\s+in\s+(?:england|wales|scotland|northern ireland)|registration\s+(?:no|number)|reg\.?\s*no\.?)\b/i.test(text)
        || /\b(?:SC|NI|OC)?\d{8}\b/.test(text) && /registered/i.test(text);
      out.push(f(reg ? "pass" : "warn", {
        id: "legal.company-details", category: "legal", weight: 2,
        title: reg ? "Your company details are shown" : "Your company registration details are missing",
        why: "UK limited companies must show their registered name, company number, place of registration and registered office address on their website.",
        fix: "Add a line to the footer, e.g. \"Smith & Sons Ltd · Registered in England and Wales No. 01234567 · Registered office: …\".",
      }));
    }
  }

  // --------------------------------------------------------------- access
  {
    const lang = attr(root.querySelector("html") ?? parse("<i/>"), "lang");
    out.push(f(lang ? "pass" : "warn", {
      id: "access.lang", category: "access", weight: 1,
      title: lang ? "The page says what language it's in" : "The page doesn't say what language it's in",
      why: "Screen readers use this to pronounce words correctly, and Google uses it to show the page to the right people.",
      fix: 'Add lang="en-GB" to the <html> tag.',
    }));
  }
  {
    const imgs = root.querySelectorAll("img");
    if (imgs.length) {
      const missing = imgs.filter((i) => !i.hasAttribute("alt")).length;
      const st: Status = missing === 0 ? "pass" : missing / imgs.length <= 0.2 ? "warn" : "fail";
      out.push(f(st, {
        id: "access.alt", category: "access", weight: 2,
        title: st === "pass" ? "Images have descriptions for screen readers" : `${missing} of ${imgs.length} image${imgs.length > 1 ? "s have" : " has"} no description`,
        why: "Blind and partially sighted visitors hear these descriptions. Google also uses them to understand your photos.",
        fix: "Add short alt text to every meaningful image (\"New kitchen fitted in Oadby\"), and alt=\"\" to purely decorative ones.",
      }));
    }
  }
  {
    const inputs = root.querySelectorAll("input,select,textarea").filter((i) => !/hidden|submit|button|reset|image/i.test(attr(i, "type")));
    if (inputs.length) {
      const labelFor = new Set(root.querySelectorAll("label").map((l) => attr(l, "for")).filter(Boolean));
      const unlabeled = inputs.filter((i) => {
        if (attr(i, "aria-label") || attr(i, "aria-labelledby") || attr(i, "title")) return false;
        const id = attr(i, "id");
        if (id && labelFor.has(id)) return false;
        let p = i.parentNode as HTMLElement | null;
        while (p && p.tagName) { if (p.tagName === "LABEL") return false; p = p.parentNode as HTMLElement | null; }
        return true;
      }).length;
      const st: Status = unlabeled === 0 ? "pass" : "warn";
      out.push(f(st, {
        id: "access.labels", category: "access", weight: 2,
        title: st === "pass" ? "Form fields are labelled" : `${unlabeled} form field${unlabeled > 1 ? "s have" : " has"} no label`,
        why: "Fields with only placeholder text are hard to use with screen readers, and the hint disappears once people start typing.",
        fix: "Give every field a visible <label>.",
      }));
    }
  }
  {
    const noZoom = /user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0)?\b/.test(viewport);
    if (noZoom) out.push(f("fail", {
      id: "access.zoom", category: "access", weight: 2,
      title: "The page stops people zooming in on phones",
      why: "Many people need to pinch-zoom to read. Blocking it fails accessibility guidelines.",
      fix: 'Remove "user-scalable=no" and "maximum-scale=1" from the viewport tag.',
    }));
  }
  {
    const nameless = root.querySelectorAll("a,button").filter((el) => {
      if (el.tagName === "A" && !el.hasAttribute("href")) return false;
      if (attr(el, "aria-label") || attr(el, "aria-labelledby") || attr(el, "title")) return false;
      if (el.text.replace(/\s+/g, "").length) return false;
      const img = el.querySelector("img[alt]");
      if (img && attr(img, "alt")) return false;
      const svgTitle = el.querySelector("title");
      if (svgTitle && svgTitle.text.trim()) return false;
      return true;
    }).length;
    if (root.querySelectorAll("a,button").length) {
      const st: Status = nameless === 0 ? "pass" : nameless <= 2 ? "warn" : "fail";
      out.push(f(st, {
        id: "access.names", category: "access", weight: 1,
        title: st === "pass" ? "Buttons and links have readable names" : `${nameless} button${nameless > 1 ? "s or links have" : " or link has"} no name (icon-only)`,
        why: "Screen readers announce these as just \"button\" or \"link\", so people can't tell what they do.",
        fix: 'Add aria-label to icon-only buttons, e.g. aria-label="Open menu" or aria-label="Instagram".',
      }));
    }
  }

  return out;
}

export function blocksEverything(robots: string): boolean {
  // Look for a group that applies to * (or Googlebot) and contains "Disallow: /"
  const lines = robots.split(/\r?\n/).map((l) => l.replace(/#.*/, "").trim()).filter(Boolean);
  let agents: string[] = [];
  let inRules = false;
  for (const line of lines) {
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === "user-agent") {
      if (inRules) { agents = []; inRules = false; }
      agents.push(val.toLowerCase());
    } else {
      inRules = true;
      if (key === "disallow" && val === "/" && agents.some((a) => a === "*" || a === "googlebot")) {
        // An "Allow: /" for the same group would undo it; rare enough to ignore.
        return true;
      }
    }
  }
  return false;
}

export function jsonLdTypes(root: HTMLElement): string[] {
  const types = new Set<string>();
  const walk = (v: any) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach(walk);
    const t = v["@type"];
    if (typeof t === "string") types.add(t);
    else if (Array.isArray(t)) t.forEach((x) => typeof x === "string" && types.add(x));
    if (v["@graph"]) walk(v["@graph"]);
  };
  for (const s of root.querySelectorAll('script[type="application/ld+json"]')) {
    try { walk(JSON.parse(s.text)); } catch { /* ignore broken JSON-LD */ }
  }
  // Microdata too
  for (const el of root.querySelectorAll("[itemtype]")) {
    const t = attr(el, "itemtype").split("/").pop();
    if (t) types.add(t);
  }
  return [...types];
}

export const CATEGORY_INFO: Record<CategoryId, { name: string; blurb: string; weight: number }> = {
  speed: { name: "Speed", blurb: "How quickly the page loads", weight: 1.2 },
  mobile: { name: "Phones", blurb: "How well it works on a mobile", weight: 1 },
  google: { name: "Google", blurb: "How easily people find you", weight: 1.2 },
  trust: { name: "Security & trust", blurb: "Padlock, and whether it looks current", weight: 1 },
  contact: { name: "Getting in touch", blurb: "How easily visitors become customers", weight: 0.9 },
  legal: { name: "UK legal basics", blurb: "Privacy, cookies, company details", weight: 0.8 },
  access: { name: "Accessibility", blurb: "Usable by everyone, including screen readers", weight: 0.9 },
};
