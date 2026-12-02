// "Problem, plan, price" alerts: one card per alert, with the owner's approve / decline / question
// buttons. Staff see the same card with tools to answer a question, record a phone answer or withdraw.
import { useState } from "react";
import { withBase } from "../lib/base";
import { dayDate, money } from "../lib/format";
import { supabase } from "../lib/supabase";
import { useQuery } from "../lib/useQuery";
import { FormMessage } from "./Forms";
import { Loading } from "./Status";

export type AlertTopic = "repair" | "tenant" | "notice" | "insurance" | "other";
export type AlertStatus = "awaiting" | "question" | "approved" | "declined" | "info" | "withdrawn";

export interface OwnerAlert {
  id: string;
  created_at: string;
  updated_at: string;
  owner_id: string;
  property_id: string | null;
  unit_id: string | null;
  work_order_id: string | null;
  topic: AlertTopic;
  title: string;
  problem: string;
  plan: string;
  price: number | null;
  price_note: string | null;
  needs_decision: boolean;
  respond_by: string | null;
  status: AlertStatus;
  response_note: string | null;
  responded_at: string | null;
  staff_reply: string | null;
  replied_at: string | null;
  owners?: { name: string } | null;
  properties?: { address: string } | null;
  units?: { label: string } | null;
  work_orders?: { number: string; status: string } | null;
}

export const ALERT_SELECT = "*, owners(name), properties(address), units(label), work_orders(number, status)";

export const TOPICS: { value: AlertTopic; label: string }[] = [
  { value: "repair", label: "Repair or replacement" },
  { value: "tenant", label: "Tenant issue" },
  { value: "notice", label: "City or legal notice" },
  { value: "insurance", label: "Insurance" },
  { value: "other", label: "Something else" },
];

const STATUS: Record<AlertStatus, { label: string; cls: string }> = {
  awaiting: { label: "Needs a decision", cls: "warn" },
  question: { label: "Question asked", cls: "warn" },
  approved: { label: "Approved", cls: "ok" },
  declined: { label: "Declined", cls: "flag" },
  info: { label: "Heads-up", cls: "" },
  withdrawn: { label: "Withdrawn", cls: "" },
};

export const isOpen = (a: OwnerAlert) => a.status === "awaiting" || a.status === "question";

const when = (ts: string) =>
  new Date(ts).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function priceText(a: Pick<OwnerAlert, "price" | "price_note" | "topic">) {
  if (a.price !== null && a.price !== undefined && String(a.price) !== "")
    return `${money(a.price)}${a.price_note ? ` (${a.price_note})` : ""}${a.topic === "repair" ? ", billed at cost with no markup" : ""}`;
  return a.price_note || "No cost expected";
}

export function placeOf(a: OwnerAlert) {
  if (!a.properties) return null;
  return `${a.properties.address}${a.units?.label ? ` — ${a.units.label}` : ""}`;
}

export function AlertCard({ a, staff, onDone }: { a: OwnerAlert; staff?: boolean; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [tool, setTool] = useState<"" | "answer" | "phone" | "withdraw">("");
  const st = STATUS[a.status];
  const place = placeOf(a);
  const open = isOpen(a);

  async function run(p: PromiseLike<{ error: { message: string } | null }>) {
    setBusy(true);
    setError(null);
    const { error } = await p;
    setBusy(false);
    if (error) return setError(error.message);
    setNote("");
    setReply("");
    setAsking(false);
    setTool("");
    onDone();
  }
  const respond = (r: "approve" | "decline" | "question") =>
    run(supabase.rpc("respond_owner_alert", { p_id: a.id, p_response: r, p_note: note.trim() || null }));
  const update = (patch: Partial<OwnerAlert>) => run(supabase.from("owner_alerts").update(patch).eq("id", a.id));

  return (
    <div className={`approval alert-card${open ? "" : " done"}`}>
      <div className="alert-top">
        <h3>{a.title}</h3>
        <span className={`tag ${st.cls}`}>{st.label}</span>
      </div>
      <p className="meta">
        {staff && a.owners ? `${a.owners.name} · ` : ""}
        {place ? `${place} · ` : ""}
        {TOPICS.find((t) => t.value === a.topic)?.label} · sent {when(a.created_at)}
        {a.work_orders ? ` · WO ${a.work_orders.number}` : ""}
        {open && a.respond_by ? ` · decide by ${dayDate(a.respond_by)}` : ""}
      </p>
      <dl className="ppp">
        <dt>The problem</dt>
        <dd>{a.problem}</dd>
        <dt>Our plan</dt>
        <dd>{a.plan}</dd>
        <dt>The price</dt>
        <dd>
          <b>{priceText(a)}</b>
        </dd>
      </dl>

      {a.response_note && (
        <p className="alert-thread">
          <b>{open ? "Question" : "Note"} from {staff ? "owner" : "you"}:</b> {a.response_note}
          {a.responded_at && <span className="muted"> · {when(a.responded_at)}</span>}
        </p>
      )}
      {a.staff_reply && (
        <p className="alert-thread">
          <b>{a.status === "withdrawn" ? "Why it was withdrawn" : "Our answer"}:</b> {a.staff_reply}
          {a.replied_at && <span className="muted"> · {when(a.replied_at)}</span>}
        </p>
      )}
      {!open && a.responded_at && a.status !== "withdrawn" && (
        <p className="muted sm">
          {a.status === "approved" ? "Approved" : "Declined"} {when(a.responded_at)}
        </p>
      )}

      <FormMessage error={error} />

      {/* Owner's buttons */}
      {open && !staff && a.status === "awaiting" && (
        <>
          {asking ? (
            <label className="field" style={{ marginTop: 10 }}>
              <span>Your question</span>
              <textarea rows={3} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} autoFocus />
            </label>
          ) : (
            <label className="field" style={{ marginTop: 10 }}>
              <span>Note to your manager (optional)</span>
              <input value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
            </label>
          )}
          <div className="btn-row">
            {asking ? (
              <>
                <button className="btn btn-primary btn-xs" disabled={busy || !note.trim()} onClick={() => void respond("question")}>
                  Send question
                </button>
                <button className="btn btn-ghost btn-xs" disabled={busy} onClick={() => setAsking(false)}>
                  Cancel
                </button>
              </>
            ) : (
              <>
                <button className="btn btn-pine btn-xs" disabled={busy} onClick={() => void respond("approve")}>
                  Approve{a.price !== null ? ` ${money(a.price)}` : ""}
                </button>
                <button className="btn btn-danger btn-xs" disabled={busy} onClick={() => void respond("decline")}>
                  Decline
                </button>
                <button className="btn btn-ghost btn-xs" disabled={busy} onClick={() => setAsking(true)}>
                  Ask a question
                </button>
              </>
            )}
          </div>
        </>
      )}
      {open && !staff && a.status === "question" && (
        <p className="muted sm" style={{ marginTop: 8 }}>
          We've got your question and will answer by email. You can decide once you've heard back.
        </p>
      )}

      {/* Staff tools */}
      {staff && (open || a.status === "info") && (
        <>
          <div className="btn-row">
            {a.status === "question" && (
              <button className="btn btn-primary btn-xs" onClick={() => setTool(tool === "answer" ? "" : "answer")}>
                Answer question
              </button>
            )}
            {open && (
              <button className="btn btn-ghost btn-xs" onClick={() => setTool(tool === "phone" ? "" : "phone")}>
                Record their answer
              </button>
            )}
            <button className="btn btn-ghost btn-xs" onClick={() => setTool(tool === "withdraw" ? "" : "withdraw")}>
              {open ? "Withdraw" : "Close"}
            </button>
          </div>
          {tool === "answer" && (
            <div className="alert-tool">
              <label className="field">
                <span>Your answer (emailed to the owner with the alert again, back for a decision)</span>
                <textarea rows={3} value={reply} maxLength={4000} onChange={(e) => setReply(e.target.value)} autoFocus />
              </label>
              <button className="btn btn-primary btn-xs" disabled={busy || !reply.trim()} onClick={() => void update({ staff_reply: reply.trim() })}>
                Send answer
              </button>
            </div>
          )}
          {tool === "phone" && (
            <div className="alert-tool">
              <label className="field">
                <span>What they said (for the record)</span>
                <input value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} placeholder="Approved by phone, Dec 2" />
              </label>
              <div className="btn-row">
                <button className="btn btn-pine btn-xs" disabled={busy} onClick={() => void respond("approve")}>
                  They approved
                </button>
                <button className="btn btn-danger btn-xs" disabled={busy} onClick={() => void respond("decline")}>
                  They declined
                </button>
              </div>
            </div>
          )}
          {tool === "withdraw" && (
            <div className="alert-tool">
              <label className="field">
                <span>{open ? "Why (included in the email to the owner)" : "Note (optional)"}</span>
                <input value={reply} maxLength={4000} onChange={(e) => setReply(e.target.value)} placeholder="The tenant paid in full" />
              </label>
              <button
                className="btn btn-danger btn-xs"
                disabled={busy}
                onClick={() => void update({ status: "withdrawn", ...(reply.trim() ? { staff_reply: reply.trim() } : {}) })}
              >
                {open ? "Withdraw and tell the owner" : "Close this heads-up"}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// A list of alerts, open ones first.
export function AlertList({ items, staff, onDone, empty }: { items: OwnerAlert[]; staff?: boolean; onDone: () => void; empty: string }) {
  if (items.length === 0) return <p className="muted">{empty}</p>;
  const sorted = [...items].sort((x, y) => Number(isOpen(y)) - Number(isOpen(x)) || y.created_at.localeCompare(x.created_at));
  return (
    <>
      {sorted.map((a) => (
        <AlertCard key={a.id} a={a} staff={staff} onDone={onDone} />
      ))}
    </>
  );
}

// Staff owner and property pages: their alerts, with a link to send a new one.
export function AlertsSection({ owner, property }: { owner?: string; property?: string }) {
  const alerts = useQuery<OwnerAlert[]>(async () => {
    let q = supabase.from("owner_alerts").select(ALERT_SELECT).order("created_at", { ascending: false }).limit(20);
    if (owner) q = q.eq("owner_id", owner);
    if (property) q = q.eq("property_id", property);
    return q;
  }, [owner, property]);
  const href = withBase(`/portal/alerts?${owner ? `owner=${owner}` : `property=${property}`}`);
  return (
    <div className="card">
      <div className="card-head">
        <h2>Owner alerts</h2>
        <a className="btn btn-ghost btn-sm" href={href}>
          Send an alert
        </a>
      </div>
      <Loading error={alerts.error} loading={alerts.loading && !alerts.data} />
      {alerts.data && <AlertList items={alerts.data} staff onDone={alerts.reload} empty="None sent yet." />}
    </div>
  );
}
