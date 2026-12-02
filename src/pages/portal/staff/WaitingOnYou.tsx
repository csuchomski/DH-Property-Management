// Response-time tracker: everything waiting on staff, colored by how close it is to its target,
// plus the real response numbers for the last 30 and 90 days.
import { useEffect, useState } from "react";
import { FormMessage } from "../../../components/Forms";
import { Loading } from "../../../components/Status";
import { withBase } from "../../../lib/base";
import { supabase } from "../../../lib/supabase";
import { useQuery } from "../../../lib/useQuery";

type Kind = "ack" | "stale" | "owner" | "lead" | "application" | "deposit" | "alert_question" | "alert_decision" | "message";

interface Item {
  kind: Kind;
  ref_id: string;
  title: string;
  detail: string;
  href: string;
  since: string;
  due: string;
}

interface Stat {
  kind: "maintenance" | "leads" | "messages";
  responded: number;
  median_minutes: number | null;
  on_time: number;
  still_waiting: number;
}

const LABEL: Record<Kind, string> = {
  ack: "Acknowledge request",
  stale: "Needs an update",
  owner: "Waiting on owner",
  lead: "New quote request",
  application: "New application",
  deposit: "Deposit statement due",
  alert_question: "Owner asked a question",
  alert_decision: "Owner decision pending",
  message: "Unanswered message",
};

// What one click does for each kind (all simple updates staff already has rights to).
const ACTION: Partial<Record<Kind, { label: string; run: (id: string) => PromiseLike<{ error: { message: string } | null }> }>> = {
  ack: { label: "Acknowledge", run: (id) => supabase.from("work_orders").update({ acknowledged_at: new Date().toISOString() }).eq("id", id) },
  stale: { label: "Still on track", run: (id) => supabase.from("work_orders").update({ updated_at: new Date().toISOString() }).eq("id", id) },
  owner: { label: "I nudged them", run: (id) => supabase.from("work_orders").update({ updated_at: new Date().toISOString() }).eq("id", id) },
  lead: { label: "Mark contacted", run: (id) => supabase.from("quote_requests").update({ status: "contacted" }).eq("id", id) },
  alert_decision: { label: "I nudged them", run: (id) => supabase.from("owner_alerts").update({ updated_at: new Date().toISOString() }).eq("id", id) },
  message: { label: "No reply needed", run: (id) => supabase.from("message_threads").update({ status: "closed" }).eq("id", id) },
  application: { label: "Start screening", run: (id) => supabase.from("rental_applications").update({ status: "screening" }).eq("id", id) },
};

// "2h 15m", "3d 4h"
export function span(ms: number) {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h${m % 60 ? ` ${m % 60}m` : ""}`;
  const d = Math.floor(h / 24);
  return `${d}d${h % 24 ? ` ${h % 24}h` : ""}`;
}

function state(item: Item, now: number): "late" | "soon" | "ok" {
  const since = new Date(item.since).getTime();
  const due = new Date(item.due).getTime();
  if (now >= due) return "late";
  const window = Math.max(due - since, 1);
  return due - now <= Math.min(window * 0.25, 4 * 3600_000) ? "soon" : "ok";
}

export default function WaitingOnYou() {
  const queue = useQuery<Item[]>(async () => supabase.rpc("staff_queue"), []);
  const stats = useQuery<{ d30: Stat[]; d90: Stat[] }>(async () => {
    const [a, b] = await Promise.all([supabase.rpc("response_stats", { p_days: 30 }), supabase.rpc("response_stats", { p_days: 90 })]);
    const error = a.error ?? b.error;
    return error ? { data: null, error } : { data: { d30: (a.data ?? []) as Stat[], d90: (b.data ?? []) as Stat[] }, error: null };
  }, []);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Times tick every minute; the list refreshes every five.
  useEffect(() => {
    let n = 0;
    const t = window.setInterval(() => {
      setNow(Date.now());
      if (++n % 5 === 0) queue.reload();
    }, 60_000);
    return () => window.clearInterval(t);
  }, [queue.reload]);

  async function act(item: Item) {
    const a = ACTION[item.kind];
    if (!a) return;
    setBusy(item.ref_id + item.kind);
    setError(null);
    const res = await a.run(item.ref_id);
    setBusy(null);
    if (res.error) return setError(res.error.message);
    queue.reload();
    stats.reload();
  }

  const items = [...(queue.data ?? [])]
    .map((i) => ({ ...i, st: state(i, now) }))
    .sort((a, b) => ({ late: 0, soon: 1, ok: 2 })[a.st] - ({ late: 0, soon: 1, ok: 2 })[b.st] || a.due.localeCompare(b.due));
  const late = items.filter((i) => i.st === "late").length;

  return (
    <>
      <div className="card waiting">
        <div className="card-head">
          <h2>Waiting on you</h2>
          <span className={late ? "tag flag" : "tag ok"}>
            {items.length === 0 ? "All caught up" : late ? `${late} late · ${items.length} total` : `${items.length} on track`}
          </span>
        </div>
        <FormMessage error={error} />
        <Loading error={queue.error} loading={queue.loading && !queue.data} />
        {queue.data && items.length === 0 && <p className="muted">Nothing is waiting on you. Nice.</p>}
        <ul className="queue">
          {items.map((i) => {
            const a = ACTION[i.kind];
            const due = new Date(i.due).getTime();
            return (
              <li key={i.kind + i.ref_id} className={`q-${i.st}`}>
                <span className="q-dot" aria-hidden="true" />
                <div className="q-main">
                  <span className="q-kind">{LABEL[i.kind]}</span>
                  <b>{i.title}</b>
                  <span className="muted q-detail">{i.detail}</span>
                </div>
                <div className="q-time">
                  <b>{i.st === "late" ? `Late by ${span(now - due)}` : `Due in ${span(due - now)}`}</b>
                  <span className="muted">waiting {span(now - new Date(i.since).getTime())}</span>
                </div>
                <div className="q-actions">
                  {a && (
                    <button className="btn btn-primary btn-xs" disabled={busy !== null} onClick={() => void act(i)}>
                      {busy === i.ref_id + i.kind ? "…" : a.label}
                    </button>
                  )}
                  <a className="btn btn-ghost btn-xs" href={withBase(`/portal${i.href}`)}>
                    Open
                  </a>
                </div>
              </li>
            );
          })}
        </ul>
        <p className="muted" style={{ fontSize: ".82rem", marginTop: 10 }}>
          Targets: emergency requests acknowledged within 1 hour, others within 8; open repairs updated every 3 days (urgent:
          daily); owners nudged after 2 days on a bid or alert (or by its decide-by date); owner questions answered within a day; messages answered within 8 hours; leads answered within a day; deposit statements 21 days after move-out.
          Acknowledging a tenant's request emails them that a person has it.
        </p>
      </div>
      <ResponseStats stats={stats.data} error={stats.error} />
    </>
  );
}

function ResponseStats({ stats, error }: { stats: { d30: Stat[]; d90: Stat[] } | null; error: string | null }) {
  if (error) return <Loading error={error} />;
  if (!stats) return null;
  const line = (rows: Stat[], kind: Stat["kind"]) => {
    const s = rows.find((r) => r.kind === kind);
    if (!s || s.responded + s.still_waiting === 0) return <span className="muted">No requests yet</span>;
    const total = s.responded + s.still_waiting;
    return (
      <>
        <b>{s.median_minutes !== null ? span(Number(s.median_minutes) * 60000) : "—"}</b>
        <small>
          median · {s.on_time} of {total} on time
          {s.still_waiting ? ` · ${s.still_waiting} waiting` : ""}
        </small>
      </>
    );
  };
  return (
    <div className="stats" style={{ marginTop: 18 }}>
      <div>
        <span>Maintenance · 30 days</span>
        {line(stats.d30, "maintenance")}
      </div>
      <div>
        <span>Maintenance · 90 days</span>
        {line(stats.d90, "maintenance")}
      </div>
      <div>
        <span>Leads · 30 days</span>
        {line(stats.d30, "leads")}
      </div>
      <div>
        <span>Leads · 90 days</span>
        {line(stats.d90, "leads")}
      </div>
      <div>
        <span>Messages · 30 days</span>
        {line(stats.d30, "messages")}
      </div>
      <div>
        <span>Messages · 90 days</span>
        {line(stats.d90, "messages")}
      </div>
    </div>
  );
}
