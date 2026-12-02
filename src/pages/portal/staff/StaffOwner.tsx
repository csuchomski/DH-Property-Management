// One owner, everything about them: contact and terms, properties, trust balance, money, work orders, vendors.
import { useParams } from "react-router-dom";
import { AlertsSection } from "../../../components/OwnerAlerts";
import { FiledDocs } from "../../../components/FiledDocs";
import { OWNER_KINDS } from "../../../lib/documents";
import { MarketRentCheck, economics } from "../../../components/MarketRent";
import { ComingUp, LeasingCard } from "../../../components/HeadsUp";
import OwnerUpdates from "../../../components/OwnerUpdates";
import { Loading, WorkOrderTag } from "../../../components/Status";
import { withBase } from "../../../lib/base";
import { acct, fullDate, money, pct, shortDate } from "../../../lib/format";
import { supabase } from "../../../lib/supabase";
import { CATEGORY_LABEL, isExpense, isIncome, type Lease, type Owner, type Property, type Unit, type WorkOrder } from "../../../lib/types";
import { useQuery } from "../../../lib/useQuery";
import { tradeLabel, type Trade, type VendorPreference } from "../../../lib/vendors";
import { useStickyHead } from "../../../lib/useStickyHead";

type LeaseT = Omit<Lease, "lease_tenants"> & { lease_tenants: { tenants: { id: string; full_name: string } | null }[] };
type PropertyFull = Property & { units: (Unit & { leases: LeaseT[] })[] };
type OwnerFull = Owner & { notes: string | null };

interface Txn {
  id: string;
  txn_date: string;
  kind: "receipt" | "disbursement";
  category: string;
  amount: number;
  payee_payer: string | null;
  reference: string | null;
  property_id: string;
}

interface Data {
  owner: OwnerFull;
  properties: PropertyFull[];
  txns: Txn[];
  workOrders: (WorkOrder & { properties: { address: string } | null })[];
  prefs: VendorPreference[];
  trades: Trade[];
  trust: { balance: number; fee_due: number; reserve_target: number; available: number } | null;
  byProperty: Map<string, number>;
  accounts: { email: string | null; full_name: string | null }[];
}

const yearAgo = () => {
  const d = new Date();
  d.setFullYear(d.getFullYear() - 1);
  return d.toISOString().slice(0, 10);
};
const currentLease = (u: { leases: LeaseT[] }) =>
  [...u.leases].filter((l) => l.status !== "ended").sort((a, b) => b.start_date.localeCompare(a.start_date))[0] ?? null;

const STATUS_LABEL: Record<VendorPreference["status"], [string, string]> = {
  pending: ["Not reviewed", "warn"],
  approved: ["Approved", "ok"],
  declined: ["Declined", "flag"],
};

export default function StaffOwner() {
  const { id = "" } = useParams();
  const data = useQuery<Data>(async () => {
    const [o, p, t, w, v, tr, bal, pos, acc] = await Promise.all([
      supabase.from("owners").select("*").eq("id", id).single(),
      supabase
        .from("properties")
        .select("*, units(*, leases(*, lease_tenants(tenants(id, full_name))))")
        .eq("owner_id", id)
        .order("address"),
      supabase
        .from("transactions")
        .select("id, txn_date, kind, category, amount, payee_payer, reference, property_id, properties!inner(owner_id)")
        .eq("properties.owner_id", id)
        .gte("txn_date", yearAgo())
        .order("txn_date", { ascending: false }),
      supabase
        .from("work_orders")
        .select("*, properties!inner(owner_id, address)")
        .eq("properties.owner_id", id)
        .not("status", "in", "(closed,declined)")
        .order("opened_on", { ascending: false }),
      supabase.from("owner_vendor_preferences").select("*").eq("owner_id", id).order("created_at", { ascending: false }),
      supabase.from("trades").select("key, label, sort, active"),
      supabase.rpc("trust_owner_balances"),
      supabase.rpc("owner_trust_position", { p_owner: id }),
      supabase.from("profiles").select("email, full_name").eq("owner_id", id),
    ]);
    const error = o.error ?? p.error ?? t.error ?? w.error ?? v.error ?? tr.error;
    if (error) return { data: null, error };
    const b = ((bal.data ?? []) as { owner_id: string; balance: number; fee_due: number; reserve_target: number; available: number }[]).find(
      (x) => x.owner_id === id,
    );
    return {
      data: {
        owner: o.data as OwnerFull,
        properties: (p.data ?? []) as unknown as PropertyFull[],
        txns: (t.data ?? []) as unknown as Txn[],
        workOrders: (w.data ?? []) as unknown as Data["workOrders"],
        prefs: (v.data ?? []) as VendorPreference[],
        trades: (tr.data ?? []) as Trade[],
        trust: b ? { balance: Number(b.balance), fee_due: Number(b.fee_due), reserve_target: Number(b.reserve_target), available: Number(b.available) } : null,
        byProperty: new Map(((pos.data ?? []) as { property_id: string; balance: number }[]).map((r) => [r.property_id, Number(r.balance)])),
        accounts: (acc.data ?? []) as Data["accounts"],
      },
      error: null,
    };
  }, [id]);

  const d = data.data;
  const head = useStickyHead();
  if (!d) return <Loading error={data.error} loading={data.loading} />;
  const o = d.owner;
  const units = d.properties.flatMap((p) => p.units);
  const leased = units.map(currentLease).filter((l): l is LeaseT => !!l);
  const econ = economics(d.properties.flatMap((p) => p.units.map((u) => ({ unit: u, place: `${p.address}${u.label ? ` — ${u.label}` : ""}`, rent: currentLease(u)?.rent ?? null }))));
  const rent = leased.reduce((s, l) => s + Number(l.rent), 0);
  const income = d.txns.filter((t) => isIncome(t.category)).reduce((s, t) => s + Number(t.amount), 0);
  const expenses = d.txns.filter((t) => isExpense(t.category)).reduce((s, t) => s + Number(t.amount), 0);
  const fees = d.txns.filter((t) => t.category === "management_fee").reduce((s, t) => s + Number(t.amount), 0);
  const payouts = d.txns.filter((t) => t.category === "owner_distribution");
  const paidOut = payouts.reduce((s, t) => s + Number(t.amount), 0);
  const address = new Map(d.properties.map((p) => [p.id, p.address]));
  const waiting = d.workOrders.filter((w) => w.status === "awaiting_approval");
  const q = `owner=${o.id}`;

  return (
    <>
      <div ref={head.ref} className={head.className}>
        <div>
          <p className="crumbs">
            <a href={withBase("/portal/owners")}>Owners</a> /
          </p>
          <h1>{o.name}</h1>
          <p className="sub">
            {pct(o.mgmt_rate)} of collected rent · approval threshold {money(o.approval_threshold)} · reserve{" "}
            {money(o.reserve_target)}
          </p>
        </div>
        <div className="controls">
          <a className="btn btn-ghost btn-sm" href={withBase(`/portal/messages?new=1&owner=${id}`)}>Message</a>
          <a className="btn btn-ghost btn-sm" href={withBase(`/portal/statements?${q}`)}>Statement</a>
          <a className="btn btn-ghost btn-sm" href={withBase(`/portal/trust-books?tab=ledgers&${q}`)}>Owner ledger</a>
          <a className="btn btn-ghost btn-sm" href={withBase(`/portal/tax?${q}`)}>Tax summary</a>
        </div>
      </div>

      <div className="stats">
        <div>
          <span>Portfolio</span>
          <b>
            {d.properties.length} {d.properties.length === 1 ? "property" : "properties"}
          </b>
          <small>
            {units.length} units · {leased.length} leased
          </small>
        </div>
        <div>
          <span>Rent in place</span>
          <b>{money(rent)}</b>
          <small>Monthly</small>
        </div>
        <div>
          <span>Trust balance</span>
          <b className={d.trust && d.trust.balance < 0 ? "neg" : undefined}>{d.trust ? money(d.trust.balance) : "—"}</b>
          <small>
            {d.trust ? `${money(d.trust.available)} available to pay out${d.trust.fee_due ? ` · ${money(d.trust.fee_due)} fee due` : ""}` : ""}
          </small>
        </div>
        <div>
          <span>Last 12 months</span>
          <b>{money(paidOut)}</b>
          <small>
            paid out · {money(income)} in · {money(expenses)} expenses · {money(fees)} fees
          </small>
        </div>
      </div>
      <MarketRentCheck e={econ} />

      <div className="detail-grid">
        <div className="card">
          <h2>Contact</h2>
          <dl className="kv">
            {o.contact_name && (
              <>
                <dt>Contact</dt>
                <dd>{o.contact_name}</dd>
              </>
            )}
            <dt>Phone</dt>
            <dd>{o.phone ? <a href={`tel:${o.phone.replace(/[^\d+]/g, "")}`}>{o.phone}</a> : <span className="muted">—</span>}</dd>
            <dt>Email</dt>
            <dd>{o.email ? <a href={`mailto:${o.email}`}>{o.email}</a> : <span className="muted">—</span>}</dd>
            <dt>Payouts to</dt>
            <dd>{o.ach_last4 ? `ACH ending ${o.ach_last4}` : <span className="muted">No account on file</span>}</dd>
            <dt>Portal</dt>
            <dd>
              {d.accounts.length ? (
                d.accounts.map((a) => a.email).join(", ")
              ) : (
                <span className="muted">Hasn't signed in yet{o.email ? ` (they sign in with ${o.email})` : ""}</span>
              )}
            </dd>
          </dl>
          {o.notes && <p className="vendor-notes" style={{ marginTop: 12 }}>{o.notes}</p>}
          <p style={{ marginTop: 10, fontSize: ".9rem" }}>
            <a href={withBase("/portal/owners")}>Edit on the Owners page →</a>
          </p>
        </div>

        <div className="card">
          <h2>Preferred vendors</h2>
          {d.prefs.length === 0 && <p className="muted">None. You use your own list for their properties.</p>}
          <ul className="plain-list">
            {d.prefs.map((v) => (
              <li key={v.id}>
                <b>{tradeLabel(d.trades, v.trade)}:</b> {v.name}
                {v.phone && <> · <a href={`tel:${v.phone.replace(/[^\d+]/g, "")}`}>{v.phone}</a></>}
                <span className="muted"> · {v.property_id ? address.get(v.property_id) ?? "one property" : "all properties"}</span>
                <span className={`tag ${STATUS_LABEL[v.status][1]}`} style={{ marginLeft: 6 }}>{STATUS_LABEL[v.status][0]}</span>
              </li>
            ))}
          </ul>
          {d.prefs.some((v) => v.status === "pending") && (
            <p style={{ marginTop: 10, fontSize: ".9rem" }}>
              <a href={withBase("/portal/vendors")}>Review on the Vendors page →</a>
            </p>
          )}
        </div>
      </div>

      <OwnerUpdates key={o.id + o.notify_mode} ownerId={o.id} mode={o.notify_mode ?? "all"} email={o.email} staff onSaved={data.reload} />

      <div className="card">
        <h2>Properties</h2>
        {d.properties.length === 0 && <p className="muted">No properties yet.</p>}
        {d.properties.length > 0 && (
          <div className="tbl-wrap">
            <table className="tbl rt">
              <thead>
                <tr>
                  <th>Property</th>
                  <th>Tenants</th>
                  <th className="n">Rent in place</th>
                  <th className="n">Trust balance</th>
                </tr>
              </thead>
              <tbody>
                {d.properties.map((p) => {
                  const pl = p.units.map(currentLease);
                  const bal = d.byProperty.get(p.id) ?? 0;
                  return (
                    <tr key={p.id}>
                      <td data-label="Property">
                        <div className="cell">
                          <a href={withBase(`/portal/properties/${p.id}`)}>{p.address}</a>
                          <span className="cell-sub">
                            {p.city} · {p.units.length} {p.units.length === 1 ? "unit" : "units"}
                            {p.kind ? ` · ${p.kind}` : ""}
                          </span>
                        </div>
                      </td>
                      <td data-label="Tenants">
                        <div className="cell">
                          {p.units.length === 0 && <span className="muted">No units</span>}
                          {p.units.map((u, i) => {
                            const l = pl[i];
                            return (
                              <span className="cell-line" key={u.id}>
                                {p.units.length > 1 && <b>{u.label || "Unit"}: </b>}
                                {l && l.lease_tenants.length ? (
                                  l.lease_tenants.map((x, j) =>
                                    x.tenants ? (
                                      <span key={x.tenants.id}>
                                        {j > 0 && ", "}
                                        <a href={withBase(`/portal/tenants/${x.tenants.id}`)}>{x.tenants.full_name}</a>
                                      </span>
                                    ) : null,
                                  )
                                ) : (
                                  <span className="muted">Vacant</span>
                                )}
                              </span>
                            );
                          })}
                        </div>
                      </td>
                      <td data-label="Rent in place" className="n">
                        <div className="cell">{acct(pl.reduce((s, l) => s + (l ? Number(l.rent) : 0), 0))}</div>
                      </td>
                      <td data-label="Trust balance" className={bal < 0 ? "n neg" : "n"}>
                        <div className="cell">{acct(bal)}</div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="split">
        <ComingUp owner={id} staff />
        <LeasingCard owner={id} staff />
      </div>

      <FiledDocs
        ownerId={id}
        kinds={OWNER_KINDS}
        title="Owner documents"
        empty="No management agreement, W-9 or tax forms on file yet."
        hint="Filed to the owner (not a property). They see these on their Documents page; agreements, tax forms and notices email them."
      />

      <AlertsSection owner={id} />

      <div className="card">
        <div className="card-head">
          <h2>Open work orders</h2>
          <span className="muted">{waiting.length ? `${waiting.length} waiting on their approval` : `${d.workOrders.length} open`}</span>
        </div>
        {d.workOrders.length === 0 && <p className="muted">Nothing open.</p>}
        {d.workOrders.length > 0 && (
          <div className="tbl-wrap">
            <table className="tbl rt">
              <thead>
                <tr>
                  <th>Opened</th>
                  <th>Work order</th>
                  <th>Vendor</th>
                  <th className="n">Bid</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {d.workOrders.map((w) => (
                  <tr key={w.id}>
                    <td data-label="Opened"><div className="cell">{shortDate(w.opened_on)}</div></td>
                    <td data-label="Work order">
                      <div className="cell">
                        {w.title}
                        <span className="cell-sub">
                          {w.number ? `${w.number} · ` : ""}
                          <a href={withBase(`/portal/properties/${w.property_id}`)}>{w.properties?.address}</a>
                        </span>
                      </div>
                    </td>
                    <td data-label="Vendor"><div className="cell">{w.vendor ?? <span className="muted">—</span>}</div></td>
                    <td data-label="Bid" className="n"><div className="cell">{w.bid_amount !== null ? acct(Number(w.bid_amount)) : "—"}</div></td>
                    <td data-label="Status"><div className="cell"><WorkOrderTag status={w.status} closedOn={w.closed_on} /></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Payouts, last 12 months</h2>
          <a href={withBase(`/portal/transactions?${q}`)}>Their entries in the Ledger →</a>
        </div>
        {payouts.length === 0 && <p className="muted">No payouts in the last 12 months.</p>}
        {payouts.length > 0 && (
          <div className="tbl-wrap">
            <table className="tbl rt">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Property</th>
                  <th>Ref</th>
                  <th className="n">Amount</th>
                </tr>
              </thead>
              <tbody>
                {payouts.slice(0, 24).map((t) => (
                  <tr key={t.id}>
                    <td data-label="Date"><div className="cell">{fullDate(t.txn_date)}</div></td>
                    <td data-label="Property"><div className="cell">{address.get(t.property_id)}</div></td>
                    <td data-label="Ref"><div className="cell">{t.reference ?? ""}</div></td>
                    <td data-label="Amount" className="n"><div className="cell">{acct(Number(t.amount))}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted" style={{ fontSize: ".85rem", marginTop: 8 }}>
          By category over 12 months:{" "}
          {Object.entries(
            d.txns.reduce<Record<string, number>>((m, t) => ({ ...m, [t.category]: (m[t.category] ?? 0) + Number(t.amount) }), {}),
          )
            .sort((a, b) => b[1] - a[1])
            .map(([c, v]) => `${CATEGORY_LABEL[c] ?? c} ${money(v)}`)
            .join(" · ") || "no activity"}
        </p>
      </div>
    </>
  );
}
