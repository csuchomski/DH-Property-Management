// Heads-up calendar items and leasing activity, shared by the staff Calendar, owner Overview and
// the staff owner and unit pages.
import { useState } from "react";
import { withBase } from "../lib/base";
import { dayDate, money, parseDate, todayISO } from "../lib/format";
import { supabase } from "../lib/supabase";
import { useQuery } from "../lib/useQuery";
import { FormMessage } from "./Forms";
import { Loading } from "./Status";

export interface HeadsUpItem {
  on_date: string;
  kind: string;
  title: string;
  detail: string;
  owner_id: string | null;
  owner_name: string | null;
  property_id: string | null;
  unit_id: string | null;
  href: string;
  staff_only: boolean;
}

export const KIND: Record<string, { label: string; cls: string }> = {
  freeze: { label: "Freeze", cls: "flag" },
  deposit_due: { label: "Deadline", cls: "flag" },
  decision_due: { label: "Decision", cls: "warn" },
  renters_insurance: { label: "Insurance", cls: "warn" },
  vendor_insurance: { label: "Vendor", cls: "warn" },
  lease_end: { label: "Lease end", cls: "" },
  renewal: { label: "Renewal", cls: "trade" },
  move_out: { label: "Move-out", cls: "" },
  available: { label: "Available", cls: "ok" },
};

const days = (iso: string) => Math.round((parseDate(iso).getTime() - parseDate(todayISO()).getTime()) / 86_400_000);

export function when(iso: string) {
  const n = days(iso);
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n === -1) return "Yesterday";
  if (n < 0) return `${-n} days ago`;
  if (n < 7) return `In ${n} days`;
  return `In ${n < 14 ? "1 week" : n < 60 ? `${Math.round(n / 7)} weeks` : `${Math.round(n / 30)} months`}`;
}

// Monday of the week an ISO date falls in.
function weekOf(iso: string) {
  const d = parseDate(iso);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}
function weekLabel(monday: Date) {
  const thisWeek = weekOf(todayISO()).getTime();
  const diff = Math.round((monday.getTime() - thisWeek) / (7 * 86_400_000));
  if (diff < 0) return "Earlier";
  if (diff === 0) return "This week";
  if (diff === 1) return "Next week";
  return `Week of ${monday.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}

export function HeadsUpList({ items, staff, showOwner, grouped }: { items: HeadsUpItem[]; staff?: boolean; showOwner?: boolean; grouped?: boolean }) {
  if (items.length === 0) return <p className="muted">Nothing coming up.</p>;
  const groups: { label: string; items: HeadsUpItem[] }[] = [];
  for (const i of items) {
    const label = grouped ? weekLabel(weekOf(i.on_date)) : "";
    if (!groups.length || groups[groups.length - 1].label !== label) groups.push({ label, items: [] });
    groups[groups.length - 1].items.push(i);
  }
  return (
    <div className="heads-up">
      {groups.map((g) => (
        <div key={g.label || "all"}>
          {grouped && <h3 className="hu-week">{g.label}</h3>}
          <ul>
            {g.items.map((i, n) => {
              const k = KIND[i.kind] ?? { label: i.kind, cls: "" };
              const past = days(i.on_date) < 0;
              const body = (
                <>
                  <span className="hu-date">
                    <b>{dayDate(i.on_date)}</b>
                    <span className="muted">{when(i.on_date)}</span>
                  </span>
                  <span className="hu-main">
                    <span className={`tag ${k.cls}`}>{k.label}</span> <b>{i.title}</b>
                    <span className="muted hu-detail">
                      {i.detail}
                      {showOwner && i.owner_name ? ` · ${i.owner_name}` : ""}
                    </span>
                  </span>
                </>
              );
              return (
                <li key={i.kind + i.on_date + n} className={past ? "past" : ""}>
                  {staff ? (
                    <a className="hu-row" href={withBase(`/portal${i.href}`)}>
                      {body}
                    </a>
                  ) : (
                    <div className="hu-row">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

// "Coming up" card for one owner (owner Overview, staff owner page).
export function ComingUp({ owner, staff, days: span = 90 }: { owner: string; staff?: boolean; days?: number }) {
  const q = useQuery<HeadsUpItem[]>(async () => supabase.rpc("heads_up", { p_days: span, p_owner: owner }), [owner, span]);
  const items = (q.data ?? []).filter((i) => staff || days(i.on_date) >= 0);
  return (
    <div className="card">
      <div className="card-head">
        <h2>Coming up</h2>
        <span className="muted sm">Next {span} days</span>
      </div>
      <Loading error={q.error} loading={q.loading && !q.data} />
      {q.data && <HeadsUpList items={items.slice(0, 12)} staff={staff} />}
      {items.length > 12 && <p className="muted sm">And {items.length - 12} more{staff ? " on the Calendar page" : ""}.</p>}
    </div>
  );
}

export interface Vacancy {
  unit_id: string;
  owner_id: string;
  place: string;
  asking_rent: number | null;
  available_on: string | null;
  listed_on: string | null;
  days_listed: number;
  inquiries_7: number;
  showings_7: number;
  no_shows_7: number;
  applications_7: number;
  inquiries: number;
  showings: number;
  applications: number;
}

const n = (x: number, one: string, many: string) => `${x} ${x === 1 ? one : many}`;

// Listed units with this week's activity (owner Overview, staff owner page).
export function LeasingCard({ owner, staff }: { owner: string; staff?: boolean }) {
  const q = useQuery<Vacancy[]>(async () => supabase.rpc("vacancy_report", { p_owner: owner }), [owner]);
  if (!q.data?.length && !q.error) return null;
  return (
    <div className="card">
      <div className="card-head">
        <h2>Leasing</h2>
        <span className="muted sm">Listed units, updated as showings happen</span>
      </div>
      <Loading error={q.error} />
      <div className="leasing">
        {q.data?.map((v) => (
          <div key={v.unit_id} className="leasing-unit">
            <div className="leasing-top">
              <b>{staff ? <a href={withBase(`/portal/units/${v.unit_id}`)}>{v.place}</a> : v.place}</b>
              <span className="muted">
                {v.asking_rent !== null ? `${money(v.asking_rent)} · ` : ""}listed {v.days_listed === 0 ? "today" : n(v.days_listed, "day", "days")}
              </span>
            </div>
            <div className="leasing-nums">
              <span><b>{v.inquiries_7}</b> {v.inquiries_7 === 1 ? "inquiry" : "inquiries"}</span>
              <span><b>{v.showings_7}</b> {v.showings_7 === 1 ? "showing" : "showings"}</span>
              <span><b>{v.applications_7}</b> {v.applications_7 === 1 ? "application" : "applications"}</span>
              <span className="muted">this week</span>
            </div>
            <p className="muted sm">
              Since listing: {n(v.inquiries, "inquiry", "inquiries")}, {n(v.showings, "showing", "showings")},{" "}
              {n(v.applications, "application", "applications")}
              {v.no_shows_7 ? ` · ${n(v.no_shows_7, "no-show", "no-shows")} this week` : ""}
              {v.days_listed >= 21 && v.applications === 0 ? " · Three weeks without an application: we'll send a price or marketing recommendation." : ""}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

interface Activity {
  id: string;
  kind: "inquiry" | "showing" | "no_show";
  happened_on: string;
  note: string | null;
}
const ACT_LABEL = { inquiry: "Inquiry", showing: "Showing", no_show: "No-show" };

// Staff unit page: log inquiries and showings in one click.
export function LeasingLog({ unitId, listed }: { unitId: string; listed: boolean }) {
  const stats = useQuery<Vacancy[]>(async () => supabase.rpc("vacancy_report"), [unitId]);
  const log = useQuery<Activity[]>(
    async () =>
      supabase.from("leasing_activity").select("id, kind, happened_on, note").eq("unit_id", unitId).order("happened_on", { ascending: false }).order("created_at", { ascending: false }).limit(40),
    [unitId],
  );
  const [note, setNote] = useState("");
  const [date, setDate] = useState(todayISO());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const v = stats.data?.find((x) => x.unit_id === unitId);

  async function add(kind: Activity["kind"]) {
    setBusy(true);
    setError(null);
    const { error } = await supabase.from("leasing_activity").insert({ unit_id: unitId, kind, happened_on: date, note: note.trim() || null });
    setBusy(false);
    if (error) return setError(error.message);
    setNote("");
    log.reload();
    stats.reload();
  }
  async function remove(id: string) {
    const { error } = await supabase.from("leasing_activity").delete().eq("id", id);
    if (error) return setError(error.message);
    log.reload();
    stats.reload();
  }

  if (!listed && !log.data?.length) return null;
  return (
    <div className="card">
      <div className="card-head">
        <h2>Leasing activity</h2>
        {v && (
          <span className="muted sm">
            Listed {v.days_listed === 0 ? "today" : n(v.days_listed, "day", "days")} · this week {n(v.inquiries_7, "inquiry", "inquiries")},{" "}
            {n(v.showings_7, "showing", "showings")}, {n(v.applications_7, "application", "applications")}
          </span>
        )}
      </div>
      <p className="muted sm">
        Owners see these counts on their Overview and in the Monday summary. Applications from the website count on their own.
      </p>
      {listed && (
        <div className="leasing-add">
          <input type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} aria-label="Date" />
          <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional): name, how they found it…" aria-label="Note" />
          <div className="btn-row">
            <button className="btn btn-primary btn-xs" disabled={busy} onClick={() => void add("inquiry")}>+ Inquiry</button>
            <button className="btn btn-primary btn-xs" disabled={busy} onClick={() => void add("showing")}>+ Showing</button>
            <button className="btn btn-ghost btn-xs" disabled={busy} onClick={() => void add("no_show")}>+ No-show</button>
          </div>
        </div>
      )}
      <FormMessage error={error ?? log.error} />
      {!!log.data?.length && (
        <ul className="leasing-log">
          {log.data.map((a) => (
            <li key={a.id}>
              <span className="muted">{dayDate(a.happened_on)}</span>
              <b>{ACT_LABEL[a.kind]}</b>
              <span className="muted">{a.note}</span>
              <button className="link-btn" onClick={() => void remove(a.id)} aria-label="Remove">
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
