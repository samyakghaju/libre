/**
 * The owner's review of online race control (src/lib/net/steward), on the admin key (index.ts):
 *   GET  /api/admin/incidents?days=7&review=open|agree|disagree|all&kind=contact|wrong_way|blocking|weaving|blue_flag
 *        -> { ready, incidents: [...newest first, 100 at most], summary }
 *   GET  /api/admin/incidents/<race>/<n>   -> { incident: { ...row, data } }   with both cars' states around it
 *   POST /api/admin/incidents/<race>/<n>   { review: "agree" | "disagree" | null }   the owner's mark
 *
 * While race control only logs (STEWARD_MODE "log"), the marks say whether its calls would have been right: the
 * summary's agree and disagree counts are what to look at before switching it to "enforce".
 */
import type { D1Database } from "./types";

type Answer = { status: number; body: unknown };
const fail = (error: string, status = 400): Answer => ({ status, body: { ok: false, error } });

export const RACE_ID_RE = /^open-\d{10,16}-\d{1,9}(?:-s\d{1,2})?$/;
const KINDS = ["contact", "wrong_way", "blocking", "weaving", "blue_flag"] as const;
const REVIEWS = ["agree", "disagree"] as const;
const DAY_MS = 86_400_000;
const MAX_DAYS = 60;
const LIST = 100;

export interface IncidentRow {
  raceId: string;
  n: number;
  kind: string;
  atS: number;
  carA: string;
  carB: string | null;
  fault: string | null;
  calls: { peer: string; kind: string; reason: string; seconds?: number; ghostS?: number }[];
  applied: boolean;
  review: (typeof REVIEWS)[number] | null;
  createdMs: number;
  /** Why there is no fault although the cars touched, or why the touch wasn't confirmed */
  doubt: string | null;
}

export interface IncidentSummary {
  total: number;
  contacts: number;
  /** Contacts the cars' states confirmed, and of those, ones with a car at fault */
  confirmed: number;
  atFault: number;
  /** Incidents race control called (or would have called) a time penalty or worse for */
  penalised: number;
  doubts: Record<string, number>;
  agree: number;
  disagree: number;
}

interface Raw {
  race_id: string;
  n: number;
  kind: string;
  at_s: number;
  car_a: string;
  car_b: string | null;
  fault: string | null;
  calls: string;
  applied: number;
  review: string | null;
  created_ms: number;
  doubt: string | null;
  confirmed?: number | null;
}

const parseCalls = (text: string): IncidentRow["calls"] => {
  try {
    const v = JSON.parse(text);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

const rowOf = (r: Raw): IncidentRow => ({
  raceId: r.race_id,
  n: r.n,
  kind: r.kind,
  atS: r.at_s,
  carA: r.car_a,
  carB: r.car_b,
  fault: r.fault,
  calls: parseCalls(r.calls),
  applied: r.applied === 1,
  review: r.review === "agree" || r.review === "disagree" ? r.review : null,
  createdMs: r.created_ms,
  doubt: r.doubt,
});

const missingTable = (err: unknown) => err instanceof Error && /no such table/i.test(err.message);

export async function adminListIncidents(db: D1Database, url: URL, nowMs: number): Promise<Answer> {
  const daysRaw = Number(url.searchParams.get("days") ?? "7");
  const days = Number.isInteger(daysRaw) && daysRaw >= 1 && daysRaw <= MAX_DAYS ? daysRaw : 7;
  const review = url.searchParams.get("review") ?? "all";
  const kind = url.searchParams.get("kind");
  const where = ["created_ms >= ?"];
  const binds: (string | number)[] = [nowMs - days * DAY_MS];
  if (kind && (KINDS as readonly string[]).includes(kind)) {
    where.push("kind = ?");
    binds.push(kind);
  }
  if (review === "open") where.push("review IS NULL");
  else if ((REVIEWS as readonly string[]).includes(review)) {
    where.push("review = ?");
    binds.push(review);
  }
  const cols = "race_id, n, kind, at_s, car_a, car_b, fault, calls, applied, review, created_ms, json_extract(data, '$.verdict.doubt') AS doubt";
  try {
    const [list, all] = await db.batch([
      db.prepare(`SELECT ${cols} FROM steward_incidents WHERE ${where.join(" AND ")} ORDER BY created_ms DESC, n DESC LIMIT ?`).bind(...binds, LIST),
      // The summary is over the whole range, whatever the filters
      db
        .prepare(`SELECT kind, fault, calls, review, json_extract(data, '$.verdict.doubt') AS doubt, json_extract(data, '$.verdict.confirmed') AS confirmed FROM steward_incidents WHERE created_ms >= ?`)
        .bind(nowMs - days * DAY_MS),
    ]);
    const summary: IncidentSummary = { total: 0, contacts: 0, confirmed: 0, atFault: 0, penalised: 0, doubts: {}, agree: 0, disagree: 0 };
    for (const r of all.results as unknown as Raw[]) {
      summary.total++;
      if (r.kind === "contact") {
        summary.contacts++;
        if (r.confirmed === 1) summary.confirmed++;
        if (r.fault) summary.atFault++;
        if (r.doubt) summary.doubts[r.doubt] = (summary.doubts[r.doubt] ?? 0) + 1;
      }
      if (parseCalls(r.calls).some((c) => c.kind === "time_penalty" || c.kind === "dq" || c.kind === "pits" || c.kind === "removed")) summary.penalised++;
      if (r.review === "agree") summary.agree++;
      if (r.review === "disagree") summary.disagree++;
    }
    return { status: 200, body: { ready: true, days, incidents: (list.results as unknown as Raw[]).map(rowOf), summary } };
  } catch (err) {
    if (missingTable(err)) return { status: 200, body: { ready: false, days, incidents: [], summary: null } };
    throw err;
  }
}

export async function adminIncident(db: D1Database, raceId: string, n: number): Promise<Answer> {
  if (!RACE_ID_RE.test(raceId) || !Number.isInteger(n) || n < 1) return fail("bad incident");
  const row = await db
    .prepare("SELECT race_id, n, kind, at_s, car_a, car_b, fault, calls, applied, review, created_ms, json_extract(data, '$.verdict.doubt') AS doubt, data FROM steward_incidents WHERE race_id = ? AND n = ?")
    .bind(raceId, n)
    .first<Raw & { data: string }>();
  if (!row) return fail("Not found", 404);
  let data: unknown = null;
  try {
    data = JSON.parse(row.data);
  } catch {
    data = null;
  }
  return { status: 200, body: { incident: { ...rowOf(row), data } } };
}

export async function adminReviewIncident(db: D1Database, raceId: string, n: number, request: Request): Promise<Answer> {
  if (!RACE_ID_RE.test(raceId) || !Number.isInteger(n) || n < 1) return fail("bad incident");
  const body = (await request.json().catch(() => null)) as { review?: unknown } | null;
  const review = body?.review === null ? null : (REVIEWS as readonly unknown[]).includes(body?.review) ? (body!.review as string) : undefined;
  if (review === undefined) return fail("review is agree, disagree or null");
  const done = await db.prepare("UPDATE steward_incidents SET review = ? WHERE race_id = ? AND n = ?").bind(review, raceId, n).run();
  if ((done.meta as { changes?: number }).changes === 0) return fail("Not found", 404);
  return { status: 200, body: { ok: true, review } };
}
