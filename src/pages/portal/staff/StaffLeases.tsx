// Staff: every lease, each one a record joining a unit and its tenants. Open a lease for its page.
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FormMessage } from "../../../components/Forms";
import { LeaseTag, Loading } from "../../../components/Status";
import { withBase } from "../../../lib/base";
import { fullDate, money, todayISO } from "../../../lib/format";
import { supabase } from "../../../lib/supabase";
import { LEASE_STATUS_LABEL, type LeaseStatus } from "../../../lib/types";
import { useQuery } from "../../../lib/useQuery";
import { useRefs } from "./useRefs";

interface LeaseRow {
  id: string;
  unit_id: string;
  start_date: string;
  end_date: string | null;
  rent: number;
  deposit: number;
  status: LeaseStatus;
  units: { id: string; label: string; property_id: string; properties: { address: string; owner_id: string; owners: { name: string } | null } | null } | null;
  lease_tenants: { tenants: { id: string; full_name: string } | null }[];
  documents: { id: string; kind: string }[];
}

const SELECT =
  "id, unit_id, start_date, end_date, rent, deposit, status, units(id, label, property_id, properties(address, owner_id, owners(name))), lease_tenants(tenants(id, full_name)), documents(id, kind)";

export const leasePlace = (l: { units: LeaseRow["units"] }) =>
  `${l.units?.properties?.address ?? ""}${l.units?.label ? ` — ${l.units.label}` : ""}`;

type Sort = "place" | "tenants" | "start" | "end" | "rent" | "status";

export default function StaffLeases() {
  const leases = useQuery<LeaseRow[]>(async () => {
    const r = await supabase.from("leases").select(SELECT).order("start_date", { ascending: false });
    return { data: (r.data ?? null) as unknown as LeaseRow[] | null, error: r.error };
  }, []);
  const [show, setShow] = useState<"current" | "ended" | "all">("current");
  const [owner, setOwner] = useState("");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ by: Sort; asc: boolean }>({ by: "place", asc: true });
  const [adding, setAdding] = useState(false);

  const all = leases.data ?? [];
  const owners = [...new Map(all.filter((l) => l.units?.properties).map((l) => [l.units!.properties!.owner_id, l.units!.properties!.owners?.name ?? ""])).entries()].sort((a, b) =>
    a[1].localeCompare(b[1]),
  );
  const names = (l: LeaseRow) => l.lease_tenants.map((x) => x.tenants?.full_name).filter(Boolean).join(", ");
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const key = (l: LeaseRow): string | number =>
      sort.by === "place" ? leasePlace(l) : sort.by === "tenants" ? names(l) : sort.by === "start" ? l.start_date : sort.by === "end" ? l.end_date ?? "9999" : sort.by === "rent" ? Number(l.rent) : l.status;
    return all
      .filter((l) => (show === "all" ? true : show === "ended" ? l.status === "ended" : l.status !== "ended"))
      .filter((l) => !owner || l.units?.properties?.owner_id === owner)
      .filter((l) => !needle || `${leasePlace(l)} ${names(l)} ${l.units?.properties?.owners?.name ?? ""}`.toLowerCase().includes(needle))
      .sort((a, b) => {
        const x = key(a);
        const y = key(b);
        const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
        return sort.asc ? c : -c;
      });
  }, [all, show, owner, q, sort]); // eslint-disable-line react-hooks/exhaustive-deps

  const th = (by: Sort, label: string, cls?: string) => (
    <th className={cls} aria-sort={sort.by === by ? (sort.asc ? "ascending" : "descending") : undefined}>
      <button className="th-sort" onClick={() => setSort({ by, asc: sort.by === by ? !sort.asc : true })}>
        {label}
        {sort.by === by ? (sort.asc ? " ▲" : " ▼") : ""}
      </button>
    </th>
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Leases</h1>
          <p className="sub">Each lease joins a unit and its tenants. Open one for its terms, the signed lease, documents and payments.</p>
        </div>
        <div className="controls">
          {!adding && (
            <button className="btn btn-primary" onClick={() => setAdding(true)}>
              New lease
            </button>
          )}
        </div>
      </div>

      {adding && <NewLease onCancel={() => setAdding(false)} />}

      <div className="card">
        <div className="list-tools">
          <div className="seg">
            {(["current", "ended", "all"] as const).map((s) => (
              <button key={s} className={show === s ? "on" : ""} onClick={() => setShow(s)}>
                {s === "current" ? "Current" : s === "ended" ? "Ended" : "All"}
              </button>
            ))}
          </div>
          <select value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Owner">
            <option value="">All owners</option>
            {owners.map(([id, name]) => (
              <option key={id} value={id}>{name}</option>
            ))}
          </select>
          <input type="search" placeholder="Search address or tenant" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search leases" />
        </div>
        <Loading error={leases.error} loading={leases.loading && !leases.data} />
        {leases.data && rows.length === 0 && <p className="muted">No leases match.</p>}
        {rows.length > 0 && (
          <div className="tbl-wrap">
            <table className="tbl rt">
              <thead>
                <tr>
                  {th("place", "Unit")}
                  {th("tenants", "Tenants")}
                  <th>Owner</th>
                  {th("start", "Start")}
                  {th("end", "End")}
                  {th("rent", "Rent", "n")}
                  {th("status", "Status")}
                  <th>Signed lease</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((l) => {
                  const signed = l.documents.some((d) => d.kind === "lease");
                  return (
                    <tr key={l.id} className={l.status === "ended" ? "past" : undefined}>
                      <td data-label="Unit">
                        <div className="cell">
                          <a href={withBase(`/portal/leases/${l.id}`)}><b>{leasePlace(l) || "Unit"}</b></a>
                        </div>
                      </td>
                      <td data-label="Tenants">
                        <div className="cell">
                          {l.lease_tenants.length === 0 && <span className="muted">No tenant attached</span>}
                          {l.lease_tenants.map((x, i) =>
                            x.tenants ? (
                              <span key={x.tenants.id}>
                                {i > 0 && ", "}
                                <a href={withBase(`/portal/tenants/${x.tenants.id}`)}>{x.tenants.full_name}</a>
                              </span>
                            ) : null,
                          )}
                        </div>
                      </td>
                      <td data-label="Owner"><div className="cell">{l.units?.properties?.owners?.name ?? "—"}</div></td>
                      <td data-label="Start"><div className="cell">{fullDate(l.start_date)}</div></td>
                      <td data-label="End"><div className="cell">{l.end_date ? fullDate(l.end_date) : "Month to month"}</div></td>
                      <td data-label="Rent" className="n"><div className="cell">{money(l.rent)}</div></td>
                      <td data-label="Status"><div className="cell"><LeaseTag status={l.status} /></div></td>
                      <td data-label="Signed lease">
                        <div className="cell">
                          {signed ? <span className="tag ok">On file</span> : l.status === "ended" ? <span className="muted">—</span> : <span className="tag warn">Missing</span>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

// A new lease: the unit, the tenants (existing or new) and the terms, in one go.
function NewLease({ onCancel }: { onCancel: () => void }) {
  const refs = useRefs();
  const nav = useNavigate();
  const [f, setF] = useState({ unit_id: "", start_date: todayISO(), end_date: "", rent: "", deposit: "", late_fee: "50", grace_days: "5", status: "active" });
  const [tenants, setTenants] = useState<string[]>([]);
  const [pick, setPick] = useState("");
  const [fresh, setFresh] = useState<{ full_name: string; email: string; phone: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const r = refs.data;
  const set = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { data: lease, error } = await supabase
      .from("leases")
      .insert({
        unit_id: f.unit_id,
        start_date: f.start_date,
        end_date: f.end_date || null,
        rent: Number(f.rent),
        deposit: Number(f.deposit || 0),
        late_fee: Number(f.late_fee || 0),
        grace_days: Number(f.grace_days || 0),
        status: f.status,
      })
      .select("id")
      .single();
    if (error || !lease) {
      setBusy(false);
      return setError(error?.message ?? "Couldn't save the lease.");
    }
    const ids = [...tenants];
    for (const t of fresh.filter((x) => x.full_name.trim())) {
      const { data, error: te } = await supabase
        .from("tenants")
        .insert({ full_name: t.full_name.trim(), email: t.email.trim() || null, phone: t.phone.trim() || null })
        .select("id")
        .single();
      if (te || !data) {
        setBusy(false);
        return setError(`The lease was saved, but adding ${t.full_name} failed: ${te?.message}. Add them on the lease's page.`);
      }
      ids.push(data.id);
    }
    if (ids.length) {
      const { error: le } = await supabase.from("lease_tenants").insert(ids.map((tenant_id) => ({ lease_id: lease.id, tenant_id })));
      if (le) {
        setBusy(false);
        return setError(`The lease was saved, but attaching tenants failed: ${le.message}. Add them on the lease's page.`);
      }
    }
    nav(`/portal/leases/${lease.id}`);
  }

  return (
    <div className="card">
      <h2>New lease</h2>
      <Loading error={refs.error} loading={refs.loading && !r} />
      {r && (
        <form className="form" onSubmit={(e) => void save(e)}>
          <div className="row">
            <label className="field">
              <span>Unit</span>
              <select required value={f.unit_id} onChange={(e) => set("unit_id", e.target.value)}>
                <option value="">Choose…</option>
                {r.units.map((u) => (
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
          <fieldset className="checks lease-tenants-pick">
            <legend>Tenants</legend>
            {tenants.map((id) => (
              <span key={id} className="chip">
                {r.tenants.find((t) => t.value === id)?.label}
                <button type="button" className="link-btn danger" onClick={() => setTenants(tenants.filter((x) => x !== id))} aria-label="Remove">
                  ×
                </button>
              </span>
            ))}
            <div className="inline-add">
              <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Existing tenant">
                <option value="">Add an existing tenant…</option>
                {r.tenants.filter((t) => !tenants.includes(t.value)).map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
              <button type="button" className="btn btn-ghost btn-xs" disabled={!pick} onClick={() => { setTenants([...tenants, pick]); setPick(""); }}>
                Add
              </button>
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => setFresh([...fresh, { full_name: "", email: "", phone: "" }])}>
                + New tenant
              </button>
            </div>
            {fresh.map((t, i) => (
              <div key={i} className="row new-tenant">
                <input placeholder="Full name" value={t.full_name} onChange={(e) => setFresh(fresh.map((x, j) => (j === i ? { ...x, full_name: e.target.value } : x)))} aria-label="Full name" />
                <input type="email" placeholder="Email" value={t.email} onChange={(e) => setFresh(fresh.map((x, j) => (j === i ? { ...x, email: e.target.value } : x)))} aria-label="Email" />
                <input placeholder="Phone" value={t.phone} onChange={(e) => setFresh(fresh.map((x, j) => (j === i ? { ...x, phone: e.target.value } : x)))} aria-label="Phone" />
                <button type="button" className="link-btn danger" onClick={() => setFresh(fresh.filter((_, j) => j !== i))}>Remove</button>
              </div>
            ))}
          </fieldset>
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
          <FormMessage error={error} />
          <div className="btn-row">
            <button className="btn btn-primary" disabled={busy || !f.unit_id || !f.rent}>
              {busy ? "Saving…" : "Create lease"}
            </button>
            <button type="button" className="btn btn-ghost" onClick={onCancel}>Cancel</button>
          </div>
          <p className="muted sm">Next you'll land on the lease's page to upload the signed lease.</p>
        </form>
      )}
    </div>
  );
}
