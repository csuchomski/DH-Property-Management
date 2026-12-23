// One lease: the unit and tenants it joins, its terms, the signed lease shown in the page,
// every document on it, rent and other payments, and the move-out.
import { useState } from "react";
import { useParams } from "react-router-dom";
import { DocPreview, DocumentsPanel } from "../../../components/DocViewer";
import { UploadForm } from "../../../components/Documents";
import { FormMessage } from "../../../components/Forms";
import { LeaseTag, Loading } from "../../../components/Status";
import { withBase } from "../../../lib/base";
import { KIND_LABEL, staffDelete, staffUpload, type DocumentKind, type DocumentRow } from "../../../lib/documents";
import { acct, fullDate, money, parseDate, shortDate, todayISO } from "../../../lib/format";
import { supabase } from "../../../lib/supabase";
import { CATEGORY_LABEL, LEASE_STATUS_LABEL, type LeaseStatus, type Transaction } from "../../../lib/types";
import { useQuery } from "../../../lib/useQuery";
import { useRefs } from "./useRefs";
import { useStickyHead } from "../../../lib/useStickyHead";

interface TenantInfo {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
}

interface LeaseFull {
  id: string;
  unit_id: string;
  start_date: string;
  end_date: string | null;
  rent: number;
  deposit: number;
  late_fee: number;
  grace_days: number;
  status: LeaseStatus;
  notice_date: string | null;
  units: {
    id: string;
    label: string;
    beds: number | null;
    baths: number | null;
    property_id: string;
    properties: { id: string; address: string; city: string; owners: { id: string; name: string } | null } | null;
  } | null;
  lease_tenants: { tenants: TenantInfo | null }[];
}

interface MoveOut {
  move_out_date: string;
  forwarding_address: string | null;
  walkthrough_on: string | null;
  deposit_refund: number | null;
  deposit_withheld: number | null;
  deposit_statement_sent_on: string | null;
}

interface Data {
  lease: LeaseFull;
  docs: DocumentRow[];
  txns: Transaction[];
  moveOut: MoveOut | null;
}

const LEASE_KINDS: DocumentKind[] = ["lease", "addendum", "move_in_checklist", "move_out_checklist", "renters_insurance", "deposit_statement", "other"];

export default function StaffLease() {
  const { id = "" } = useParams();
  const data = useQuery<Data>(async () => {
    const [l, d, t, m] = await Promise.all([
      supabase
        .from("leases")
        .select("*, units(id, label, beds, baths, property_id, properties(id, address, city, owners(id, name))), lease_tenants(tenants(id, full_name, email, phone))")
        .eq("id", id)
        .single(),
      supabase.from("documents").select("*").eq("lease_id", id).order("created_at", { ascending: false }),
      supabase.from("transactions").select("*").eq("lease_id", id).order("txn_date", { ascending: false }).limit(60),
      supabase.from("move_outs").select("*").eq("lease_id", id).maybeSingle(),
    ]);
    const error = l.error ?? d.error ?? t.error ?? m.error;
    if (error) return { data: null, error };
    return {
      data: {
        lease: l.data as unknown as LeaseFull,
        docs: (d.data ?? []) as DocumentRow[],
        txns: (t.data ?? []) as Transaction[],
        moveOut: (m.data as MoveOut | null) ?? null,
      },
      error: null,
    };
  }, [id]);

  if (!data.data) return <Loading error={data.error} loading={data.loading} />;
  return <LeaseView key={data.data.lease.id} d={data.data} reload={data.reload} />;
}

function LeaseView({ d, reload }: { d: Data; reload: () => void }) {
  const head = useStickyHead();
  const l = d.lease;
  const u = l.units;
  const p = u?.properties;
  const place = `${p?.address ?? ""}${u?.label ? ` — ${u.label}` : ""}`;
  const tenants = l.lease_tenants.map((x) => x.tenants).filter((t): t is TenantInfo => !!t);
  const paper = d.docs.filter((x) => x.kind === "lease" || x.kind === "addendum").sort((a, b) => Number(b.kind === "lease") - Number(a.kind === "lease") || b.created_at.localeCompare(a.created_at));
  const [shown, setShown] = useState<string | null>(paper[0]?.id ?? null);
  const [editing, setEditing] = useState(false);
  const [uploading, setUploading] = useState(paper.length === 0);
  const [error, setError] = useState<string | null>(null);
  const current = paper.find((x) => x.id === shown) ?? paper[0] ?? null;

  const daysLeft = l.end_date ? Math.round((parseDate(l.end_date).getTime() - parseDate(todayISO()).getTime()) / 86_400_000) : null;
  const rentPaid = d.txns.filter((t) => t.category === "rent" && t.kind === "receipt");
  const year = todayISO().slice(0, 4);
  const paidThisYear = rentPaid.filter((t) => t.txn_date.startsWith(year)).reduce((s, t) => s + Number(t.amount), 0);

  async function upload(v: { file: File; title: string; kind: DocumentKind; expiresOn: string | null }) {
    await staffUpload({ leaseId: l.id }, v.file, { kind: v.kind, title: v.title, expiresOn: v.expiresOn });
    setUploading(false);
    reload();
  }
  async function remove(doc: DocumentRow) {
    try {
      await staffDelete(doc);
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <>
      <div ref={head.ref} className={head.className}>
        <div>
          <p className="crumbs">
            <a href={withBase("/portal/leases")}>Leases</a> /
          </p>
          <h1>{place || "Lease"}</h1>
          <p className="sub">
            {tenants.length ? tenants.map((t) => t.full_name).join(", ") : "No tenant attached"} · {fullDate(l.start_date)} –{" "}
            {l.end_date ? fullDate(l.end_date) : "month to month"} · <LeaseTag status={l.status} />
          </p>
        </div>
        <div className="controls">
          <button className="btn btn-ghost btn-sm" onClick={() => setEditing(!editing)}>
            {editing ? "Close editing" : "Edit terms"}
          </button>
          {tenants[0] && (
            <a className="btn btn-ghost btn-sm" href={withBase(`/portal/messages?new=1&tenant=${tenants[0].id}`)}>
              Message tenant
            </a>
          )}
          {p && (
            <a className="btn btn-ghost btn-sm" href={withBase(`/portal/transactions?property=${p.id}`)}>
              Ledger
            </a>
          )}
        </div>
      </div>

      {editing && <EditTerms l={l} onSaved={() => { setEditing(false); reload(); }} />}

      <div className="stats">
        <div>
          <span>Rent</span>
          <b>{money(l.rent)}</b>
          <small>Late fee {money(l.late_fee)} after {l.grace_days} days</small>
        </div>
        <div>
          <span>Security deposit</span>
          <b>{money(l.deposit)}</b>
          <small>Held in the deposit trust account</small>
        </div>
        <div>
          <span>Term</span>
          <b>{l.end_date ? fullDate(l.end_date) : "Month to month"}</b>
          <small>
            {daysLeft === null ? `Since ${fullDate(l.start_date)}` : l.status === "ended" ? "Ended" : daysLeft >= 0 ? `${daysLeft} days left` : `Ended ${-daysLeft} days ago`}
            {l.notice_date ? ` · notice ${fullDate(l.notice_date)}` : ""}
          </small>
        </div>
        <div>
          <span>Rent paid in {year}</span>
          <b>{money(paidThisYear)}</b>
          <small>{rentPaid[0] ? `Last: ${money(rentPaid[0].amount)} on ${shortDate(rentPaid[0].txn_date)}` : "No rent recorded on this lease"}</small>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Signed lease</h2>
          <button className="btn btn-ghost btn-xs" onClick={() => setUploading(!uploading)}>
            {uploading ? "Cancel upload" : "Upload a document"}
          </button>
        </div>
        {uploading && (
          <div className="lease-upload">
            <UploadForm
              kinds={LEASE_KINDS}
              askExpiry
              defaultTitle={(k) => KIND_LABEL[k]}
              buttonLabel="Upload to this lease"
              onUpload={upload}
            />
          </div>
        )}
        {paper.length > 1 && (
          <div className="seg doc-tabs">
            {paper.map((x) => (
              <button key={x.id} className={current?.id === x.id ? "on" : ""} onClick={() => setShown(x.id)}>
                {x.title}
              </button>
            ))}
          </div>
        )}
        {current ? (
          <DocPreview doc={current} />
        ) : (
          <p className="notice">
            No signed lease on file{l.status === "ended" ? "" : " yet"}. Upload the PDF above and it will show here, for you and
            (for current leases) the tenants and owner in their portals.
          </p>
        )}
      </div>

      <div className="detail-grid">
        <TenantsCard leaseId={l.id} tenants={tenants} onChange={reload} />
        <div className="card">
          <h2>Unit</h2>
          {u && p ? (
            <dl className="kv">
              <dt>Unit</dt>
              <dd><a href={withBase(`/portal/units/${u.id}`)}>{u.label ? `Unit ${u.label}` : "Whole house"}</a>{u.beds !== null ? ` · ${Number(u.beds)} bd` : ""}{u.baths !== null ? ` / ${Number(u.baths)} ba` : ""}</dd>
              <dt>Property</dt>
              <dd><a href={withBase(`/portal/properties/${p.id}`)}>{p.address}</a>, {p.city}</dd>
              <dt>Owner</dt>
              <dd>{p.owners ? <a href={withBase(`/portal/owners/${p.owners.id}`)}>{p.owners.name}</a> : "—"}</dd>
              <dt>Status</dt>
              <dd>{LEASE_STATUS_LABEL[l.status]}</dd>
            </dl>
          ) : (
            <p className="muted">Unit not found.</p>
          )}
          {d.moveOut && (
            <>
              <h3 style={{ marginTop: 16 }}>Move-out</h3>
              <dl className="kv">
                <dt>Moving out</dt>
                <dd>{fullDate(d.moveOut.move_out_date)}</dd>
                {d.moveOut.walkthrough_on && (<><dt>Walk-through</dt><dd>{fullDate(d.moveOut.walkthrough_on)}</dd></>)}
                <dt>Deposit statement</dt>
                <dd>
                  {d.moveOut.deposit_statement_sent_on
                    ? `Sent ${fullDate(d.moveOut.deposit_statement_sent_on)}`
                    : `Due by ${fullDate(new Date(parseDate(d.moveOut.move_out_date).getTime() + 21 * 86_400_000).toISOString().slice(0, 10))}`}
                </dd>
                {d.moveOut.forwarding_address && (<><dt>Forwarding</dt><dd>{d.moveOut.forwarding_address}</dd></>)}
              </dl>
              <a href={withBase("/portal/move-outs")}>Move-outs page →</a>
            </>
          )}
        </div>
      </div>

      <FormMessage error={error} />
      <DocumentsPanel docs={d.docs} title="All documents on this lease" empty="Nothing uploaded to this lease yet." onDelete={(doc) => void remove(doc)} />

      <div className="card">
        <div className="card-head">
          <h2>Payments on this lease</h2>
          {p && <a href={withBase(`/portal/transactions?property=${p.id}`)}>Ledger →</a>}
        </div>
        {d.txns.length === 0 && <p className="muted">Nothing recorded against this lease yet.</p>}
        {d.txns.length > 0 && (
          <div className="tbl-wrap">
            <table className="tbl stack">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>What</th>
                  <th>From / to</th>
                  <th className="n">Amount</th>
                </tr>
              </thead>
              <tbody>
                {d.txns.map((t) => (
                  <tr key={t.id}>
                    <td className="lead">{fullDate(t.txn_date)}</td>
                    <td data-label="What">
                      {CATEGORY_LABEL[t.category as keyof typeof CATEGORY_LABEL] ?? t.category}
                      {t.description ? <span className="muted td-desc">{t.description}</span> : null}
                    </td>
                    <td data-label="From / to">{t.payee_payer ?? "—"}</td>
                    <td data-label="Amount" className={t.kind === "disbursement" ? "n neg" : "n"}>{acct(Number(t.amount), t.kind === "disbursement")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

function TenantsCard({ leaseId, tenants, onChange }: { leaseId: string; tenants: TenantInfo[]; onChange: () => void }) {
  const refs = useRefs();
  const [pick, setPick] = useState("");
  const [fresh, setFresh] = useState<{ full_name: string; email: string; phone: string } | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function attach(tenantId: string) {
    const { error } = await supabase.from("lease_tenants").insert({ lease_id: leaseId, tenant_id: tenantId });
    if (error) throw new Error(error.message);
  }
  async function addExisting() {
    setBusy(true);
    setError(null);
    try {
      await attach(pick);
      setPick("");
      onChange();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }
  async function addNew(e: React.FormEvent) {
    e.preventDefault();
    if (!fresh?.full_name.trim()) return;
    setBusy(true);
    setError(null);
    const { data, error } = await supabase
      .from("tenants")
      .insert({ full_name: fresh.full_name.trim(), email: fresh.email.trim() || null, phone: fresh.phone.trim() || null })
      .select("id")
      .single();
    if (error || !data) {
      setBusy(false);
      return setError(error?.message ?? "Couldn't add the tenant.");
    }
    try {
      await attach(data.id);
      setFresh(null);
      onChange();
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }
  async function detach(tenantId: string) {
    const { error } = await supabase.from("lease_tenants").delete().eq("lease_id", leaseId).eq("tenant_id", tenantId);
    if (error) return setError(error.message);
    setConfirm(null);
    onChange();
  }

  const others = (refs.data?.tenants ?? []).filter((t) => !tenants.some((x) => x.id === t.value));
  return (
    <div className="card">
      <h2>Tenants on this lease</h2>
      {tenants.length === 0 && <p className="muted">No one yet. Add the people who signed.</p>}
      <ul className="plain-list lease-people">
        {tenants.map((t) => (
          <li key={t.id}>
            <div>
              <a href={withBase(`/portal/tenants/${t.id}`)}><b>{t.full_name}</b></a>
              <span className="muted sm">
                {t.phone && <> · <a href={`tel:${t.phone.replace(/[^\d+]/g, "")}`}>{t.phone}</a></>}
                {t.email && <> · <a href={`mailto:${t.email}`}>{t.email}</a></>}
                {!t.email && " · no email (they can't sign in or get notices)"}
              </span>
            </div>
            {confirm === t.id ? (
              <span>
                <button className="link-btn danger" onClick={() => void detach(t.id)}>Remove from lease</button>{" "}
                <button className="link-btn" onClick={() => setConfirm(null)}>Keep</button>
              </span>
            ) : (
              <button className="link-btn" onClick={() => setConfirm(t.id)}>Remove</button>
            )}
          </li>
        ))}
      </ul>
      <div className="inline-add" style={{ marginTop: 10 }}>
        <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Existing tenant">
          <option value="">Add an existing tenant…</option>
          {others.map((t) => (
            <option key={t.value} value={t.value}>{t.label}</option>
          ))}
        </select>
        <button className="btn btn-ghost btn-xs" disabled={!pick || busy} onClick={() => void addExisting()}>Add</button>
        {!fresh && <button className="btn btn-ghost btn-xs" onClick={() => setFresh({ full_name: "", email: "", phone: "" })}>+ New tenant</button>}
      </div>
      {fresh && (
        <form className="new-tenant-form" onSubmit={(e) => void addNew(e)}>
          <input required placeholder="Full name" value={fresh.full_name} onChange={(e) => setFresh({ ...fresh, full_name: e.target.value })} aria-label="Full name" />
          <input type="email" placeholder="Email" value={fresh.email} onChange={(e) => setFresh({ ...fresh, email: e.target.value })} aria-label="Email" />
          <input placeholder="Phone" value={fresh.phone} onChange={(e) => setFresh({ ...fresh, phone: e.target.value })} aria-label="Phone" />
          <div className="btn-row">
            <button className="btn btn-primary btn-xs" disabled={busy}>Add to lease</button>
            <button type="button" className="btn btn-ghost btn-xs" onClick={() => setFresh(null)}>Cancel</button>
          </div>
        </form>
      )}
      <FormMessage error={error ?? refs.error} />
    </div>
  );
}

function EditTerms({ l, onSaved }: { l: LeaseFull; onSaved: () => void }) {
  const refs = useRefs();
  const [f, setF] = useState({
    unit_id: l.unit_id,
    start_date: l.start_date,
    end_date: l.end_date ?? "",
    rent: String(l.rent),
    deposit: String(l.deposit),
    late_fee: String(l.late_fee),
    grace_days: String(l.grace_days),
    status: l.status,
    notice_date: l.notice_date ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabase
      .from("leases")
      .update({
        unit_id: f.unit_id,
        start_date: f.start_date,
        end_date: f.end_date || null,
        rent: Number(f.rent),
        deposit: Number(f.deposit || 0),
        late_fee: Number(f.late_fee || 0),
        grace_days: Number(f.grace_days || 0),
        status: f.status,
        notice_date: f.notice_date || null,
      })
      .eq("id", l.id);
    setBusy(false);
    if (error) return setError(error.message);
    onSaved();
  }

  return (
    <div className="card">
      <h2>Edit terms</h2>
      <form className="form" onSubmit={(e) => void save(e)}>
        <div className="row">
          <label className="field">
            <span>Unit</span>
            <select value={f.unit_id} onChange={(e) => set("unit_id", e.target.value)}>
              {(refs.data?.units ?? [{ value: l.unit_id, label: "Current unit" }]).map((u) => (
                <option key={u.value} value={u.value}>{u.label}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Status</span>
            <select value={f.status} onChange={(e) => set("status", e.target.value)}>
              {(Object.keys(LEASE_STATUS_LABEL) as LeaseStatus[]).map((s) => (
                <option key={s} value={s}>{LEASE_STATUS_LABEL[s]}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="row">
          <label className="field"><span>Start</span><input type="date" required value={f.start_date} onChange={(e) => set("start_date", e.target.value)} /></label>
          <label className="field"><span>End (blank for month to month)</span><input type="date" value={f.end_date} onChange={(e) => set("end_date", e.target.value)} /></label>
        </div>
        <div className="row">
          <label className="field"><span>Monthly rent</span><input type="number" min="0" step="0.01" required value={f.rent} onChange={(e) => set("rent", e.target.value)} /></label>
          <label className="field"><span>Security deposit</span><input type="number" min="0" step="0.01" value={f.deposit} onChange={(e) => set("deposit", e.target.value)} /></label>
        </div>
        <div className="row">
          <label className="field"><span>Late fee</span><input type="number" min="0" step="0.01" value={f.late_fee} onChange={(e) => set("late_fee", e.target.value)} /></label>
          <label className="field"><span>Grace days</span><input type="number" min="0" step="1" value={f.grace_days} onChange={(e) => set("grace_days", e.target.value)} /></label>
        </div>
        <div className="row">
          <label className="field"><span>Notice date (if given)</span><input type="date" value={f.notice_date} onChange={(e) => set("notice_date", e.target.value)} /></label>
          <span />
        </div>
        <FormMessage error={error} />
        <div className="btn-row">
          <button className="btn btn-primary btn-sm" disabled={busy}>{busy ? "Saving…" : "Save terms"}</button>
        </div>
      </form>
    </div>
  );
}
