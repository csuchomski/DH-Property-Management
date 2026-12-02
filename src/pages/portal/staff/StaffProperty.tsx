// One property, everything about it: owner, units and tenants, money, work orders, documents, vendors.
import { useState } from "react";
import { useParams } from "react-router-dom";
import { AlertsSection } from "../../../components/OwnerAlerts";
import MapEmbed from "../../../components/MapEmbed";
import { LeaseTag, Loading, PriorityTag, WorkOrderTag } from "../../../components/Status";
import { withBase } from "../../../lib/base";
import { KIND_LABEL, PROPERTY_KINDS, downloadUrl, signedLinks, staffDelete, staffUpload, type DocumentRow } from "../../../lib/documents";
import { DocumentsPanel } from "../../../components/DocViewer";
import { InvestmentPanel } from "../../../components/Investment";
import { Performance } from "../../../components/Performance";
import { InspectionsCard } from "../../../components/InspectionsCard";
import { MarketRentCheck, economics } from "../../../components/MarketRent";
import { acct, fullDate, money, pct, shortDate } from "../../../lib/format";
import { supabase } from "../../../lib/supabase";
import { CATEGORY_LABEL, isOutflow, isIncome, type Lease, type Owner, type Property, type Unit, type WorkOrder } from "../../../lib/types";
import { useQuery } from "../../../lib/useQuery";
import { tradeLabel, type Trade, type VendorPreference } from "../../../lib/vendors";
import { useStickyHead } from "../../../lib/useStickyHead";

type TenantLite = { id: string; full_name: string; email: string | null; phone: string | null };
type LeaseFull = Omit<Lease, "lease_tenants"> & { lease_tenants: { tenants: TenantLite | null }[] };
type UnitFull = Unit & { leases: LeaseFull[] };
type PropertyFull = Property & { notes: string | null; owners: Owner | null; units: UnitFull[] };

interface Txn {
  id: string;
  txn_date: string;
  kind: "receipt" | "disbursement";
  category: string;
  amount: number;
  payee_payer: string | null;
  description: string | null;
  unit_id: string | null;
}

interface MoveOut {
  id: string;
  lease_id: string;
  move_out_date: string | null;
  deposit_statement_sent_on: string | null;
}

interface Data {
  property: PropertyFull;
  txns: Txn[];
  workOrders: WorkOrder[];
  docs: DocumentRow[];
  links: Map<string, string>;
  prefs: VendorPreference[];
  trades: Trade[];
  moveOuts: MoveOut[];
  trust: { balance: number; fee_due: number } | null;
}

const yearAgo = () => {
  const d = new Date();
  d.setFullYear(d.getFullYear() - 1);
  return d.toISOString().slice(0, 10);
};

// The lease that's in effect for a unit: not ended, most recent start.
const currentLease = (u: UnitFull) =>
  [...u.leases].filter((l) => l.status !== "ended").sort((a, b) => b.start_date.localeCompare(a.start_date))[0] ?? null;

export default function StaffProperty() {
  const { id = "" } = useParams();
  const data = useQuery<Data>(async () => {
    const p = await supabase
      .from("properties")
      .select("*, owners(*), units(*, leases(*, lease_tenants(tenants(id, full_name, email, phone))))")
      .eq("id", id)
      .single();
    if (p.error) return { data: null, error: p.error };
    const property = p.data as unknown as PropertyFull;
    const leaseIds = property.units.flatMap((u) => u.leases.map((l) => l.id));
    const [t, w, d, v, tr, mo, pos] = await Promise.all([
      supabase
        .from("transactions")
        .select("id, txn_date, kind, category, amount, payee_payer, description, unit_id")
        .eq("property_id", id)
        .gte("txn_date", yearAgo())
        .order("txn_date", { ascending: false })
        .order("created_at", { ascending: false }),
      supabase.from("work_orders").select("*").eq("property_id", id).order("opened_on", { ascending: false }).limit(50),
      supabase.from("documents").select("*").eq("property_id", id).order("created_at", { ascending: false }),
      supabase.from("owner_vendor_preferences").select("*").eq("owner_id", property.owner_id).neq("status", "declined"),
      supabase.from("trades").select("key, label, sort, active"),
      leaseIds.length
        ? supabase.from("move_outs").select("id, lease_id, move_out_date, deposit_statement_sent_on").in("lease_id", leaseIds)
        : Promise.resolve({ data: [], error: null }),
      supabase.rpc("owner_trust_position", { p_owner: property.owner_id }),
    ]);
    const error = t.error ?? w.error ?? d.error ?? v.error ?? tr.error ?? mo.error;
    if (error) return { data: null, error };
    const docs = (d.data ?? []) as DocumentRow[];
    let links = new Map<string, string>();
    try {
      links = await signedLinks(docs);
    } catch {
      /* files still list; links just won't open */
    }
    const trustRow = ((pos.data ?? []) as { property_id: string; balance: number; fee_due: number }[]).find((r) => r.property_id === id);
    return {
      data: {
        property,
        txns: (t.data ?? []) as Txn[],
        workOrders: (w.data ?? []) as WorkOrder[],
        docs,
        links,
        prefs: ((v.data ?? []) as VendorPreference[]).filter((x) => x.property_id === null || x.property_id === id),
        trades: (tr.data ?? []) as Trade[],
        moveOuts: (mo.data ?? []) as MoveOut[],
        trust: trustRow ? { balance: Number(trustRow.balance), fee_due: Number(trustRow.fee_due) } : null,
      },
      error: null,
    };
  }, [id]);

  const d = data.data;
  const [docUnit, setDocUnit] = useState("");
  const head = useStickyHead();
  if (!d) return <Loading error={data.error} loading={data.loading} />;
  const p = d.property;
  const units = [...p.units].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  const unitLabel = new Map(units.map((u) => [u.id, u.label || "Unit"]));
  const leased = units.map(currentLease).filter((l): l is LeaseFull => !!l);
  const rent = leased.reduce((s, l) => s + Number(l.rent), 0);
  const econ = economics(units.map((u) => ({ unit: u, place: `${p.address}${u.label ? ` — ${u.label}` : ""}`, rent: currentLease(u)?.rent ?? null })));
  const deposits = leased.reduce((s, l) => s + Number(l.deposit), 0);
  const income = d.txns.filter((t) => isIncome(t.category)).reduce((s, t) => s + Number(t.amount), 0);
  const expenses = d.txns.filter((t) => isOutflow(t.category)).reduce((s, t) => s + Number(t.amount), 0);
  const openWOs = d.workOrders.filter((w) => w.status !== "closed" && w.status !== "declined");
  const pendingMoveOuts = d.moveOuts.filter((m) => !m.deposit_statement_sent_on);
  const leaseUnit = new Map(units.flatMap((u) => u.leases.map((l) => [l.id, u] as const)));
  const ledgerHref = withBase(`/portal/transactions?property=${p.id}`);
  // Every lease at the property: current ones first, then newest start.
  const allLeases = units
    .flatMap((u) => u.leases.map((l) => ({ ...l, unit: u })))
    .sort((a, b) => Number(a.status === "ended") - Number(b.status === "ended") || b.start_date.localeCompare(a.start_date));
  const leaseDocs = (leaseId: string) => d.docs.filter((x) => x.lease_id === leaseId);
  const docLink = (doc: DocumentRow, text: string) => {
    const signed = d.links.get(doc.storage_path);
    return signed ? (
      <a href={downloadUrl(signed, doc)} target="_blank" rel="noopener noreferrer">{text}</a>
    ) : (
      <span>{text}</span>
    );
  };

  return (
    <>
      <div ref={head.ref} className={head.className}>
        <div>
          <p className="crumbs">
            <a href={withBase("/portal/properties")}>Properties</a> /
          </p>
          <h1>{p.address}</h1>
          <p className="sub">
            {p.city}, {p.state} {p.zip ?? ""}
            {p.county ? ` · ${p.county} County` : ""}
            {p.kind ? ` · ${p.kind}` : ""}
            {p.year_built ? ` · built ${p.year_built}` : ""}
          </p>
        </div>
        <div className="controls">
          {p.owners && (
            <a className="btn btn-ghost btn-sm" href={withBase(`/portal/messages?new=1&owner=${p.owners.id}&property=${p.id}`)}>
              Message owner
            </a>
          )}
          <a className="btn btn-ghost btn-sm" href={ledgerHref}>Ledger</a>
          <a className="btn btn-ghost btn-sm" href={withBase(`/portal/work-orders`)}>Work orders</a>
        </div>
      </div>

      <div className="stats">
        <div>
          <span>Occupancy</span>
          <b>{units.length ? `${leased.length} of ${units.length}` : "—"}</b>
          <small>{units.length ? `${pct(leased.length / units.length)} leased` : "No units yet"}</small>
        </div>
        <div>
          <span>Rent in place</span>
          <b>{money(rent)}</b>
          <small>{econ.ratio !== null ? `Market ${money(econ.market)} · ${pct(econ.ratio)} economic` : "Monthly"}</small>
        </div>
        <div>
          <span>Last 12 months</span>
          <b>{money(income - expenses)}</b>
          <small>
            {money(income)} in · {money(expenses)} expenses
          </small>
        </div>
        <div>
          <span>Trust balance</span>
          <b className={d.trust && d.trust.balance < 0 ? "neg" : undefined}>{d.trust ? money(d.trust.balance) : "—"}</b>
          <small>{d.trust?.fee_due ? `${money(d.trust.fee_due)} fee due · ` : ""}Deposits held {money(deposits)}</small>
        </div>
      </div>
      <MarketRentCheck e={econ} />

      <div className="card">
        <h2>Location</h2>
        <MapEmbed address={`${p.address}, ${p.city}, ${p.state} ${p.zip ?? ""}`.trim()} />
      </div>

      <div className="detail-grid">
        <div className="card">
          <h2>Owner</h2>
          {p.owners ? (
            <dl className="kv">
              <dt>Entity</dt>
              <dd><a href={withBase(`/portal/owners/${p.owners.id}`)}>{p.owners.name}</a></dd>
              {p.owners.contact_name && (
                <>
                  <dt>Contact</dt>
                  <dd>{p.owners.contact_name}</dd>
                </>
              )}
              {p.owners.phone && (
                <>
                  <dt>Phone</dt>
                  <dd><a href={`tel:${p.owners.phone.replace(/[^\d+]/g, "")}`}>{p.owners.phone}</a></dd>
                </>
              )}
              {p.owners.email && (
                <>
                  <dt>Email</dt>
                  <dd><a href={`mailto:${p.owners.email}`}>{p.owners.email}</a></dd>
                </>
              )}
              <dt>Fee</dt>
              <dd>{pct(p.owners.mgmt_rate)} of collected rent</dd>
              <dt>Approval threshold</dt>
              <dd>{money(p.owners.approval_threshold)}</dd>
              <dt>Reserve target</dt>
              <dd>{money(p.owners.reserve_target)}</dd>
            </dl>
          ) : (
            <p className="muted">No owner.</p>
          )}
          {p.notes && <p className="vendor-notes" style={{ marginTop: 12 }}>{p.notes}</p>}
        </div>

        <div className="card">
          <h2>Preferred vendors</h2>
          <p className="muted" style={{ fontSize: ".85rem", marginTop: -4 }}>The owner's picks: call these first for their trade.</p>
          {d.prefs.length === 0 && <p className="muted">None. Use your own list.</p>}
          <ul className="plain-list">
            {d.prefs.map((v) => (
              <li key={v.id}>
                <b>{tradeLabel(d.trades, v.trade)}:</b> {v.name}
                {v.phone && <> · <a href={`tel:${v.phone.replace(/[^\d+]/g, "")}`}>{v.phone}</a></>}
                {v.status === "pending" && <span className="tag warn" style={{ marginLeft: 6 }}>Not reviewed</span>}
                {v.property_id === null && <span className="muted"> (all their properties)</span>}
              </li>
            ))}
          </ul>
          <p style={{ marginTop: 10 }}>
            <a href={withBase("/portal/vendors")}>Find a vendor for this property →</a>
          </p>
        </div>
      </div>

      <div className="card">
        <h2>Units and tenants</h2>
        {units.length === 0 && <p className="muted">No units yet. Add them on the Units page.</p>}
        {units.length > 0 && (
          <div className="tbl-wrap">
            <table className="tbl rt">
              <thead>
                <tr>
                  <th>Unit</th>
                  <th>Tenants</th>
                  <th className="n">Rent</th>
                  <th>Lease</th>
                  <th className="n">Deposit</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {units.map((u) => {
                  const l = currentLease(u);
                  return (
                    <tr key={u.id}>
                      <td data-label="Unit">
                        <div className="cell">
                          <a href={withBase(`/portal/units/${u.id}`)}><b>{u.label || "Whole house"}</b></a>
                          <span className="cell-sub">
                            {u.beds !== null ? `${Number(u.beds)} bd` : ""}
                            {u.baths !== null ? ` / ${Number(u.baths)} ba` : ""}
                            {u.market_rent ? ` · market ${money(u.market_rent)}` : ""}
                          </span>
                        </div>
                      </td>
                      <td data-label="Tenants">
                        <div className="cell">
                          {l ? (
                            l.lease_tenants.map((x) =>
                              x.tenants ? (
                                <span className="cell-line" key={x.tenants.id}>
                                  <a href={withBase(`/portal/tenants/${x.tenants.id}`)}>{x.tenants.full_name}</a>
                                  {(x.tenants.phone || x.tenants.email) && (
                                    <span className="cell-sub">
                                      {x.tenants.phone && <a href={`tel:${x.tenants.phone.replace(/[^\d+]/g, "")}`}>{x.tenants.phone}</a>}
                                      {x.tenants.phone && x.tenants.email ? " · " : ""}
                                      {x.tenants.email && <a href={`mailto:${x.tenants.email}`}>{x.tenants.email}</a>}
                                    </span>
                                  )}
                                </span>
                              ) : null,
                            )
                          ) : (
                            <span className="muted">Vacant{u.asking_rent ? ` · asking ${money(u.asking_rent)}` : ""}</span>
                          )}
                        </div>
                      </td>
                      <td data-label="Rent" className="n"><div className="cell">{l ? acct(Number(l.rent)) : "—"}</div></td>
                      <td data-label="Lease">
                        <div className="cell">
                          {l ? `${fullDate(l.start_date)} – ${l.end_date ? fullDate(l.end_date) : "month to month"}` : "—"}
                          {l && <span className="cell-sub">Late fee {money(l.late_fee)} after {l.grace_days} days</span>}
                        </div>
                      </td>
                      <td data-label="Deposit" className="n"><div className="cell">{l ? acct(Number(l.deposit)) : "—"}</div></td>
                      <td data-label="Status"><div className="cell">{l ? <LeaseTag status={l.status} /> : <span className="tag flag">{u.status === "listed" ? "Leasing" : u.status === "turnover" ? "Turnover" : "Vacant"}</span>}</div></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {pendingMoveOuts.length > 0 && (
          <p className="notice" style={{ marginTop: 12 }}>
            Moving out:{" "}
            {pendingMoveOuts
              .map((m) => `${leaseUnit.get(m.lease_id)?.label || "unit"}${m.move_out_date ? ` on ${shortDate(m.move_out_date)}` : ""}`)
              .join(", ")}
            . The deposit statement is due within 21 days of move-out. <a href={withBase("/portal/move-outs")}>Move-outs →</a>
          </p>
        )}
      </div>

      <details className="card investment-staff">
        <summary>
          <h2>Owner's investment: value, mortgage and returns</h2>
        </summary>
        <InvestmentPanel property={p} staff />
        <Performance ownerId={p.owner_id} propertyId={p.id} />
      </details>

      <InspectionsCard propertyId={p.id} staff />

      <DocumentsPanel
        docs={d.docs}
        empty="No documents for this property yet. Add lease paperwork from a lease's page."
        context={(doc) => (doc.unit_id && units.length > 1 ? unitLabel.get(doc.unit_id) ?? "unit" : null)}
        action={<a href={withBase("/portal/leases")}>Leases →</a>}
        onDelete={(doc) => void staffDelete(doc).then(data.reload, (e: Error) => alert(e.message))}
        upload={{
          kinds: PROPERTY_KINDS,
          hint: "Lease paperwork goes on the lease's page; invoices on the Ledger entry. Owners see everything here.",
          extra:
            units.length > 1 ? (
              <label className="field">
                <span>Unit (optional)</span>
                <select value={docUnit} onChange={(e) => setDocUnit(e.target.value)}>
                  <option value="">Whole property</option>
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>{u.label || "Unit"}</option>
                  ))}
                </select>
              </label>
            ) : null,
          onUpload: async (v) => {
            await staffUpload({ propertyId: p.id, unitId: docUnit || undefined }, v.file, { kind: v.kind, title: v.title, expiresOn: v.expiresOn });
            data.reload();
          },
        }}
      />

      <div className="card">
        <div className="card-head">
          <h2>Leases</h2>
          <a href={withBase("/portal/leases")}>Manage leases →</a>
        </div>
        {allLeases.length === 0 && <p className="muted">No leases yet.</p>}
        {allLeases.length > 0 && (
          <div className="tbl-wrap">
            <table className="tbl rt">
              <thead>
                <tr>
                  <th>Unit</th>
                  <th>Tenants</th>
                  <th>Term</th>
                  <th className="n">Rent</th>
                  <th className="n">Deposit</th>
                  <th>Status</th>
                  <th>Files</th>
                </tr>
              </thead>
              <tbody>
                {allLeases.map((l) => {
                  const files = leaseDocs(l.id);
                  return (
                    <tr key={l.id} className={l.status === "ended" ? "past" : undefined}>
                      <td data-label="Unit"><div className="cell"><a href={withBase(`/portal/units/${l.unit.id}`)}>{l.unit.label || "Whole house"}</a></div></td>
                      <td data-label="Tenants">
                        <div className="cell">
                          {l.lease_tenants.map((x) => x.tenants?.full_name).filter(Boolean).join(", ") || <span className="muted">No tenant attached</span>}
                        </div>
                      </td>
                      <td data-label="Term">
                        <div className="cell">
                          <a href={withBase(`/portal/leases/${l.id}`)}>
                            {fullDate(l.start_date)} – {l.end_date ? fullDate(l.end_date) : "month to month"}
                          </a>
                          {l.notice_date && <span className="cell-sub">Notice given {fullDate(l.notice_date)}</span>}
                        </div>
                      </td>
                      <td data-label="Rent" className="n"><div className="cell">{acct(Number(l.rent))}</div></td>
                      <td data-label="Deposit" className="n"><div className="cell">{acct(Number(l.deposit))}</div></td>
                      <td data-label="Status"><div className="cell"><LeaseTag status={l.status} /></div></td>
                      <td data-label="Files">
                        <div className="cell">
                          {files.length === 0 ? (
                            <span className="muted">{l.status === "ended" ? "—" : "No signed lease on file"}</span>
                          ) : (
                            files.map((doc) => (
                              <span className="cell-line" key={doc.id}>
                                {docLink(doc, KIND_LABEL[doc.kind] ?? doc.title)}
                              </span>
                            ))
                          )}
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

      <AlertsSection property={id} />

      <div className="card">
        <div className="card-head">
          <h2>Work orders</h2>
          <span className="muted">{openWOs.length} open</span>
        </div>
        {d.workOrders.length === 0 && <p className="muted">None yet.</p>}
        {d.workOrders.length > 0 && (
          <div className="tbl-wrap">
            <table className="tbl rt">
              <thead>
                <tr>
                  <th>Opened</th>
                  <th>Work order</th>
                  <th>Vendor</th>
                  <th className="n">Cost</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {[...openWOs, ...d.workOrders.filter((w) => !openWOs.includes(w))].slice(0, 15).map((w) => (
                  <tr key={w.id}>
                    <td data-label="Opened"><div className="cell">{shortDate(w.opened_on)}</div></td>
                    <td data-label="Work order">
                      <div className="cell">
                        {w.title}
                        <span className="cell-sub">
                          {w.number ? `${w.number} · ` : ""}
                          {w.unit_id ? unitLabel.get(w.unit_id) : "Common area"} · {w.category}
                        </span>
                      </div>
                    </td>
                    <td data-label="Vendor"><div className="cell">{w.vendor ?? <span className="muted">—</span>}</div></td>
                    <td data-label="Cost" className="n">
                      <div className="cell">{w.cost !== null ? acct(Number(w.cost)) : w.bid_amount !== null ? `bid ${acct(Number(w.bid_amount))}` : "—"}</div>
                    </td>
                    <td data-label="Status">
                      <div className="cell">
                        <WorkOrderTag status={w.status} closedOn={w.closed_on} />{" "}
                        {w.priority && openWOs.includes(w) && <PriorityTag priority={w.priority} />}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Money, last 12 months</h2>
          <a href={ledgerHref}>Open in the Ledger →</a>
        </div>
        {d.txns.length === 0 && <p className="muted">No ledger entries in the last 12 months.</p>}
        {d.txns.length > 0 && (
          <div className="tbl-wrap">
            <table className="tbl rt">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Category</th>
                  <th>Paid to / from</th>
                  <th>Unit</th>
                  <th className="n">Amount</th>
                </tr>
              </thead>
              <tbody>
                {d.txns.slice(0, 20).map((t) => (
                  <tr key={t.id}>
                    <td data-label="Date"><div className="cell">{fullDate(t.txn_date)}</div></td>
                    <td data-label="Category"><div className="cell">{CATEGORY_LABEL[t.category] ?? t.category}</div></td>
                    <td data-label="Paid to / from">
                      <div className="cell">
                        {t.payee_payer ?? ""}
                        {t.description && <span className="cell-sub">{t.description}</span>}
                      </div>
                    </td>
                    <td data-label="Unit"><div className="cell">{t.unit_id ? unitLabel.get(t.unit_id) : "Common"}</div></td>
                    <td data-label="Amount" className={t.kind === "receipt" ? "n" : "n neg"}>
                      <div className="cell">{acct(Number(t.amount), t.kind !== "receipt")}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {d.txns.length > 20 && <p className="muted" style={{ fontSize: ".85rem", marginTop: 8 }}>Showing the latest 20 of {d.txns.length}.</p>}
      </div>

    </>
  );
}
