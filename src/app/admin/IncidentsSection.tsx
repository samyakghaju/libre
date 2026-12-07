"use client";

/**
 * Online race control's incidents in the owner's dashboard (/admin): what race control judged in the open races,
 * what it called (or, while it only logs, would have called), and the two cars from above around the moment. The
 * owner marks each call right or wrong; those marks say whether race control is ready to apply its calls
 * (STEWARD_MODE "enforce").
 */
import { useCallback, useEffect, useState } from "react";
import { Button, Segmented } from "@/components/ui";
import { Icon } from "@/components/ui/icons";
import type { IncidentRow, IncidentSummary } from "../../../cloudflare/api/steward-log";
import { readAdmin, sendAdmin } from "./admin-fetch";
import { Card, NOTE, Section, Tile, Tiles } from "./admin-ui";
import { ClipViewer, type ClipCar } from "./ClipViewer";

type Filter = "open" | "all" | "disagree";
const CAR_COLORS = ["#ff6b6b", "#4cc9f0", "#c3a6ff", "#ffd166"];

interface ListBody {
  ready: boolean;
  days: number;
  incidents: IncidentRow[];
  summary: IncidentSummary | null;
}

interface IncidentData {
  a: string;
  b?: string;
  verdict?: Record<string, unknown>;
  consequence?: Record<string, { spun: boolean; slowed: boolean; off: boolean; out: boolean }>;
  points?: Record<string, number>;
  samples?: Record<string, number[][]>;
  cars?: Record<string, { name: string; code: string }>;
}

const KIND_LABELS: Record<string, string> = { contact: "Contact", wrong_way: "Wrong way", blocking: "Stopped on the road", weaving: "Weaving", blue_flag: "Blue flag" };

const callText = (c: IncidentRow["calls"][number], name: (peer: string) => string) =>
  `${name(c.peer)}: ${c.kind.replace("_", " ")}${c.seconds ? ` ${c.seconds} s` : ""}${c.reason && c.kind !== "nfa" ? ` (${c.reason.replace("_", " ")})` : ""}`;

const when = (ms: number) => new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

export function IncidentsSection({ adminKey }: { adminKey: string }) {
  const [filter, setFilter] = useState<Filter>("open");
  const [body, setBody] = useState<ListBody | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<{ raceId: string; n: number } | null>(null);
  const [detail, setDetail] = useState<(IncidentRow & { data: IncidentData | null }) | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    const review = filter === "open" ? "open" : filter === "disagree" ? "disagree" : "all";
    return readAdmin<ListBody>(`/admin/incidents?days=14&review=${review}`, adminKey).then((res) => {
      if (res.state === "ok") {
        setBody(res.body);
        setError(null);
      } else setError(res.state === "busy" ? "Too many requests. Wait a moment and refresh." : "Couldn't load race control's incidents.");
    });
  }, [adminKey, filter]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!selected) {
      setDetail(null);
      return;
    }
    let alive = true;
    void readAdmin<{ incident: IncidentRow & { data: IncidentData | null } }>(`/admin/incidents/${selected.raceId}/${selected.n}`, adminKey).then((res) => {
      if (alive && res.state === "ok") setDetail(res.body.incident);
    });
    return () => {
      alive = false;
    };
  }, [selected, adminKey]);

  const mark = async (review: "agree" | "disagree" | null) => {
    if (!detail || saving) return;
    setSaving(true);
    const res = await sendAdmin<{ ok: boolean }>(`/admin/incidents/${detail.raceId}/${detail.n}`, adminKey, { method: "POST", body: { review } });
    setSaving(false);
    if (res.state === "ok") {
      setDetail({ ...detail, review });
      void load();
    }
  };

  const s = body?.summary ?? null;
  const name = (peer: string) => {
    const car = detail?.data?.cars?.[peer];
    return car ? `${car.code} ${car.name}` : peer;
  };
  const clipCars: ClipCar[] = detail?.data?.samples
    ? Object.entries(detail.data.samples).map(([peer, samples], i) => ({
        id: peer,
        label: detail.data?.cars?.[peer]?.code ?? peer.slice(0, 6),
        color: CAR_COLORS[i % CAR_COLORS.length],
        samples,
      }))
    : [];

  return (
    <Section
      id="race-control"
      title="Race control"
      intro="What race control judged in the open races, and what it called. While it only logs (STEWARD_MODE log), nothing it calls is applied: mark each call right or wrong, and switch it to enforce once the wrong ones are rare."
    >
      {error ? <p className={NOTE}>{error}</p> : null}
      {body && !body.ready ? <p className={NOTE}>Race control's log shows once the database has migration 0013.</p> : null}
      {s ? (
        <Tiles>
          <Tile label="Contacts judged" value={String(s.contacts)} note={`${s.confirmed} confirmed by both cars' states`} />
          <Tile label="A car at fault" value={String(s.atFault)} note={`${Object.entries(s.doubts).map(([k, v]) => `${v} ${k.replace("_", " ")}`).join(", ") || "no doubts"}`} />
          <Tile label="Penalty or worse" value={String(s.penalised)} note={`of ${s.total} incidents in ${body?.days ?? 14} days`} />
          <Tile label="Your marks" value={`${s.agree} / ${s.disagree}`} note="right / wrong" />
        </Tiles>
      ) : null}
      {body?.ready ? (
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <Card
            title="Incidents"
            aside={
              <Segmented
                aria-label="Which incidents"
                size="sm"
                value={filter}
                onChange={setFilter}
                options={[
                  { id: "open", label: "Not marked" },
                  { id: "disagree", label: "Marked wrong" },
                  { id: "all", label: "All" },
                ]}
              />
            }
          >
            {body.incidents.length === 0 ? (
              <p className={NOTE}>Nothing here.</p>
            ) : (
              <ul className="m-0 flex max-h-[560px] list-none flex-col divide-y divide-white/5 overflow-y-auto p-0">
                {body.incidents.map((i) => {
                  const on = selected?.raceId === i.raceId && selected.n === i.n;
                  const pen = i.calls.find((c) => c.kind !== "nfa" && c.kind !== "investigation");
                  return (
                    <li key={`${i.raceId}-${i.n}`}>
                      <button
                        type="button"
                        onClick={() => setSelected({ raceId: i.raceId, n: i.n })}
                        className={`flex w-full flex-col items-start gap-0.5 px-1 py-2 text-left ${on ? "bg-white/5" : "hover:bg-white/[0.03]"}`}
                      >
                        <span className="flex w-full items-center justify-between gap-2 text-[13px] font-semibold text-lc-chalk">
                          <span>
                            {KIND_LABELS[i.kind] ?? i.kind} · {i.carA}
                            {i.carB ? ` / ${i.carB}` : ""}
                          </span>
                          <span className="lc-mono text-[11px] text-lc-slate">{i.review === "agree" ? "right" : i.review === "disagree" ? "wrong" : ""}</span>
                        </span>
                        <span className="lc-hint">
                          {when(i.createdMs)} · {i.atS.toFixed(1)} s · {i.fault ? `fault ${i.fault}` : i.doubt ? `no fault (${i.doubt.replace("_", " ")})` : "no fault"}
                          {pen ? ` · ${pen.kind.replace("_", " ")}${pen.seconds ? ` ${pen.seconds} s` : ""}` : ""}
                          {i.applied ? " · applied" : ""}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
          <Card title={detail ? `${KIND_LABELS[detail.kind] ?? detail.kind} at ${detail.atS.toFixed(1)} s` : "Incident"} aside={detail ? detail.raceId : undefined}>
            {!detail ? (
              <p className={NOTE}>Pick an incident to see the cars around it.</p>
            ) : (
              <div className="flex flex-col gap-3">
                {clipCars.length > 0 ? <ClipViewer cars={clipCars} /> : <p className={NOTE}>No states were kept with this incident.</p>}
                <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]">
                  <dt className="text-lc-slate">Cars</dt>
                  <dd className="m-0 text-lc-chalk">
                    {name(detail.data?.a ?? "")}
                    {detail.data?.b ? ` (behind) / ${name(detail.data.b)}` : ""}
                  </dd>
                  {detail.data?.verdict ? (
                    <>
                      <dt className="text-lc-slate">Verdict</dt>
                      <dd className="m-0 text-lc-chalk">
                        {String(detail.data.verdict.reason)}
                        {detail.data.verdict.punt ? " · punt" : ""}
                        {detail.data.verdict.brakeTest ? " · the car ahead braked hard where nobody brakes" : ""}
                        {detail.data.verdict.doubt ? ` · doubt: ${String(detail.data.verdict.doubt)}` : ""}
                      </dd>
                      <dt className="text-lc-slate">Facts</dt>
                      <dd className="lc-mono m-0 text-[12px] text-lc-chalk">
                        closing {String(detail.data.verdict.impactMs)} m/s · gap along {String(detail.data.verdict.dsM)} m · across {String(detail.data.verdict.latGapM)} m · across speeds{" "}
                        {String(detail.data.verdict.aLatSpeedMs)} / {String(detail.data.verdict.bLatSpeedMs)} m/s · brakes {String(detail.data.verdict.aBrake)} / {String(detail.data.verdict.bBrake)}
                      </dd>
                    </>
                  ) : null}
                  {detail.data?.consequence ? (
                    <>
                      <dt className="text-lc-slate">After it</dt>
                      <dd className="m-0 text-lc-chalk">
                        {Object.entries(detail.data.consequence)
                          .map(([peer, c]) => `${name(peer)}: ${[c.spun && "spun", c.slowed && "knocked slow", c.off && "off the track", c.out && "out"].filter(Boolean).join(", ") || "carried on"}`)
                          .join(" · ")}
                      </dd>
                    </>
                  ) : null}
                  <dt className="text-lc-slate">{detail.applied ? "Called" : "Would call"}</dt>
                  <dd className="m-0 text-lc-chalk">{detail.calls.length ? detail.calls.map((c) => callText(c, name)).join(" · ") : "Nothing"}</dd>
                  {detail.data?.points ? (
                    <>
                      <dt className="text-lc-slate">Rating points</dt>
                      <dd className="m-0 text-lc-chalk">
                        {Object.entries(detail.data.points)
                          .map(([peer, p]) => `${name(peer)} ${p}`)
                          .join(" · ")}
                      </dd>
                    </>
                  ) : null}
                </dl>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant={detail.review === "agree" ? "primary" : "secondary"} icon={<Icon name="success" />} disabled={saving} onClick={() => void mark(detail.review === "agree" ? null : "agree")}>
                    Right call
                  </Button>
                  <Button size="sm" variant={detail.review === "disagree" ? "primary" : "secondary"} icon={<Icon name="error" />} disabled={saving} onClick={() => void mark(detail.review === "disagree" ? null : "disagree")}>
                    Wrong call
                  </Button>
                </div>
              </div>
            )}
          </Card>
        </div>
      ) : null}
    </Section>
  );
}
