// One tenant, everything about them: contact, home and lease, roommates, payments, requests, documents.
import { useParams } from "react-router-dom";
import { LeaseTag, Loading, PriorityTag, WorkOrderTag } from "../../../components/Status";
import { withBase } from "../../../lib/base";
import { KIND_LABEL, downloadUrl, signedLinks, type DocumentRow } from "../../../lib/documents";
import { acct, fullDate, money, shortDate } from "../../../lib/format";
import { supabase } from "../../../lib/supabase";
import { CATEGORY_LABEL, LEASE_STATUS_LABEL, type Lease, type WorkOrder } from "../../../lib/types";
import { useQuery } from "../../../lib/useQuery";
import { useStickyHead } from "../../../lib/useStickyHead";

type LeaseFull = Omit<Lease, "lease_tenants"> & {
  units: {
    id: string;
    label: string;
    properties: { id: string; address: string; city: string; owners: { id: string; name: string } | null } | null;
  } | null;
  lease_tenants: { tenants: { id: string; full_name: string } | null }[];
};

interface Tenant {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
}

interface Txn {
  id: string;
  txn_date: string;
  kind: "receipt" | "disbursement";
  category: string;
  amount: number;
  method: string | null;
  reference: string | null;
  lease_id: string | null;
}

interface MoveOut {
  lease_id: string;
  move_out_date: string | null;
  forwarding_address: string | null;
  deposit_statement_sent_on: string | null;
  deposit_refund: number | null;
  deposit_withheld: number | null;
}

interface Data {
  tenant: Tenant;
  leases: LeaseFull[];
  txns: Txn[];
  workOrders: WorkOrder[];
  docs: DocumentRow[];
  links: Map<string, string>;
  moveOuts: MoveOut[];
  accounts: { email: string | null }[];
}

const place = (l: LeaseFull) =>
  `${l.units?.properties?.address ?? ""}${l.units?.label ? ` — ${l.units.label}` : ""}`;

export default function StaffTenant() {
  const { id = "" } = useParams();
  const data = useQuery<Data>(async () => {
    const t = await supabase.from("tenants").select("*").eq("id", id).single();
    if (t.error) return { data: null, error: t.error };
    const lt = await supabase
      .from("lease_tenants")
      .select("leases(*, units(id, label, properties(id, address, city, owners(id, name))), lease_tenants(tenants(id, full_name)))")
      .eq("tenant_id", id);
    if (lt.error) return { data: null, error: lt.error };
    const leases = ((lt.data ?? []) as unknown as { leases: LeaseFull | null }[])
      .map((x) => x.leases)
      .filter((l): l is LeaseFull => !!l)
      .sort((a, b) => Number(a.status === "ended") - Number(b.status === "ended") || b.start_date.localeCompare(a.start_date));
    const leaseIds = leases.map((l) => l.id);
    const unitIds = leases.map((l) => l.units?.id).filter((u): u is string => !!u);
    const none = Promise.resolve({ data: [], error: null });
    const [tx, wo, docs, mo, acc] = await Promise.all([
      leaseIds.length
        ? supabase.from("transactions").select("id, txn_date, kind, category, amount, method, reference, lease_id").in("lease_id", leaseIds).order("txn_date", { ascending: false })
        : none,
      unitIds.length ? supabase.from("work_orders").select("*").in("unit_id", unitIds).order("opened_on", { ascending: false }).limit(30) : none,
      leaseIds.length ? supabase.from("documents").select("*").in("lease_id", leaseIds).order("created_at", { ascending: false }) : none,
      leaseIds.length
        ? supabase.from("move_outs").select("lease_id, move_out_date, forwarding_address, deposit_statement_sent_on, deposit_refund, deposit_withheld").in("lease_id", leaseIds)
        : none,
      supabase.from("profiles").select("email").eq("tenant_id", id),
    ]);
    const error = tx.error ?? wo.error ?? docs.error ?? mo.error;
    if (error) return { data: null, error };
    const docRows = (docs.data ?? []) as DocumentRow[];
    let links = new Map<string, string>();
    try {
      links = await signedLinks(docRows);
    } catch {
      /* list still shows */
    }
    return {
      data: {
        tenant: t.data as Tenant,
        leases,
        txns: ((tx.data ?? []) as Txn[]).filter((x) => x.lease_id && leaseIds.includes(x.lease_id)),
        workOrders: (wo.data ?? []) as WorkOrder[],
        docs: docRows,
        links,
        moveOuts: (mo.data ?? []) as MoveOut[],
        accounts: (acc.data ?? []) as Data["accounts"],
      },
      error: null,
    };
  }, [id]);

  const d = data.data;
  const head = useStickyHead();
  if (!d) return <Loading error={data.error} loading={data.loading} />;
  const t = d.tenant;
  const current = d.leases.filter((l) => l.status !== "ended");
  const lease = current[0] ?? null;
  const year = String(new Date().getFullYear());
  const paidThisYear = d.txns.filter((x) => x.kind === "receipt" && x.txn_date.startsWith(year)).reduce((s, x) => s + Number(x.amount), 0);
  const lastPayment = d.txns.find((x) => x.kind === "receipt");
  const openWOs = d.workOrders.filter((w) => w.status !== "closed" && w.status !== "declined");
  const leasePlace = new Map(d.leases.map((l) => [l.id, place(l)]));

  return (
    <>
      <div ref={head.ref} className={head.className}>
        <div>
          <p className="crumbs">
            <a href={withBase("/portal/tenants")}>Tenants</a> /
          </p>
          <h1>{t.full_name}</h1>
          <p className="sub">
            {lease ? (
              <>
                {place(lease)}, {lease.units?.properties?.city}
              </>
            ) : d.leases.length ? (
              "Former tenant"
            ) : (
              "No lease yet"
            )}
          </p>
        </div>
        <div className="controls">
          <a className="btn btn-ghost btn-sm" href={withBase(`/portal/messages?new=1&tenant=${t.id}`)}>Message</a>
        </div>
      </div>

      <div className="stats">
        <div>
          <span>Rent</span>
          <b>{lease ? money(lease.rent) : "—"}</b>
          <small>{lease ? `Late fee ${money(lease.late_fee)} after ${lease.grace_days} days` : "No current lease"}</small>
        </div>
        <div>
          <span>Lease ends</span>
          <b>{lease ? (lease.end_date ? fullDate(lease.end_date) : "Month to month") : "—"}</b>
          <small>{lease ? LEASE_STATUS_LABEL[lease.status] : ""}</small>
        </div>
        <div>
          <span>Paid in {year}</span>
          <b>{money(paidThisYear)}</b>
          <small>{lastPayment ? `Last: ${money(lastPayment.amount)} on ${shortDate(lastPayment.txn_date)}` : "No payments recorded"}</small>
        </div>
        <div>
          <span>Deposit held</span>
          <b>{lease ? money(lease.deposit) : "—"}</b>
          <small>{openWOs.length ? `${openWOs.length} open maintenance request${openWOs.length === 1 ? "" : "s"}` : "No open requests"}</small>
        </div>
      </div>

      <div className="detail-grid">
        <div className="card">
          <h2>Contact</h2>
          <dl className="kv">
            <dt>Phone</dt>
            <dd>{t.phone ? <a href={`tel:${t.phone.replace(/[^\d+]/g, "")}`}>{t.phone}</a> : <span className="muted">—</span>}</dd>
            <dt>Email</dt>
            <dd>{t.email ? <a href={`mailto:${t.email}`}>{t.email}</a> : <span className="muted">—</span>}</dd>
            <dt>Portal</dt>
            <dd>
              {d.accounts.length ? (
                "Signed in"
              ) : (
                <span className="muted">Hasn't signed in yet{t.email ? ` (they sign in with ${t.email})` : " — add their email so they can"}</span>
              )}
            </dd>
          </dl>
          <p style={{ marginTop: 10, fontSize: ".9rem" }}>
            <a href={withBase("/portal/tenants")}>Edit on the Tenants page →</a>
          </p>
        </div>

        <div className="card">
          <h2>Home</h2>
          {!lease && <p className="muted">No current lease.</p>}
          {current.map((l) => {
            const p = l.units?.properties;
            const roommates = l.lease_tenants.map((x) => x.tenants).filter((x): x is { id: string; full_name: string } => !!x && x.id !== t.id);
            return (
              <dl className="kv" key={l.id}>
                <dt>Property</dt>
                <dd>{p ? <a href={withBase(`/portal/properties/${p.id}`)}>{place(l)}</a> : "—"}</dd>
                <dt>Owner</dt>
                <dd>{p?.owners ? <a href={withBase(`/portal/owners/${p.owners.id}`)}>{p.owners.name}</a> : "—"}</dd>
                <dt>Term</dt>
                <dd>
                  {fullDate(l.start_date)} – {l.end_date ? fullDate(l.end_date) : "month to month"}
                  {l.notice_date ? ` · notice given ${fullDate(l.notice_date)}` : ""}
                </dd>
                <dt>Rent / deposit</dt>
                <dd>
                  {money(l.rent)} / {money(l.deposit)}
                </dd>
                <dt>On the lease with</dt>
                <dd>
                  {roommates.length
                    ? roommates.map((r, i) => (
                        <span key={r.id}>
                          {i > 0 && ", "}
                          <a href={withBase(`/portal/tenants/${r.id}`)}>{r.full_name}</a>
                        </span>
                      ))
                    : "No one else"}
                </dd>
              </dl>
            );
          })}
          {d.moveOuts
            .filter((m) => !m.deposit_statement_sent_on)
            .map((m) => (
              <p className="notice" key={m.lease_id} style={{ marginTop: 10 }}>
                Moving out of {leasePlace.get(m.lease_id)}
                {m.move_out_date ? ` on ${fullDate(m.move_out_date)}` : ""}. Deposit statement due within 21 days.
                {m.forwarding_address ? ` Forwarding address: ${m.forwarding_address}.` : " No forwarding address yet."}
              </p>
            ))}
        </div>
      </div>

      <div className="card">
        <h2>Leases</h2>
        {d.leases.length === 0 && <p className="muted">Not on any lease. Attach them on the Leases page.</p>}
        {d.leases.length > 0 && (
          <div className="tbl-wrap">
            <table className="tbl rt">
              <thead>
                <tr>
                  <th>Home</th>
                  <th>Term</th>
                  <th className="n">Rent</th>
                  <th className="n">Deposit</th>
                  <th>Status</th>
                  <th>Files</th>
                </tr>
              </thead>
              <tbody>
                {d.leases.map((l) => {
                  const files = d.docs.filter((x) => x.lease_id === l.id);
                  const mo = d.moveOuts.find((m) => m.lease_id === l.id);
                  return (
                    <tr key={l.id} className={l.status === "ended" ? "past" : undefined}>
                      <td data-label="Home">
                        <div className="cell">
                          {l.units?.properties ? <a href={withBase(`/portal/properties/${l.units.properties.id}`)}>{place(l)}</a> : "—"}
                          <span className="cell-sub">{l.units?.properties?.owners?.name}</span>
                        </div>
                      </td>
                      <td data-label="Term">
                        <div className="cell">
                          {fullDate(l.start_date)} – {l.end_date ? fullDate(l.end_date) : "month to month"}
                          {mo?.deposit_statement_sent_on && (
                            <span className="cell-sub">
                              Deposit statement {fullDate(mo.deposit_statement_sent_on)}
                              {mo.deposit_refund !== null ? ` · refunded ${money(mo.deposit_refund)}` : ""}
                              {mo.deposit_withheld ? ` · withheld ${money(mo.deposit_withheld)}` : ""}
                            </span>
                          )}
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
                            files.map((doc) => {
                              const signed = d.links.get(doc.storage_path);
                              return (
                                <span className="cell-line" key={doc.id}>
                                  {signed ? (
                                    <a href={downloadUrl(signed, doc)} target="_blank" rel="noopener noreferrer">{KIND_LABEL[doc.kind] ?? doc.title}</a>
                                  ) : (
                                    KIND_LABEL[doc.kind] ?? doc.title
                                  )}
                                  {doc.expires_on && <span className="muted"> · ends {shortDate(doc.expires_on)}</span>}
                                </span>
                              );
                            })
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

      <div className="card">
        <h2>Payments</h2>
        {d.txns.length === 0 && <p className="muted">No payments recorded against their leases. In the Ledger, pick the lease when you record rent.</p>}
        {d.txns.length > 0 && (
          <div className="tbl-wrap">
            <table className="tbl rt">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Type</th>
                  <th>Home</th>
                  <th>Method</th>
                  <th className="n">Amount</th>
                </tr>
              </thead>
              <tbody>
                {d.txns.slice(0, 24).map((x) => (
                  <tr key={x.id}>
                    <td data-label="Date"><div className="cell">{fullDate(x.txn_date)}</div></td>
                    <td data-label="Type"><div className="cell">{CATEGORY_LABEL[x.category] ?? x.category}</div></td>
                    <td data-label="Home"><div className="cell">{x.lease_id ? leasePlace.get(x.lease_id) : ""}</div></td>
                    <td data-label="Method"><div className="cell">{[x.method, x.reference].filter(Boolean).join(" · ")}</div></td>
                    <td data-label="Amount" className={x.kind === "receipt" ? "n" : "n neg"}>
                      <div className="cell">{acct(Number(x.amount), x.kind !== "receipt")}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <h2>Maintenance requests</h2>
        {d.workOrders.length === 0 && <p className="muted">None for their unit.</p>}
        {d.workOrders.length > 0 && (
          <div className="tbl-wrap">
            <table className="tbl rt">
              <thead>
                <tr>
                  <th>Opened</th>
                  <th>Request</th>
                  <th>Vendor</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {[...openWOs, ...d.workOrders.filter((w) => !openWOs.includes(w))].map((w) => (
                  <tr key={w.id}>
                    <td data-label="Opened"><div className="cell">{shortDate(w.opened_on)}</div></td>
                    <td data-label="Request">
                      <div className="cell">
                        {w.title}
                        <span className="cell-sub">{w.number ? `${w.number} · ` : ""}{w.category}</span>
                      </div>
                    </td>
                    <td data-label="Vendor"><div className="cell">{w.vendor ?? <span className="muted">—</span>}</div></td>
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
    </>
  );
}
