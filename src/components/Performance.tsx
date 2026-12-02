// Performance for a whole portfolio (owner's Properties page) or one property (its page): headline
// figures, plain-language notes, and charts of cash flow, costs as a share of rent, returns, equity
// and rent health over time.
import { useMemo, useState } from "react";
import { BarChart, LineChart } from "./Charts";
import { Loading } from "./Status";
import { BUCKETS, addMonths, performance, summarize, type Bucket, type PerfProperty, type PerfTxn } from "../lib/performance";
import type { Finances, ValueRow } from "../lib/returns";
import { supabase } from "../lib/supabase";
import { useQuery } from "../lib/useQuery";

interface Data {
  rate: number;
  properties: PerfProperty[];
  txns: (PerfTxn & { payee_payer: string | null; description: string | null })[];
  finances: Finances[];
  values: ValueRow[];
}

const COLOR: Record<Bucket, string> = {
  maintenance: "var(--s1)",
  capex: "var(--s2)",
  turnover: "var(--s3)",
  management: "var(--s4)",
  taxes: "var(--s5)",
  utilities: "var(--s6)",
  other: "var(--s7)",
  vacancy: "var(--s8)",
};

const usd0 = (v: number) => (v < 0 ? "−" : "") + "$" + Math.abs(Math.round(v)).toLocaleString("en-US");
const usdK = (v: number) => (Math.abs(v) >= 1000 ? `${v < 0 ? "−" : ""}$${(Math.abs(v) / 1000).toFixed(Math.abs(v) >= 10000 ? 0 : 1)}k` : usd0(v));
const pct = (v: number) => `${(v * 100).toFixed(Math.abs(v) < 0.1 && v !== 0 ? 1 : 0)}%`;
const pct1 = (v: number) => `${(v * 100).toFixed(1)}%`;
const range2 = ([a, b]: [number, number]) => `${Math.round(a * 100)}–${Math.round(b * 100)}%`;
const monthLong = (m: string) => new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
const dayShort = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export function Performance({ ownerId, propertyId }: { ownerId: string; propertyId?: string }) {
  const q = useQuery<Data>(async () => {
    let pq = supabase.from("properties").select("id, units(id, market_rent, leases(start_date, end_date, rent))");
    pq = propertyId ? pq.eq("id", propertyId) : pq.eq("owner_id", ownerId);
    const [o, p] = await Promise.all([supabase.from("owners").select("mgmt_rate").eq("id", ownerId).maybeSingle(), pq]);
    if (o.error || p.error) return { data: null, error: o.error ?? p.error };
    const ids = (p.data ?? []).map((x) => x.id);
    if (!ids.length) return { data: { rate: Number(o.data?.mgmt_rate ?? 0), properties: [], txns: [], finances: [], values: [] }, error: null };
    const [t, f, v] = await Promise.all([
      supabase.from("transactions").select("property_id, txn_date, kind, category, amount, payee_payer, description").in("property_id", ids).order("txn_date"),
      supabase.from("property_finances").select("*").in("property_id", ids),
      supabase.from("property_values").select("*").in("property_id", ids),
    ]);
    const error = t.error ?? f.error ?? v.error;
    if (error) return { data: null, error };
    return {
      data: {
        rate: Number(o.data?.mgmt_rate ?? 0),
        properties: (p.data ?? []) as unknown as PerfProperty[],
        txns: (t.data ?? []) as Data["txns"],
        finances: (f.data ?? []) as Finances[],
        values: (v.data ?? []) as ValueRow[],
      },
      error: null,
    };
  }, [ownerId, propertyId]);
  const [range, setRange] = useState<12 | 24 | 0>(12);

  const perf = useMemo(() => (q.data ? performance(q.data) : null), [q.data]);
  if (!q.data || !perf) return <Loading error={q.error} loading={q.loading} />;
  if (!perf.months.length || !q.data.txns.length)
    return (
      <div className="card">
        <h2>Performance</h2>
        <p className="muted">Charts appear once there's a full month of rent and bills in the ledger.</p>
      </div>
    );

  const all = perf.months;
  const shown = range ? all.slice(-range) : all;
  const labels = shown.map((m) => m.ym);
  const s = summarize(shown);
  const latest = shown[shown.length - 1];
  const first = all[0].ym;
  const avgCash = s.cashFlow / shown.length;

  // Plain-language notes.
  const notes: string[] = [];
  const rangeTxns = q.data.txns.filter((t) => t.txn_date.slice(0, 7) >= labels[0] && t.txn_date.slice(0, 7) <= labels[labels.length - 1]);
  for (const b of BUCKETS) {
    const share = s.share[b.key];
    if (!b.typical || share === null) continue;
    if (share > b.typical[1] && s.costs[b.key] > 100) {
      const biggest = rangeTxns.filter((t) => t.kind === "disbursement" && b.categories.includes(t.category)).sort((a, c) => Number(c.amount) - Number(a.amount))[0];
      notes.push(
        `${b.label} ran ${pct(share)} of rent, above the usual ${range2(b.typical)}` +
          (biggest ? `. The biggest item: ${usd0(Number(biggest.amount))} on ${dayShort(biggest.txn_date)}${biggest.payee_payer ? ` (${biggest.payee_payer}${biggest.description ? `, ${biggest.description}` : ""})` : ""}.` : ".") +
          (b.key === "capex" ? " Capital work comes in lumps; judge it over a few years." : ""),
      );
    }
  }
  if (s.collection !== null && s.collection < 0.98) notes.push(`${pct(s.collection)} of rent due was collected over this period.`);
  if (s.collection !== null && s.collection >= 0.995) notes.push("Every dollar of rent due was collected.");
  if (all.length < 12) notes.push(`Records start in ${monthLong(first)}, so 12-month figures are based on ${all.length} month${all.length === 1 ? "" : "s"} for now.`);
  if (perf.cashInvested === null) notes.push("Add the purchase and mortgage numbers on each property page to see cash-on-cash return and equity.");
  if (!q.data.values.length) notes.push("Add a current value on each property page to see cap rate and equity.");

  const bucketSeries = BUCKETS.map((b) => ({
    key: b.key,
    label: b.label,
    color: COLOR[b.key],
    values: shown.map((m) => (m.income > 0 ? m.costs[b.key] / m.income : null)),
  })).filter((x) => x.values.some((v) => v !== null && Math.abs(v) > 0.0001));
  const equityMonths = shown.some((m) => m.equity);

  return (
    <div className="card performance">
      <div className="card-head">
        <h2>Performance</h2>
        <div className="perf-controls">
          <span className="muted sm">Through {monthLong(all[all.length - 1].ym)}</span>
          <div className="seg" role="group" aria-label="Period">
            {([12, 24, 0] as const).map((r) => (
              <button key={r} className={range === r ? "on" : ""} onClick={() => setRange(r)}>
                {r ? `${r} months` : "All"}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="stats perf-stats">
        <div>
          <span>Cash flow</span>
          <b className={s.cashFlow < 0 ? "neg" : undefined}>{usd0(s.cashFlow)}</b>
          <small>{usd0(avgCash)} a month, after mortgage</small>
        </div>
        <div>
          <span>Cash-on-cash</span>
          <b>{latest.coc !== null ? pct1(latest.coc) : "—"}</b>
          <small>{latest.coc !== null ? `last ${latest.windowMonths < 12 ? `${latest.windowMonths} months, annualized` : "12 months"}` : "needs purchase numbers"}</small>
        </div>
        <div>
          <span>Operating costs</span>
          <b>{s.opexRatio !== null ? pct(s.opexRatio) : "—"}</b>
          <small>of rent, before mortgage and capital work</small>
        </div>
        <div>
          <span>Rent collected</span>
          <b>{s.collection !== null ? pct(s.collection) : "—"}</b>
          <small>of rent due{s.payouts ? ` · ${usd0(s.payouts)} paid out to you` : ""}</small>
        </div>
      </div>

      {notes.length > 0 && (
        <ul className="perf-notes">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}

      <div className="perf-grid">
        <section>
          <h3>Cash flow by month</h3>
          <BarChart
            labels={labels}
            series={[{ key: "cf", label: "Cash flow", color: "var(--s1)", values: shown.map((m) => m.cashFlow) }]}
            format={usd0}
            axisFormat={usdK}
            caption="Rent and other income, minus every cost, capital work and the mortgage."
          />
        </section>

        <section>
          <h3>Costs as a share of rent</h3>
          <BarChart
            labels={labels}
            series={bucketSeries}
            format={pct}
            axisFormat={pct}
            caption="Each month's costs divided by that month's rent. Big months are usually a repair or capital item."
          />
        </section>

        <section>
          <h3>Returns over time</h3>
          <LineChart
            labels={labels}
            series={[
              { key: "coc", label: "Cash-on-cash", color: "var(--s1)", values: shown.map((m) => m.coc) },
              { key: "cap", label: "Cap rate", color: "var(--s2)", values: shown.map((m) => m.capRate) },
            ]}
            format={pct1}
            axisFormat={pct}
            caption="Rolling 12 months (annualized until a year of records builds up). Starts once 3 months are on record."
          />
        </section>

        <section>
          <h3>Equity built</h3>
          {equityMonths ? (
            <BarChart
              labels={labels}
              series={[
                { key: "down", label: "Down payment", color: "var(--s1)", values: shown.map((m) => m.equity?.downPayment ?? null) },
                { key: "principal", label: "Mortgage paid down", color: "var(--s2)", values: shown.map((m) => m.equity?.principal ?? null) },
                { key: "appr", label: "Appreciation", color: "var(--s3)", values: shown.map((m) => m.equity?.appreciation ?? null) },
              ]}
              format={usd0}
              axisFormat={usdK}
              caption="Your equity (value minus mortgage) by where it came from. Value is the latest one entered for each month."
            />
          ) : (
            <p className="muted sm">Add a current value and the purchase and mortgage numbers to see your equity grow.</p>
          )}
        </section>

        <section>
          <h3>Rent health</h3>
          <LineChart
            labels={labels}
            series={[
              { key: "col", label: "Rent collected (of due)", color: "var(--s1)", values: shown.map((m) => m.collection) },
              { key: "econ", label: "Economic occupancy", color: "var(--s2)", values: shown.map((m) => m.economicOcc) },
              { key: "phys", label: "Units leased", color: "var(--s3)", values: shown.map((m) => m.physicalOcc) },
            ]}
            format={pct}
            axisFormat={pct}
            caption="Rent collected is that month's rent received divided by rent due; above 100% means late rent was caught up. Economic occupancy is rent due divided by market rent for every unit."
          />
        </section>

        <section>
          <h3>This period vs typical</h3>
          <div className="tbl-wrap">
            <table className="tbl perf-bench">
              <thead>
                <tr>
                  <th>Cost</th>
                  <th className="n">Amount</th>
                  <th className="n">Of rent</th>
                  <th>Typical</th>
                </tr>
              </thead>
              <tbody>
                {BUCKETS.map((b) => {
                  const share = s.share[b.key];
                  const over = b.typical && share !== null && share > b.typical[1];
                  return (
                    <tr key={b.key}>
                      <td>
                        <span className="swatch" style={{ background: COLOR[b.key] }} aria-hidden="true" /> {b.label}
                        <div className="muted sm">{b.note}</div>
                      </td>
                      <td className="n">{usd0(s.costs[b.key])}</td>
                      <td className="n">
                        {share !== null ? pct(share) : "—"}
                        {over && <span className="tag warn perf-over">above typical</span>}
                      </td>
                      <td>{b.typical ? range2(b.typical) : "varies"}</td>
                    </tr>
                  );
                })}
                <tr className="total">
                  <td>Operating costs (excludes capital work and vacancy)</td>
                  <td className="n">{usd0(s.operating)}</td>
                  <td className="n">{s.opexRatio !== null ? pct(s.opexRatio) : "—"}</td>
                  <td>35–50%</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="muted sm" style={{ marginTop: 6 }}>
            Typical ranges are rough rules of thumb for small rental buildings, not a standard. Rent: {usd0(s.income)} over{" "}
            {shown.length} month{shown.length === 1 ? "" : "s"} ({monthLong(labels[0])} to {monthLong(addMonths(labels[labels.length - 1], 0))}).
          </p>
        </section>
      </div>
    </div>
  );
}
