// Owners: one property — returns, value, mortgage, units and tenants, repairs, money and documents.
import { useParams } from "react-router-dom";
import { DocumentsPanel } from "../../../components/DocViewer";
import { InvestmentPanel } from "../../../components/Investment";
import { Performance } from "../../../components/Performance";
import { InspectionsCard } from "../../../components/InspectionsCard";
import MapEmbed from "../../../components/MapEmbed";
import { LeaseTag, Loading, WorkOrderTag } from "../../../components/Status";
import { withBase } from "../../../lib/base";
import type { DocumentRow } from "../../../lib/documents";
import { fullDate, money, shortDate } from "../../../lib/format";
import { currentLease, tenantNames } from "../../../lib/portfolio";
import { supabase } from "../../../lib/supabase";
import type { Lease, Unit, WorkOrder } from "../../../lib/types";
import { useQuery } from "../../../lib/useQuery";
import { useStickyHead } from "../../../lib/useStickyHead";

type L = Lease & { lease_tenants: { tenants: { id: string; full_name: string } | null }[] };
type U = Unit & { leases: L[] };
interface Prop {
  id: string;
  owner_id: string;
  address: string;
  city: string;
  state: string | null;
  zip: string | null;
  kind: string | null;
  year_built: number | null;
  units: U[];
}
interface Data {
  p: Prop;
  wos: WorkOrder[];
  docs: DocumentRow[];
}

export default function OwnerProperty() {
  const { id = "" } = useParams();
  const data = useQuery<Data>(async () => {
    const [p, w, d] = await Promise.all([
      supabase.from("properties").select("*, units(*, leases(*, lease_tenants(tenants(id, full_name))))").eq("id", id).single(),
      supabase.from("work_orders").select("*").eq("property_id", id).order("opened_on", { ascending: false }).limit(20),
      supabase.from("documents").select("*").eq("property_id", id).neq("kind", "inspection_photo").order("created_at", { ascending: false }),
    ]);
    const error = p.error ?? w.error ?? d.error;
    if (error) return { data: null, error };
    return { data: { p: p.data as unknown as Prop, wos: (w.data ?? []) as WorkOrder[], docs: (d.data ?? []) as DocumentRow[] }, error: null };
  }, [id]);

  const head = useStickyHead();
  if (!data.data) return <Loading error={data.error} loading={data.loading} />;
  const { p, wos, docs } = data.data;
  const units = [...p.units].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  const leased = units.map((u) => currentLease(u)).filter((l) => l !== null);
  const rent = leased.reduce((s, l) => s + Number(l!.rent), 0);
  const open = wos.filter((w) => w.status !== "closed" && w.status !== "declined");
  const fullAddress = `${p.address}, ${p.city}, ${p.state ?? "WI"} ${p.zip ?? ""}`.trim();

  return (
    <>
      <div ref={head.ref} className={head.className}>
        <div>
          <p className="crumbs">
            <a href={withBase("/portal/properties")}>Properties</a> /
          </p>
          <h1>{p.address}</h1>
          <p className="sub">
            {p.city}
            {p.kind ? ` · ${p.kind}` : ""}
            {p.year_built ? ` · built ${p.year_built}` : ""} · {units.length} {units.length === 1 ? "unit" : "units"}
          </p>
        </div>
        <div className="controls">
          <a className="btn btn-ghost btn-sm" href={withBase(`/portal/messages?new=1&property=${p.id}&subject=${encodeURIComponent(p.address)}`)}>
            Message us
          </a>
          <a className="btn btn-ghost btn-sm" href={withBase("/portal/statements")}>Statements</a>
        </div>
      </div>

      <div className="stats">
        <div><span>Occupancy</span><b>{leased.length} of {units.length}</b><small>units leased</small></div>
        <div><span>Rent in place</span><b>{money(rent)}</b><small>Monthly</small></div>
        <div><span>Open repairs</span><b>{open.length}</b><small>{open.some((w) => w.status === "awaiting_approval") ? "One needs your approval" : "In progress"}</small></div>
        <div>
          <span>Next lease end</span>
          <b>{(() => { const next = leased.map((l) => l!.end_date).filter((x): x is string => !!x).sort()[0]; return next ? fullDate(next) : "—"; })()}</b>
          <small>Current leases</small>
        </div>
      </div>

      <InvestmentPanel property={p} />

      <Performance ownerId={p.owner_id} propertyId={p.id} />

      <div className="card">
        <h2>Units and tenants</h2>
        <div className="tbl-wrap">
          <table className="tbl rt">
            <thead>
              <tr>
                <th>Unit</th>
                <th>Tenant</th>
                <th>Size</th>
                <th className="n">Rent</th>
                <th>Lease ends</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {units.map((u) => {
                const l = currentLease(u) as L | null;
                return (
                  <tr key={u.id}>
                    <td data-label="Unit"><div className="cell">{u.label ? `Unit ${u.label}` : "Whole house"}</div></td>
                    <td data-label="Tenant"><div className="cell">{l ? tenantNames(l) || "—" : <span className="muted">Vacant</span>}</div></td>
                    <td data-label="Size"><div className="cell">{u.beds !== null ? `${Number(u.beds)} bd` : ""}{u.baths !== null ? ` / ${Number(u.baths)} ba` : ""}</div></td>
                    <td data-label="Rent" className="n"><div className="cell">{l ? money(l.rent) : u.asking_rent ? <span className="muted">asking {money(u.asking_rent)}</span> : "—"}</div></td>
                    <td data-label="Lease ends"><div className="cell">{l ? (l.end_date ? fullDate(l.end_date) : "Month to month") : "—"}</div></td>
                    <td data-label="Status">
                      <div className="cell">
                        {l ? <LeaseTag status={l.status} /> : <span className={`tag ${u.status === "listed" ? "warn" : "flag"}`}>{u.status === "listed" ? "Leasing" : u.status === "turnover" ? "Turnover" : "Vacant"}</span>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="detail-grid">
        <div className="card">
          <div className="card-head">
            <h2>Repairs</h2>
            <a href={withBase("/portal/work-orders")}>All maintenance →</a>
          </div>
          {wos.length === 0 && <p className="muted">No repairs yet.</p>}
          <ul className="plain-list">
            {wos.slice(0, 8).map((w) => (
              <li key={w.id} className="repair-line">
                <span>
                  <b>{w.title}</b> <span className="muted sm">· {shortDate(w.opened_on)}{w.cost !== null ? ` · ${money(w.cost)}` : w.bid_amount !== null ? ` · bid ${money(w.bid_amount)}` : ""}</span>
                </span>
                <WorkOrderTag status={w.status} />
              </li>
            ))}
          </ul>
        </div>
        <div className="card">
          <h2>Location</h2>
          <MapEmbed address={fullAddress} height={220} />
        </div>
      </div>

      <InspectionsCard propertyId={p.id} />

      <DocumentsPanel docs={docs} empty="No documents for this property yet." />
    </>
  );
}
