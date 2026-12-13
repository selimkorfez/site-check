"use client";

import { useEffect, useRef, useState } from "react";
import type { Finding, Report } from "@korfez/site-check";
import s from "./SiteCheck.module.css";

const STEPS = [
  "Loading your page…",
  "Timing how fast it answers…",
  "Checking how it works on phones…",
  "Checking what Google sees…",
  "Looking for contact details…",
  "Checking privacy, cookies and company details…",
  "Checking accessibility…",
];

const GITHUB = "https://github.com/selimkorfez/site-check";

function scoreColour(n: number | null) {
  if (n === null) return s.na;
  return n >= 90 ? s.good : n >= 50 ? s.ok : s.bad;
}

function Ring({ score }: { score: number }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  return (
    <svg className={s.ring} viewBox="0 0 120 120" role="img" aria-label={`Overall score ${score} out of 100`}>
      <circle cx="60" cy="60" r={r} className={s.ringTrack} />
      <circle
        cx="60" cy="60" r={r}
        className={`${s.ringValue} ${scoreColour(score)}`}
        strokeDasharray={`${(score / 100) * c} ${c}`}
        transform="rotate(-90 60 60)"
      />
      <text x="60" y="58" textAnchor="middle" className={s.ringNum}>{score}</text>
      <text x="60" y="78" textAnchor="middle" className={s.ringOf}>out of 100</text>
    </svg>
  );
}

function Item({ f }: { f: Finding }) {
  return (
    <li className={`${s.item} ${s[f.status]}`}>
      <span className={s.badge} aria-hidden="true">{f.status === "pass" ? "✓" : f.status === "fail" ? "✗" : "!"}</span>
      <div>
        <h4 className={s.itemTitle}>
          <span className={s.srOnly}>{f.status === "fail" ? "Fix first: " : f.status === "warn" ? "Worth fixing: " : "Passed: "}</span>
          {f.title}
        </h4>
        {f.status !== "pass" && (
          <>
            <p className={s.why}>{f.why}</p>
            {f.fix && <p className={s.fix}><strong>What to do:</strong> {f.fix}</p>}
          </>
        )}
        {f.detail && f.status !== "pass" && (
          <details className={s.detail}>
            <summary>Technical detail</summary>
            <pre>{f.detail}</pre>
          </details>
        )}
      </div>
    </li>
  );
}

export default function SiteCheck() {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(0);
  const [error, setError] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const resultsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => setStep((n) => Math.min(n + 1, STEPS.length - 1)), 1400);
    return () => clearInterval(t);
  }, [busy]);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("url");
    // Prefill from ?url= (shared report links). Deferred so it runs after hydration.
    if (q) queueMicrotask(() => setUrl(q));
  }, []);

  async function run(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setStep(0);
    setBusy(true);
    setError("");
    setReport(null);
    try {
      const res = await fetch("/api/check", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Something went wrong.");
      setReport(data as Report);
      const u = new URL(window.location.href);
      u.searchParams.set("url", url.trim());
      window.history.replaceState(null, "", u);
      requestAnimationFrame(() => resultsRef.current?.focus());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const fails = report?.findings.filter((f) => f.status === "fail") ?? [];
  const warns = report?.findings.filter((f) => f.status === "warn") ?? [];
  const passes = report?.findings.filter((f) => f.status === "pass") ?? [];
  const host = report ? new URL(report.finalUrl).hostname.replace(/^www\./, "") : "";
  const quoteHref = report
    ? `/quote?from=site-check&site=${encodeURIComponent(report.finalUrl)}&score=${report.score}`
    : "/quote";

  return (
    <div className={s.wrap}>
      <section className={s.hero}>
        <p className={s.eyebrow}>Free website health check</p>
        <h1 className={s.h1}>
          Is your website <span className={s.mark}>losing</span> you customers?
        </h1>
        <p className={s.lede}>
          Check any website in about 10 seconds. You get a plain-English report on speed, phones, Google,
          security, contact details, UK legal basics and accessibility, with what to fix first.
        </p>

        <form className={s.form} onSubmit={run} noValidate>
          <label htmlFor="site" className={s.label}>Website address</label>
          <div className={s.row}>
            <input
              id="site"
              className={s.input}
              type="text"
              inputMode="url"
              autoComplete="url"
              autoCapitalize="off"
              spellCheck={false}
              placeholder="yourbusiness.co.uk"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              aria-describedby={error ? "site-error" : "site-hint"}
              aria-invalid={!!error}
              required
            />
            <button className={s.button} type="submit" disabled={busy || !url.trim()}>
              {busy ? "Checking…" : "Check my site"}
            </button>
          </div>
          <p id="site-hint" className={s.hint}>No sign-up. We only read the public home page you enter.</p>
          {error && <p id="site-error" className={s.error} role="alert">{error}</p>}
        </form>

        <p className={s.status} aria-live="polite">{busy ? STEPS[step] : ""}</p>
      </section>

      {report && (
        <div ref={resultsRef} tabIndex={-1} className={s.results} aria-label={`Results for ${host}`}>
          <section className={s.summary}>
            <Ring score={report.score} />
            <div>
              <p className={s.eyebrow}>Results for</p>
              <h2 className={s.h2}>{host}</h2>
              <p className={s.grade}>
                <span className={scoreColour(report.score)}>{report.grade}</span>
                {" · "}{fails.length} to fix first, {warns.length} worth fixing, {passes.length} passed
              </p>
              {report.pageSpeed?.performance != null && (
                <p className={s.small}>Google mobile speed score: {report.pageSpeed.performance}/100</p>
              )}
            </div>
          </section>

          <ul className={s.cats}>
            {report.categories.map((c) => (
              <li key={c.id} className={s.cat}>
                <div className={s.catHead}>
                  <span className={s.catName}>{c.name}</span>
                  <span className={`${s.catScore} ${scoreColour(c.score)}`}>{c.score ?? "n/a"}</span>
                </div>
                <div className={s.bar} aria-hidden="true">
                  <span className={scoreColour(c.score)} style={{ width: `${c.score ?? 0}%` }} />
                </div>
                <span className={s.catBlurb}>{c.blurb}</span>
              </li>
            ))}
          </ul>

          {fails.length > 0 && (
            <section className={s.group}>
              <h3 className={s.h3}>Fix these first</h3>
              <ul className={s.list}>{fails.map((f) => <Item key={f.id} f={f} />)}</ul>
            </section>
          )}

          <aside className={s.cta}>
            <div>
              <h3 className={s.ctaTitle}>Want these fixed for you?</h3>
              <p>
                Korfez Studio builds fast, mobile-first websites for UK small businesses. Send us this report
                and we&apos;ll come back with a fixed-price quote within one working day.
              </p>
            </div>
            <div className={s.ctaActions}>
              <a className={s.ctaButton} href={quoteHref}>Get a fixed-price quote</a>
              <button type="button" className={s.ctaGhost} onClick={() => window.print()}>Save report as PDF</button>
            </div>
          </aside>

          {warns.length > 0 && (
            <section className={s.group}>
              <h3 className={s.h3}>Worth fixing</h3>
              <ul className={s.list}>{warns.map((f) => <Item key={f.id} f={f} />)}</ul>
            </section>
          )}

          {passes.length > 0 && (
            <details className={s.group}>
              <summary className={s.h3}>What you&apos;re doing well ({passes.length})</summary>
              <ul className={s.list}>{passes.map((f) => <Item key={f.id} f={f} />)}</ul>
            </details>
          )}

          <p className={s.foot}>
            Checked {new Date(report.checkedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}.
            {" "}This is an automatic check of one page, not a full audit, so a few results may need a human eye.
          </p>
        </div>
      )}

      <section className={s.dev}>
        <h2 className={s.devTitle}>Free and open source</h2>
        <p>
          Developers can run the same check from a terminal or in CI, and see exactly how every result is worked out.
        </p>
        <pre className={s.code}>npx @korfez/site-check yourbusiness.co.uk</pre>
        <p><a href={GITHUB}>View the code on GitHub</a> · MIT licence</p>
      </section>
    </div>
  );
}
