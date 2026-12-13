import { NextRequest, NextResponse } from "next/server";
import { checkSite, CheckError, type Report } from "@korfez/site-check";

export const maxDuration = 60;

/*
 * Light abuse protection. Memory resets whenever Vercel starts a new
 * instance, which is fine for a small site. If the page ever gets
 * hammered, swap these maps for Upstash Redis or Vercel KV.
 */
const PER_MINUTE = 5;
const PER_DAY = 40;
const hits = new Map<string, number[]>();
const cache = new Map<string, { at: number; report: Report }>();
const CACHE_MS = 10 * 60 * 1000;

function limited(ip: string): boolean {
  const now = Date.now();
  const list = (hits.get(ip) ?? []).filter((t) => now - t < 86_400_000);
  const lastMinute = list.filter((t) => now - t < 60_000).length;
  if (lastMinute >= PER_MINUTE || list.length >= PER_DAY) {
    hits.set(ip, list);
    return true;
  }
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return false;
}

export async function POST(req: NextRequest) {
  let url = "";
  try {
    const body = await req.json();
    url = typeof body?.url === "string" ? body.url.slice(0, 500) : "";
  } catch {
    return NextResponse.json({ error: "Please enter a website address." }, { status: 400 });
  }
  if (!url.trim()) return NextResponse.json({ error: "Please enter a website address." }, { status: 400 });

  const key = url.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return NextResponse.json(hit.report);

  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  if (limited(ip)) {
    return NextResponse.json(
      { error: "You've run a lot of checks. Please wait a minute and try again." },
      { status: 429 },
    );
  }

  try {
    const report = await checkSite(url, {
      // Never allowPrivate here: this endpoint is public.
      pageSpeedKey: process.env.PAGESPEED_API_KEY || undefined,
      timeoutMs: 15000,
    });
    cache.set(key, { at: Date.now(), report });
    if (cache.size > 500) cache.clear();
    return NextResponse.json(report);
  } catch (e) {
    if (e instanceof CheckError) {
      return NextResponse.json({ error: e.message, code: e.code }, { status: 422 });
    }
    console.error("site-check failed", e);
    return NextResponse.json({ error: "Something went wrong while checking that site. Please try again." }, { status: 500 });
  }
}
