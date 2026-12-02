// Staff: write a "problem, plan, price" alert to an owner and follow it to a decision.
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Field, FormMessage } from "../../../components/Forms";
import { ALERT_SELECT, AlertList, isOpen, priceText, TOPICS, type AlertTopic, type OwnerAlert } from "../../../components/OwnerAlerts";
import { Loading } from "../../../components/Status";
import { dayDate } from "../../../lib/format";
import { supabase } from "../../../lib/supabase";
import { useQuery } from "../../../lib/useQuery";
import { useRefs } from "./useRefs";

interface Draft {
  owner_id: string;
  property_id: string;
  unit_id: string;
  work_order_id: string;
  topic: AlertTopic;
  title: string;
  problem: string;
  plan: string;
  price: string;
  price_note: string;
  needs_decision: boolean;
  respond_by: string;
}

const HINTS: Record<AlertTopic, { problem: string; plan: string }> = {
  repair: {
    problem: "The furnace failed inspection: the heat exchanger is cracked, which can leak carbon monoxide.",
    plan: "Replace it with a 96% efficient furnace from Badger Heating this week; space heaters for the tenant until then.",
  },
  tenant: {
    problem: "The tenant in unit B hasn't paid November rent and hasn't answered two notices.",
    plan: "Serve a 5-day notice Monday. If nothing by the 15th, file for eviction; we'll keep trying to work out a payment plan.",
  },
  notice: {
    problem: "The city cited the property for peeling paint on the garage (deadline Jan 15).",
    plan: "Scrape and repaint the garage trim before the deadline, weather permitting, and send the city photos.",
  },
  insurance: {
    problem: "Your landlord policy renews Jan 1 at $2,140, up 22%.",
    plan: "We'll get two competing quotes this week and send them to you before the renewal date.",
  },
  other: { problem: "What happened, in a sentence or two.", plan: "What we recommend, and when." },
};

export default function StaffAlerts() {
  const [params] = useSearchParams();
  const refs = useRefs();
  const blank = (): Draft => ({
    owner_id: params.get("owner") ?? "",
    property_id: params.get("property") ?? "",
    unit_id: "",
    work_order_id: params.get("work_order") ?? "",
    topic: "repair",
    title: "",
    problem: "",
    plan: "",
    price: "",
    price_note: "",
    needs_decision: true,
    respond_by: "",
  });
  const [d, setD] = useState<Draft>(blank);
  const [writing, setWriting] = useState(params.has("owner") || params.has("property"));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});
  const [show, setShow] = useState<"open" | "all">("open");

  const alerts = useQuery<OwnerAlert[]>(
    async () => supabase.from("owner_alerts").select(ALERT_SELECT).order("created_at", { ascending: false }).limit(300),
    [],
  );
  const wos = useQuery<{ id: string; number: string; title: string; property_id: string; status: string }[]>(
    async () =>
      supabase.from("work_orders").select("id, number, title, property_id, status").not("status", "in", "(closed,declined)").order("opened_on"),
    [],
  );

  const r = refs.data;
  // An owner given only a property (from a property page link).
  const ownerId = d.owner_id || (d.property_id && r?.propertyOwner.get(d.property_id)) || "";
  const props = useMemo(() => (r ? r.properties.filter((p) => !ownerId || r.propertyOwner.get(p.value) === ownerId) : []), [r, ownerId]);
  const units = useMemo(() => (r && d.property_id ? r.units.filter((u) => r.unitProperty.get(u.value) === d.property_id) : []), [r, d.property_id]);
  const woOpts = (wos.data ?? []).filter((w) => w.property_id === d.property_id);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => {
    setD((x) => {
      const n = { ...x, [k]: v };
      if (k === "owner_id") {
        if (n.property_id && r?.propertyOwner.get(n.property_id) !== v) n.property_id = "";
      }
      if (k === "owner_id" || k === "property_id") {
        n.unit_id = "";
        n.work_order_id = "";
      }
      return n;
    });
  };

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg({});
    const { error } = await supabase.from("owner_alerts").insert({
      owner_id: ownerId,
      property_id: d.property_id || null,
      unit_id: d.unit_id || null,
      work_order_id: d.work_order_id || null,
      topic: d.topic,
      title: d.title.trim(),
      problem: d.problem.trim(),
      plan: d.plan.trim(),
      price: d.price === "" ? null : Number(d.price),
      price_note: d.price_note.trim() || null,
      needs_decision: d.needs_decision,
      respond_by: d.needs_decision && d.respond_by ? d.respond_by : null,
    });
    setBusy(false);
    if (error) return setMsg({ error: error.message });
    const owner = r?.owners.find((o) => o.value === ownerId)?.label ?? "the owner";
    setMsg({ ok: `Sent to ${owner}. You'll get an email when they answer.` });
    setD({ ...blank(), owner_id: "", property_id: "", work_order_id: "" });
    setWriting(false);
    alerts.reload();
  }

  const items = alerts.data ?? [];
  const shown = show === "open" ? items.filter((a) => isOpen(a)) : items;
  const ready = ownerId && d.title.trim() && d.problem.trim() && d.plan.trim();
  const place = d.property_id
    ? `${r?.properties.find((p) => p.value === d.property_id)?.label.split(",")[0] ?? ""}${
        d.unit_id ? ` — ${units.find((u) => u.value === d.unit_id)?.label.split(" — ")[1] ?? ""}` : ""
      }`
    : null;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Owner alerts</h1>
          <p className="sub">
            For anything out of the ordinary: the problem, your plan and the price, in one email the owner can answer with one
            click. Goes to every owner, whatever their update setting.
          </p>
        </div>
        <div className="controls">
          {!writing && (
            <button className="btn btn-primary" onClick={() => setWriting(true)}>
              New alert
            </button>
          )}
        </div>
      </div>
      <FormMessage ok={msg.ok} error={msg.error} />
      <Loading error={refs.error} />

      {writing && r && (
        <div className="card">
          <h2>New alert</h2>
          <div className="alert-compose">
            <form className="form" onSubmit={(e) => void send(e)}>
              <div className="row">
                <Field label="Owner">
                  <select required value={ownerId} onChange={(e) => set("owner_id", e.target.value)}>
                    <option value="">Choose…</option>
                    {r.owners.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="What it's about">
                  <select value={d.topic} onChange={(e) => set("topic", e.target.value as AlertTopic)}>
                    {TOPICS.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <div className="row">
                <Field label="Property (optional)">
                  <select value={d.property_id} onChange={(e) => set("property_id", e.target.value)} disabled={!ownerId}>
                    <option value="">Not about one property</option>
                    {props.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Unit (optional)">
                  <select value={d.unit_id} onChange={(e) => set("unit_id", e.target.value)} disabled={!units.length}>
                    <option value="">Whole property</option>
                    {units.map((u) => (
                      <option key={u.value} value={u.value}>
                        {u.label}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              {woOpts.length > 0 && (
                <Field label="Work order (optional)" hint="If it's waiting on the owner's approval, their answer here settles it too.">
                  <select value={d.work_order_id} onChange={(e) => set("work_order_id", e.target.value)}>
                    <option value="">None</option>
                    {woOpts.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.number} · {w.title} ({w.status.replace("_", " ")})
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              <Field label="Headline" hint="Becomes the email subject.">
                <input required maxLength={140} value={d.title} onChange={(e) => set("title", e.target.value)} placeholder="Furnace needs replacing" />
              </Field>
              <Field label="The problem">
                <textarea required rows={3} maxLength={4000} value={d.problem} onChange={(e) => set("problem", e.target.value)} placeholder={HINTS[d.topic].problem} />
              </Field>
              <Field label="Our plan">
                <textarea required rows={3} maxLength={4000} value={d.plan} onChange={(e) => set("plan", e.target.value)} placeholder={HINTS[d.topic].plan} />
              </Field>
              <div className="row">
                <Field label="The price (optional)" hint="Leave blank if there's no cost.">
                  <input type="number" min="0" step="0.01" inputMode="decimal" value={d.price} onChange={(e) => set("price", e.target.value)} />
                </Field>
                <Field label="Price note (optional)" hint="“includes permit”, “$1,800 to $2,400”…">
                  <input maxLength={300} value={d.price_note} onChange={(e) => set("price_note", e.target.value)} />
                </Field>
              </div>
              <div className="row">
                <label className="check">
                  <input type="checkbox" checked={d.needs_decision} onChange={(e) => set("needs_decision", e.target.checked)} />
                  <span>Needs their decision</span>
                </label>
                {d.needs_decision && (
                  <Field label="Decide by (optional)">
                    <input type="date" value={d.respond_by} onChange={(e) => set("respond_by", e.target.value)} />
                  </Field>
                )}
              </div>
              <div className="btn-row">
                <button className="btn btn-primary" disabled={busy || !ready}>
                  {busy ? "Sending…" : "Send to owner"}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setWriting(false)}>
                  Cancel
                </button>
              </div>
            </form>
            <div className="email-preview" aria-label="Email preview">
              <p className="muted sm">What the owner gets</p>
              <p>
                <b>
                  {d.needs_decision ? "Needs your decision: " : "Heads-up: "}
                  {d.title || "Headline"}
                  {place ? ` · ${place}` : ""}
                </b>
              </p>
              {place && <p>Property: {place}</p>}
              <p>The problem: {d.problem || "…"}</p>
              <p>Our plan: {d.plan || "…"}</p>
              <p>
                The price:{" "}
                {priceText({ price: d.price === "" ? null : Number(d.price), price_note: d.price_note.trim() || null, topic: d.topic })}
                .
              </p>
              <p>
                {d.needs_decision
                  ? `We need your decision${d.respond_by ? ` by ${dayDate(d.respond_by)}` : ""}. Approve, decline or ask us a question in your portal.`
                  : "No decision needed. We're telling you so nothing is a surprise."}
              </p>
              <p className="btn-pill">Open the portal</p>
            </div>
          </div>
        </div>
      )}

      <div className="card">
        <div className="card-head">
          <h2>{show === "open" ? "Open" : "All alerts"}</h2>
          <div className="seg">
            <button className={show === "open" ? "on" : ""} onClick={() => setShow("open")}>
              Open ({items.filter(isOpen).length})
            </button>
            <button className={show === "all" ? "on" : ""} onClick={() => setShow("all")}>
              All ({items.length})
            </button>
          </div>
        </div>
        <Loading error={alerts.error} loading={alerts.loading && !alerts.data} />
        {alerts.data && (
          <AlertList
            items={shown}
            staff
            onDone={alerts.reload}
            empty={show === "open" ? "Nothing is waiting on an owner." : "No alerts yet."}
          />
        )}
      </div>
    </>
  );
}
