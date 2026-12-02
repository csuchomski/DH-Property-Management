// Messages between staff and owners or tenants. One page for every role: a list of conversations,
// the open conversation, and a form to start a new one. Each new message emails the other side.
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { FormMessage } from "../../components/Forms";
import { Loading } from "../../components/Status";
import { useAuth } from "../../lib/auth";
import { withBase } from "../../lib/base";
import { supabase } from "../../lib/supabase";
import { recountUnread as recount } from "../../lib/unread";
import { useQuery } from "../../lib/useQuery";

interface Thread {
  id: string;
  created_at: string;
  subject: string;
  owner_id: string | null;
  tenant_id: string | null;
  party_name: string;
  property_id: string | null;
  unit_id: string | null;
  work_order_id: string | null;
  place: string | null;
  status: "open" | "closed";
  last_message_at: string;
  last_preview: string;
  last_from_staff: boolean;
  last_read_staff_at: string | null;
  last_read_party_at: string | null;
}

interface Msg {
  id: string;
  created_at: string;
  author_name: string;
  from_staff: boolean;
  body: string;
}


function stamp(ts: string) {
  const d = new Date(ts);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) });
}
const longStamp = (ts: string) =>
  new Date(ts).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function unread(t: Thread, staff: boolean) {
  const last = new Date(t.last_message_at).getTime();
  if (staff) return !t.last_from_staff && t.status === "open" && last > new Date(t.last_read_staff_at ?? 0).getTime();
  return t.last_from_staff && last > new Date(t.last_read_party_at ?? 0).getTime();
}

export default function Messages() {
  const { profile } = useAuth();
  const staff = profile?.role === "staff";
  const [params, setParams] = useSearchParams();
  const current = params.get("t");
  const composing = params.has("new");
  const [show, setShow] = useState<"open" | "all">("open");
  const [search, setSearch] = useState("");

  const threads = useQuery<Thread[]>(
    async () => supabase.from("message_threads").select("*").order("last_message_at", { ascending: false }).limit(300),
    [],
  );
  // Keep the list fresh while the page is open.
  useEffect(() => {
    const t = window.setInterval(() => threads.reload(), 30_000);
    return () => window.clearInterval(t);
  }, [threads.reload]);

  const go = (next: Record<string, string | null>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(next)) if (v !== null) p.set(k, v);
    setParams(p);
  };

  const all = threads.data ?? [];
  const q = search.trim().toLowerCase();
  const shown = all.filter(
    (t) =>
      (!staff || show === "all" || t.status === "open" || t.id === current) &&
      (!q || `${t.subject} ${t.party_name} ${t.place ?? ""} ${t.last_preview}`.toLowerCase().includes(q)),
  );
  const selected = all.find((t) => t.id === current) ?? null;
  const pane = composing ? "new" : selected ? "thread" : "list";

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Messages</h1>
          <p className="sub">
            {staff
              ? "Conversations with owners and tenants. Each new message emails the other side; unanswered ones show on Today with a same-day target."
              : "Write to us any time. A person reads every message, usually the same business day, and you'll get an email when we reply. For emergencies, call."}
          </p>
        </div>
        <div className="controls">
          {!composing && (
            <button className="btn btn-primary" onClick={() => go({ new: "1" })}>
              New message
            </button>
          )}
        </div>
      </div>
      <Loading error={threads.error} loading={threads.loading && !threads.data} />

      {threads.data && (
        <div className={`msg-layout pane-${pane}`}>
          <aside className="msg-list card" aria-label="Conversations">
            {staff && (
              <div className="msg-tools">
                <div className="seg">
                  <button className={show === "open" ? "on" : ""} onClick={() => setShow("open")}>
                    Open
                  </button>
                  <button className={show === "all" ? "on" : ""} onClick={() => setShow("all")}>
                    All
                  </button>
                </div>
                <input type="search" placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search messages" />
              </div>
            )}
            {shown.length === 0 && <p className="muted" style={{ padding: "8px 4px" }}>{all.length ? "Nothing here." : "No messages yet."}</p>}
            <ul>
              {shown.map((t) => (
                <li key={t.id}>
                  <button className={`msg-row${t.id === current ? " on" : ""}${unread(t, staff) ? " unread" : ""}`} onClick={() => go({ t: t.id })}>
                    <span className="msg-row-top">
                      <b>{staff ? t.party_name : t.subject}</b>
                      <span className="muted">{stamp(t.last_message_at)}</span>
                    </span>
                    {staff && <span className="msg-row-subject">{t.subject}</span>}
                    <span className="muted msg-row-preview">
                      {t.last_from_staff ? (staff ? "You: " : "DH: ") : ""}
                      {t.last_preview}
                    </span>
                    {staff && t.status === "closed" && <span className="tag">Closed</span>}
                  </button>
                </li>
              ))}
            </ul>
          </aside>

          <section className="msg-main card">
            {pane === "new" && (
              <NewThread
                staff={staff}
                params={params}
                onCancel={() => go({})}
                onCreated={(id) => {
                  threads.reload();
                  go({ t: id });
                }}
              />
            )}
            {pane === "thread" && selected && (
              <ThreadView key={selected.id} t={selected} staff={staff} onBack={() => go({})} onChange={threads.reload} />
            )}
            {pane === "list" && (
              <p className="muted msg-empty">{all.length ? "Choose a conversation." : "Start a conversation with New message."}</p>
            )}
          </section>
        </div>
      )}
    </>
  );
}

function ThreadView({ t, staff, onBack, onChange }: { t: Thread; staff: boolean; onBack: () => void; onChange: () => void }) {
  const msgs = useQuery<Msg[]>(
    async () => supabase.from("messages").select("id, created_at, author_name, from_staff, body").eq("thread_id", t.id).order("created_at"),
    [t.id, t.last_message_at],
  );
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  // Opening a conversation marks it read.
  useEffect(() => {
    if (unread(t, staff)) void supabase.rpc("mark_thread_read", { p_thread: t.id }).then(() => {
      onChange();
      recount();
    });
  }, [t.id, t.last_message_at]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [msgs.data?.length]);

  async function send() {
    if (!body.trim()) return;
    setBusy(true);
    setError(null);
    const { error } = await supabase.rpc("post_message", { p_thread: t.id, p_body: body });
    setBusy(false);
    if (error) return setError(error.message);
    setBody("");
    onChange();
    msgs.reload();
    recount();
  }

  async function setStatus(status: "open" | "closed") {
    const { error } = await supabase.from("message_threads").update({ status }).eq("id", t.id);
    if (error) return setError(error.message);
    onChange();
    recount();
  }

  return (
    <div className="thread">
      <div className="thread-head">
        <button className="btn btn-ghost btn-xs msg-back" onClick={onBack}>
          ← All messages
        </button>
        <h2>{t.subject}</h2>
        <p className="muted sm">
          {staff && (
            <>
              <a href={withBase(t.owner_id ? `/portal/owners/${t.owner_id}` : `/portal/tenants/${t.tenant_id}`)}>{t.party_name}</a>
              {t.owner_id ? " (owner)" : " (tenant)"}
              {t.place ? " · " : ""}
            </>
          )}
          {t.place && (staff && t.property_id ? <a href={withBase(`/portal/properties/${t.property_id}`)}>{t.place}</a> : t.place)}
          {" · started "}
          {longStamp(t.created_at)}
        </p>
        {staff && (
          <div className="btn-row">
            {t.status === "open" ? (
              <button className="btn btn-ghost btn-xs" onClick={() => void setStatus("closed")} title="Takes it off Today without a reply">
                {t.last_from_staff ? "Close" : "Close, no reply needed"}
              </button>
            ) : (
              <button className="btn btn-ghost btn-xs" onClick={() => void setStatus("open")}>
                Reopen
              </button>
            )}
          </div>
        )}
      </div>

      <Loading error={msgs.error} loading={msgs.loading && !msgs.data} />
      <div className="bubbles">
        {msgs.data?.map((m) => {
          const mine = m.from_staff === staff;
          return (
            <div key={m.id} className={`bubble ${mine ? "mine" : "theirs"}`}>
              <div className="bubble-meta">
                <b>{mine ? "You" : m.from_staff ? `${m.author_name} · DH` : m.author_name}</b> · {longStamp(m.created_at)}
              </div>
              <div className="bubble-body">{m.body}</div>
            </div>
          );
        })}
        <div ref={end} />
      </div>

      <div className="reply">
        <FormMessage error={error} />
        <label className="field">
          <span>{t.status === "closed" && !staff ? "Reply (reopens the conversation)" : "Reply"}</span>
          <textarea
            rows={3}
            value={body}
            maxLength={5000}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void send();
            }}
          />
        </label>
        <div className="btn-row">
          <button className="btn btn-primary btn-sm" disabled={busy || !body.trim()} onClick={() => void send()}>
            {busy ? "Sending…" : "Send"}
          </button>
          <span className="muted sm">
            {staff ? `Emailed to ${t.party_name}.` : "We'll get an email right away."}
          </span>
        </div>
      </div>
    </div>
  );
}

interface Choices {
  owners: { id: string; name: string }[];
  tenants: { id: string; full_name: string }[];
  properties: { id: string; address: string; owner_id: string }[];
}

function NewThread({
  staff,
  params,
  onCancel,
  onCreated,
}: {
  staff: boolean;
  params: URLSearchParams;
  onCancel: () => void;
  onCreated: (id: string) => void;
}) {
  const { profile } = useAuth();
  const workOrder = params.get("work_order");
  const [to, setTo] = useState(params.get("owner") ? `o:${params.get("owner")}` : params.get("tenant") ? `t:${params.get("tenant")}` : "");
  const [property, setProperty] = useState(params.get("property") ?? "");
  const [subject, setSubject] = useState(params.get("subject") ?? "");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const choices = useQuery<Choices>(async () => {
    if (profile?.role === "tenant") return { data: { owners: [], tenants: [], properties: [] }, error: null };
    const [o, t, p] = await Promise.all([
      staff ? supabase.from("owners").select("id, name").order("name") : Promise.resolve({ data: [], error: null }),
      staff ? supabase.from("tenants").select("id, full_name").order("full_name") : Promise.resolve({ data: [], error: null }),
      supabase.from("properties").select("id, address, owner_id").order("address"),
    ]);
    const error = o.error ?? t.error ?? p.error;
    return error ? { data: null, error } : { data: { owners: o.data ?? [], tenants: t.data ?? [], properties: p.data ?? [] }, error: null };
  }, [staff, profile?.role]);
  // What a work order link is about, when we can read it.
  const wo = useQuery<{ number: string; title: string } | null>(
    async () =>
      workOrder ? supabase.from("work_orders").select("number, title").eq("id", workOrder).maybeSingle() : { data: null, error: null },
    [workOrder],
  );
  useEffect(() => {
    if (wo.data && !subject) setSubject(wo.data.title);
  }, [wo.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const c = choices.data;
  const ownerId = staff ? (to.startsWith("o:") ? to.slice(2) : null) : profile?.owner_id ?? null;
  const props = useMemo(() => (c?.properties ?? []).filter((p) => !ownerId || p.owner_id === ownerId), [c, ownerId]);
  const showProperty = profile?.role !== "tenant" && !workOrder && (!staff || !!ownerId) && props.length > 0;

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { data, error } = await supabase.rpc("start_thread", {
      p_subject: subject,
      p_body: body,
      p_property: showProperty && property ? property : null,
      p_unit: null,
      p_work_order: workOrder,
      p_owner: staff && to.startsWith("o:") ? to.slice(2) : null,
      p_tenant: staff && to.startsWith("t:") ? to.slice(2) : null,
    });
    setBusy(false);
    if (error) return setError(error.message);
    recount();
    onCreated(data as string);
  }

  return (
    <form className="form new-thread" onSubmit={(e) => void send(e)}>
      <h2>New message</h2>
      {!staff && (
        <p className="muted sm">
          Goes to the DH Property Management team.
          {profile?.role === "tenant" && " For a new repair, use the Maintenance page: it gets to the right person faster."}
        </p>
      )}
      <Loading error={choices.error} />
      {staff && c && (
        <label className="field">
          <span>To</span>
          <select required value={to} onChange={(e) => { setTo(e.target.value); setProperty(""); }}>
            <option value="">Choose an owner or tenant…</option>
            <optgroup label="Owners">
              {c.owners.map((o) => (
                <option key={o.id} value={`o:${o.id}`}>{o.name}</option>
              ))}
            </optgroup>
            <optgroup label="Tenants">
              {c.tenants.map((t) => (
                <option key={t.id} value={`t:${t.id}`}>{t.full_name}</option>
              ))}
            </optgroup>
          </select>
        </label>
      )}
      {workOrder && (
        <p className="notice sm">About {wo.data ? `work order ${wo.data.number}: ${wo.data.title}` : "your maintenance request"}</p>
      )}
      {showProperty && (
        <label className="field">
          <span>About a property (optional)</span>
          <select value={property} onChange={(e) => setProperty(e.target.value)}>
            <option value="">General</option>
            {props.map((p) => (
              <option key={p.id} value={p.id}>{p.address}</option>
            ))}
          </select>
        </label>
      )}
      <label className="field">
        <span>Subject</span>
        <input required maxLength={140} value={subject} onChange={(e) => setSubject(e.target.value)} />
      </label>
      <label className="field">
        <span>Message</span>
        <textarea required rows={6} maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} />
      </label>
      <FormMessage error={error} />
      <div className="btn-row">
        <button className="btn btn-primary" disabled={busy || !subject.trim() || !body.trim() || (staff && !to)}>
          {busy ? "Sending…" : "Send"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
