export type Status = "pass" | "warn" | "fail" | "info";

export type CategoryId =
  | "speed"
  | "mobile"
  | "google"
  | "trust"
  | "contact"
  | "legal"
  | "access";

export interface Finding {
  /** Stable id, e.g. "google.title" */
  id: string;
  category: CategoryId;
  status: Status;
  /** Short plain-English headline, e.g. "Your page has no description for Google" */
  title: string;
  /** Why this matters to the business, one or two sentences */
  why: string;
  /** What to do about it, one or two sentences. Empty when status is pass. */
  fix: string;
  /** Optional technical detail for developers */
  detail?: string;
  /** How much this finding counts towards the category score (1–3) */
  weight: number;
}

export interface Category {
  id: CategoryId;
  name: string;
  blurb: string;
  /** 0–100, or null when nothing in the category could be checked */
  score: number | null;
}

export interface PageSpeed {
  strategy: "mobile";
  performance: number | null;
  accessibility: number | null;
  seo: number | null;
  bestPractices: number | null;
  lcpSeconds: number | null;
  cls: number | null;
}

export interface Report {
  tool: { name: string; version: string; url: string };
  checkedAt: string;
  /** The address the user typed, normalised */
  requestedUrl: string;
  /** Where we ended up after redirects */
  finalUrl: string;
  /** 0–100 */
  score: number;
  /** "Great" | "Good" | "Needs work" | "Poor" */
  grade: string;
  categories: Category[];
  findings: Finding[];
  pageSpeed?: PageSpeed;
  timings: { responseMs: number; htmlKb: number };
}

export interface CheckOptions {
  /** Allow localhost and private network addresses (CLI only; never on a public server) */
  allowPrivate?: boolean;
  /** Google PageSpeed Insights API key: adds real-world mobile speed scores */
  pageSpeedKey?: string;
  /** Overall timeout for the page fetch, ms (default 15000) */
  timeoutMs?: number;
  /** Override "now" (tests) */
  now?: Date;
  /** Pause before retrying a 429/503, ms (default 2000) */
  retryDelayMs?: number;
  /** Custom fetch (tests) */
  fetchImpl?: typeof fetch;
}
