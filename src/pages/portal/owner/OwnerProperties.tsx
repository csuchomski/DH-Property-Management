// Owners: their properties at a glance (occupancy, rent, value, equity, cash flow), each opening its page.
import { useOwnerSelection } from "../../../components/OwnerPicker";
import { Performance } from "../../../components/Performance";
import { Loading } from "../../../components/Status";
import { withBase } from "../../../lib/base";
import { money } from "../../../lib/format";
import { currentLease } from "../../../lib/portfolio";
import { computeReturns, type Finances, type Txn, type ValueRow } from "../../../lib/returns";
import { supabase } from "../../../lib/supabase";
import type { Lease, Unit } from "../../../lib/types";
import { useQuery } from "../../../lib/useQuery";

type U = Unit & { leases: Lease[] };
interface Prop {
  id: string;
  address: string;
  city: string;
  kind: string | null;
  year_built: number | null;
  units: U[];
}
interface Data {
  props: Prop[];
  finances: Finances[];
  values: ValueRow[];
  txns: (Txn & { property_id: string })[];
}

const pct1 = (x: number | null) => (x === null || !isFinite(x) ? "—" : `${(x * 100).toFixed(1)}%`);

export default function OwnerProperties() {
  const { ownerId, picker } = useOwnerSelection();
  const data = useQuery<Data>(async () => {
    if (!ownerId) return { data: { props: [], finances: [], values: [], txns: [] }, error: null };
    const p = await supabase.from("properties").select("id, address, city, kind, year_built, units(*, leases(*))").eq("owner_id", ownerId).order("address");
    if (p.error) return { data: null, error: p.error };
    const ids = (p.data ?? []).map((x) => x.id);
    if (!ids.length) return { data: { props: [], finances: [], values: [], txns: [] }, error: null };
    const [f, v, t] = await Promise.all([
      supabase.from("property_finances").select("*").in("property_id", ids),
      supabase.from("property_values").select("*").in("property_id", ids).order("as_of", { ascending: false }),
      supabase.from("transactions").select("property_id, txn_date, kind, category, amount").in("property_id", ids).order("txn_date"),
    ]);
    const error = f.error ?? v.error ?? t.error;
    if (error) return { data: null, error };
    return {
      data: {
        props: (p.data ?? []) as unknown as Prop[],
        finances: (f.data ?? []) as Finances[],
        values: (v.data ?? []) as ValueRow[],
        txns: (t.data ?? []) as (Txn & { property_id: string })[],
      },
      error: null,
    };
  }, [ownerId]);

  const d = data.data;
  const rows = (d?.props ?? []).map((p) => {
    const leased = p.units.map((u) => currentLease(u)).filter((l) => l !== null);
    const r = computeReturns(
      d!.finances.find((f) => f.property_id === p.id) ?? null,
      d!.values.filter((v) => v.property_id === p.id),
      d!.txns.filter((t) => t.property_id === p.id),
    );
    return { p, leased: leased.length, rent: leased.reduce((s, l) => s + Number(l!.rent), 0), r };
  });
  const total = rows.reduce(
    (s, x) => ({ value: s.value + (x.r.value ?? 0), equity: s.equity + (x.r.equity ?? 0), cash: s.cash + x.r.cashFlow, rent: s.rent + x.rent }),
    { value: 0, equity: 0, cash: 0, rent: 0 },
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Properties</h1>
          <p className="sub">Each property's occupancy, value and returns. Open one for the details and to add your mortgage and purchase numbers.</p>
        </div>
        <div className="controls">{picker}</div>
      </div>
      <Loading error={data.error} loading={data.loading && !d} />
      {d && rows.length > 0 && (
        <>
          <div className="stats">
            <div><span>Rent in place</span><b>{money(total.rent)}</b><small>Monthly, all properties</small></div>
            <div><span>Portfolio value</span><b>{total.value ? money(total.value) : "—"}</b><small>{rows.filter((x) => x.r.value === null).length ? `${rows.filter((x) => x.r.value === null).length} without a value yet` : "Latest values"}</small></div>
            <div><span>Equity</span><b>{total.value ? money(total.equity) : "—"}</b><small>Value minus mortgages</small></div>
            <div><span>Cash flow</span><b className={total.cash < 0 ? "neg" : undefined}>{money(total.cash)}</b><small>Last 12 months, after mortgages</small></div>
          </div>
          <div className="prop-cards">
            {rows.map(({ p, leased, rent, r }) => (
              <a key={p.id} className="prop-card" href={withBase(`/portal/properties/${p.id}`)}>
                <div className="prop-card-head">
                  <b>{p.address}</b>
                  <span className="muted">{p.city}{p.kind ? ` · ${p.kind}` : ""}</span>
                </div>
                <dl>
                  <dt>Occupancy</dt>
                  <dd>{leased} of {p.units.length} leased</dd>
                  <dt>Rent in place</dt>
                  <dd>{money(rent)}/mo</dd>
                  <dt>Value</dt>
                  <dd>{r.value !== null ? money(r.value) : <span className="muted">Add a value</span>}</dd>
                  <dt>Equity</dt>
                  <dd>{r.equity !== null ? money(r.equity) : "—"}</dd>
                  <dt>Cash flow</dt>
                  <dd className={r.cashFlow < 0 ? "neg" : undefined}>{money(r.cashFlow / 12)}/mo</dd>
                  <dt>Cash-on-cash</dt>
                  <dd>{r.cashOnCash !== null ? pct1(r.cashOnCash) : <span className="muted">Add purchase</span>}</dd>
                </dl>
                <span className="prop-card-go">Open →</span>
              </a>
            ))}
          </div>
        </>
      )}
      {d && rows.length > 0 && ownerId && (
        <div style={{ marginTop: 18 }}>
          <Performance ownerId={ownerId} />
        </div>
      )}
      {d && rows.length === 0 && <p className="muted">No properties yet.</p>}
    </>
  );
}
