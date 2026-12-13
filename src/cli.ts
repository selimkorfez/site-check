#!/usr/bin/env node
import { checkSite, CheckError, VERSION } from "./index.js";
import type { Report, Status } from "./types.js";

const HELP = `Korfez Site Check ${VERSION}
A plain-English health check for small business websites.

Usage
  npx @korfez/site-check <url> [options]

Options
  --json             Print the full report as JSON
  --all              Show passed checks too
  --pagespeed-key K  Add Google's mobile speed score (or set PAGESPEED_API_KEY)
  --min-score N      Exit with code 1 if the score is below N (for CI)
  --allow-private    Allow localhost/private addresses (local testing only)
  -h, --help         Show this help
  -v, --version      Show the version

Examples
  npx @korfez/site-check smithandsons.co.uk
  npx @korfez/site-check https://example.com --json > report.json
  npx @korfez/site-check https://staging.example.com --min-score 80
`;

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code: string) => (s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
const bold = c("1"), dim = c("2"), red = c("31"), yellow = c("33"), green = c("32"), cyan = c("36");
const icon: Record<Status, string> = { pass: green("✓"), warn: yellow("!"), fail: red("✗"), info: cyan("i") };

function bar(score: number | null): string {
  if (score === null) return dim("  n/a");
  const n = Math.round(score / 10);
  const paint = score >= 90 ? green : score >= 50 ? yellow : red;
  return paint("█".repeat(n)) + dim("░".repeat(10 - n)) + " " + String(score).padStart(3);
}

function print(r: Report, all: boolean) {
  const paint = r.score >= 90 ? green : r.score >= 50 ? yellow : red;
  console.log();
  console.log(bold(`  ${r.finalUrl}`));
  console.log(`  Overall: ${paint(bold(`${r.score}/100 · ${r.grade}`))}`);
  console.log();
  for (const cat of r.categories) {
    console.log(`  ${cat.name.padEnd(18)} ${bar(cat.score)}`);
  }
  const show = r.findings.filter((x) => all || x.status === "fail" || x.status === "warn");
  if (show.length) {
    console.log();
    console.log(bold(all ? "  All checks" : "  What to fix (most important first)"));
    for (const x of show) {
      console.log();
      console.log(`  ${icon[x.status]} ${bold(x.title)} ${dim(`[${x.category}]`)}`);
      if (x.status !== "pass") {
        console.log(`    ${dim("Why:")} ${x.why}`);
        if (x.fix) console.log(`    ${dim("Fix:")} ${x.fix}`);
      }
      if (x.detail && x.status !== "pass") console.log(dim("    " + x.detail.split("\n").join("\n    ")));
    }
  } else {
    console.log();
    console.log(green("  Nothing to fix. Nice work."));
  }
  const passed = r.findings.filter((x) => x.status === "pass").length;
  console.log();
  console.log(dim(`  ${passed} of ${r.findings.length} checks passed · ${r.timings.responseMs} ms · ${r.timings.htmlKb} KB HTML`));
  console.log(dim(`  Made by Korfez Studio · ${r.tool.url}`));
  console.log();
}

async function main(argv: string[]) {
  const args = argv.slice(2);
  if (!args.length || args.includes("-h") || args.includes("--help")) { console.log(HELP); return 0; }
  if (args.includes("-v") || args.includes("--version")) { console.log(VERSION); return 0; }
  const val = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const flagsWithValue = new Set(["--pagespeed-key", "--min-score"]);
  const url = args.find((a, i) => !a.startsWith("-") && !flagsWithValue.has(args[i - 1]));
  if (!url) { console.error("Please give a website address. Try --help."); return 2; }
  const minScore = val("--min-score") ? Number(val("--min-score")) : undefined;
  try {
    const report = await checkSite(url, {
      allowPrivate: args.includes("--allow-private"),
      pageSpeedKey: val("--pagespeed-key") ?? process.env.PAGESPEED_API_KEY,
    });
    if (args.includes("--json")) console.log(JSON.stringify(report, null, 2));
    else print(report, args.includes("--all"));
    if (minScore !== undefined && report.score < minScore) {
      if (!args.includes("--json")) console.error(red(`  Score ${report.score} is below the minimum ${minScore}.`));
      return 1;
    }
    return 0;
  } catch (e) {
    const msg = e instanceof CheckError ? e.message : `Something went wrong: ${(e as Error).message}`;
    console.error(red(`  ${msg}`));
    return 2;
  }
}

main(process.argv).then((code) => { process.exitCode = code; });
