// A property as an investment: its value (with history), the owner's purchase and mortgage numbers,
// and the returns worked out from those plus the trust ledger. Owners edit their own; staff anyone's.
import { useState, type ReactNode } from "react";
import { computeReturns, estimateBalance, SOURCE_LABEL, zillowUrl, type Finances, type Txn, type ValueRow } from "../lib/returns";
import { dayDate, fullDate, money, todayISO } from "../lib/format";
import { supabase } from "../lib/supabase";
import { useQuery } from "../lib/useQuery";
import { FormMessage } from "./Forms";
import { Loading } from "./Status";

export interface PropertyLite {
  id: string;
  address: string;
  city: string;
  state?: string | null;
  zip?: string | null;
}

interface Data {
  finances: Finances | null;
  values: ValueRow[];
  txns: Txn[];
}

const pct1 = (x: number | null) => (x === null || !isFinite(x) ? "—" : `${(x * 100).toFixed(1)}%`);
const signed = (x: number) => (x < 0 ? `−${money(-x)}` : money(x));

export function useInvestment(propertyId: string) {
  return useQuery<Data>(async () => {
    const [f, v, t] = await Promise.all([
      supabase.from("property_finances").select("*").eq("property_id", propertyId).maybeSingle(),
      supabase.from("property_values").select("*").eq("property_id", propertyId).order("as_of", { ascending: false }).order("created_at", { ascending: false }),
      supabase.from("transactions").select("txn_date, kind, category, amount").eq("property_id", propertyId).order("txn_date"),
    ]);
    const error = f.error ?? v.error ?? t.error;
    if (error) return { data: null, error };
    return { data: { finances: (f.data as Finances | null) ?? null, values: (v.data ?? []) as ValueRow[], txns: (t.data ?? []) as Txn[] }, error: null };
  }, [propertyId]);
}

export function InvestmentPanel({ property, staff }: { property: PropertyLite; staff?: boolean }) {
  const q = useInvestment(property.id);
  if (!q.data) return <Loading error={q.error} loading={q.loading} />;
  const r = computeReturns(q.data.finances, q.data.values, q.data.txns);
  return (
    <>
      <ReturnsCard r={r} staff={staff} />
      <div className="detail-grid">
        <ValueCard property={property} values={q.data.values} staff={staff} onChange={q.reload} />
        <NumbersCard property={property} f={q.data.finances} staff={staff} onChange={q.reload} />
      </div>
    </>
  );
}

function Metric({ label, value, sub, help }: { label: string; value: ReactNode; sub?: ReactNode; help: string }) {
  return (
    <div className="metric">
      <span className="metric-label">{label}</span>
      <b>{value}</b>
      {sub && <small>{sub}</small>}
      <details className="metric-help">
        <summary>What's this?</summary>
        <p>{help}</p>
      </details>
    </div>
  );
}

function ReturnsCard({ r, staff }: { r: ReturnType<typeof computeReturns>; staff?: boolean }) {
  const basis = r.monthsOnRecord === 0 ? "No ledger history yet" : r.monthsOnRecord < 12 ? `Last ${r.monthsOnRecord} months, annualized` : "Last 12 months";
  return (
    <div className="card">
      <div className="card-head">
        <h2>Returns</h2>
        <span className="muted sm">{basis} · estimates, not tax or investment advice</span>
      </div>
      {r.missing.length > 0 && (
        <p className="notice sm">
          Add the {r.missing.join(", ")} below to fill in every figure{staff ? "" : ". Only you and DH can see these numbers"}.
        </p>
      )}
      <div className="metrics">
        <Metric
          label="Cash flow"
          value={<span className={r.cashFlow < 0 ? "neg" : undefined}>{signed(r.cashFlow)}</span>}
          sub={`${signed(r.cashFlow / 12)} a month`}
          help="What the property put in your pocket over the year: rent and other income, minus operating expenses, our fees, costs you pay yourself (escrowed taxes and insurance, HOA) and mortgage payments."
        />
        <Metric
          label="Cash-on-cash (ROI)"
          value={pct1(r.cashOnCash)}
          sub={r.cashInvested !== null ? `on ${money(r.cashInvested)} invested` : "needs purchase details"}
          help="Yearly cash flow divided by the cash you put in: down payment, closing costs and improvements. The return on your own money, before appreciation."
        />
        <Metric
          label="Return on equity"
          value={pct1(r.roe)}
          sub={r.totalRoe !== null ? `${pct1(r.totalRoe)} with principal paid down` : r.equity !== null ? `on ${money(r.equity)} equity` : "needs value"}
          help="Yearly cash flow divided by the equity you have in the property today (value minus mortgage). It shows how hard your equity is working now. The second figure adds a year of mortgage principal paid down, which also builds your wealth."
        />
        <Metric
          label="IRR"
          value={pct1(r.irr)}
          sub={r.irr !== null ? (r.irrAssumedMonths ? `${r.irrAssumedMonths} early months estimated` : "since purchase") : "needs purchase, value and date"}
          help={`The yearly return over everything since you bought it, counting when money came in and out: the cash you put in, every month's cash flow, and what you'd walk away with if you sold today (equity minus selling costs).${
            r.irrAssumedMonths ? ` Months before our records begin use the average monthly cash flow we've seen (${r.irrAssumedMonths} months), so treat it as an estimate.` : ""
          }`}
        />
        <Metric
          label="Cap rate"
          value={pct1(r.capRate)}
          sub={`NOI ${signed(r.noi)}`}
          help="Net operating income (income minus operating costs, before the mortgage) divided by today's value. Lets you compare properties regardless of how they're financed."
        />
        <Metric
          label="Equity"
          value={r.equity !== null ? money(r.equity) : "—"}
          sub={r.ltv !== null ? `${pct1(r.ltv)} loan-to-value` : r.balance === null ? "add mortgage balance" : undefined}
          help="Current value minus what's left on the mortgage. The mortgage balance is rolled forward from the last balance you entered using the rate and payment."
        />
        <Metric
          label="Appreciation"
          value={r.appreciation !== null ? <span className={r.appreciation < 0 ? "neg" : undefined}>{signed(r.appreciation)}</span> : "—"}
          sub={r.appreciationRate !== null ? `${pct1(r.appreciationRate)} a year since purchase` : undefined}
          help="Today's value minus what you paid, and the yearly rate that growth works out to."
        />
      </div>
      <details className="returns-math">
        <summary>See the year's numbers</summary>
        <table className="tbl">
          <tbody>
            <tr><td>Rent and other income</td><td className="n">{money(r.income)}</td></tr>
            <tr><td>Operating expenses paid from trust</td><td className="n neg">−{money(r.opex)}</td></tr>
            <tr><td>Management fees</td><td className="n neg">−{money(r.fees)}</td></tr>
            <tr><td>Costs you pay directly (escrow, insurance, HOA…)</td><td className="n neg">−{money(r.ownerCosts)}</td></tr>
            <tr className="total"><td>Net operating income</td><td className="n">{signed(r.noi)}</td></tr>
            <tr><td>Mortgage payments (principal and interest)</td><td className="n neg">−{money(r.debtService)}</td></tr>
            {r.capex > 0 && <tr><td>Capital improvements</td><td className="n neg">−{money(r.capex)}</td></tr>}
            <tr className="total"><td>Cash flow</td><td className="n">{signed(r.cashFlow)}</td></tr>
          </tbody>
        </table>
      </details>
    </div>
  );
}

const SOURCES = ["zillow", "appraisal", "broker", "tax", "owner", "staff", "other"] as const;

function ValueCard({ property, values, staff, onChange }: { property: PropertyLite; values: ValueRow[]; staff?: boolean; onChange: () => void }) {
  const [adding, setAdding] = useState(false);
  const [v, setV] = useState({ value: "", as_of: todayISO(), source: "zillow", note: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = values[0];

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabase
      .from("property_values")
      .insert({ property_id: property.id, value: Number(v.value), as_of: v.as_of, source: v.source, note: v.note.trim() || null });
    setBusy(false);
    if (error) return setError(error.message);
    setAdding(false);
    setV({ value: "", as_of: todayISO(), source: "zillow", note: "" });
    onChange();
  }
  async function remove(id: string) {
    const { error } = await supabase.from("property_values").delete().eq("id", id);
    if (error) return setError(error.message);
    onChange();
  }

  return (
    <div className="card">
      <div className="card-head">
        <h2>Current value</h2>
        <a href={zillowUrl(property)} target="_blank" rel="noopener noreferrer" className="sm">
          Look it up on Zillow ↗
        </a>
      </div>
      {latest ? (
        <div className="value-now">
          <b>{money(latest.value)}</b>
          <span className="muted">
            {SOURCE_LABEL[latest.source] ?? latest.source} · as of {dayDate(latest.as_of)}
            {latest.note ? ` · ${latest.note}` : ""}
          </span>
        </div>
      ) : (
        <p className="muted">No value yet. Check the Zestimate on Zillow (or an appraisal) and add it here.</p>
      )}
      <p className="muted sm">
        Zillow doesn't let other sites pull the Zestimate automatically, so it's added by hand: open Zillow, then enter
        the number{staff ? "" : " here"}. Update it every few months.
      </p>
      {!adding ? (
        <button className="btn btn-primary btn-xs" onClick={() => setAdding(true)}>
          Update value
        </button>
      ) : (
        <form className="form value-form" onSubmit={(e) => void add(e)}>
          <div className="row">
            <label className="field"><span>Value</span><input type="number" min="1" step="1" required value={v.value} onChange={(e) => setV({ ...v, value: e.target.value })} autoFocus /></label>
            <label className="field"><span>As of</span><input type="date" required value={v.as_of} max={todayISO()} onChange={(e) => setV({ ...v, as_of: e.target.value })} /></label>
          </div>
          <div className="row">
            <label className="field">
              <span>Where it's from</span>
              <select value={v.source} onChange={(e) => setV({ ...v, source: e.target.value })}>
                {SOURCES.map((s) => (
                  <option key={s} value={s}>{s === "owner" ? (staff ? "Owner's estimate" : "My estimate") : SOURCE_LABEL[s]}</option>
                ))}
              </select>
            </label>
            <label className="field"><span>Note (optional)</span><input maxLength={300} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} /></label>
          </div>
          <FormMessage error={error} />
          <div className="btn-row">
            <button className="btn btn-primary btn-xs" disabled={busy || !v.value}>Save value</button>
            <button type="button" className="btn btn-ghost btn-xs" onClick={() => setAdding(false)}>Cancel</button>
          </div>
        </form>
      )}
      {values.length > 1 && (
        <details className="value-history">
          <summary>History ({values.length})</summary>
          <ul className="plain-list">
            {values.map((x) => (
              <li key={x.id}>
                {fullDate(x.as_of)} · <b>{money(x.value)}</b> · {SOURCE_LABEL[x.source] ?? x.source}
                {x.note ? ` · ${x.note}` : ""}{" "}
                <button className="link-btn danger sm" onClick={() => void remove(x.id)}>Remove</button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

type Form = Record<keyof Omit<Finances, "property_id" | "updated_at" | "mortgage_paid_by">, string> & { mortgage_paid_by: "owner" | "trust" };

const toForm = (f: Finances | null): Form => ({
  purchase_price: f?.purchase_price?.toString() ?? "",
  purchase_date: f?.purchase_date ?? "",
  closing_costs: f?.closing_costs?.toString() ?? "",
  improvements: f?.improvements?.toString() ?? "",
  original_loan: f?.original_loan?.toString() ?? "",
  lender: f?.lender ?? "",
  loan_balance: f?.loan_balance?.toString() ?? "",
  loan_balance_as_of: f?.loan_balance_as_of ?? "",
  interest_rate: f?.interest_rate?.toString() ?? "",
  monthly_payment: f?.monthly_payment?.toString() ?? "",
  monthly_escrow: f?.monthly_escrow?.toString() ?? "",
  mortgage_paid_by: f?.mortgage_paid_by ?? "owner",
  other_monthly_costs: f?.other_monthly_costs?.toString() ?? "",
  selling_cost_pct: (f?.selling_cost_pct ?? 6).toString(),
});

function NumbersCard({ property, f, staff, onChange }: { property: PropertyLite; f: Finances | null; staff?: boolean; onChange: () => void }) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Form>(() => toForm(f));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof Form, v: string) => setForm({ ...form, [k]: v });
  const num = (s: string) => (s.trim() === "" ? null : Number(s));
  const est = f ? estimateBalance(f) : null;
  const you = staff ? "the owner" : "you";

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const row = {
      property_id: property.id,
      purchase_price: num(form.purchase_price),
      purchase_date: form.purchase_date || null,
      closing_costs: num(form.closing_costs),
      improvements: num(form.improvements),
      original_loan: num(form.original_loan),
      lender: form.lender.trim() || null,
      loan_balance: num(form.loan_balance),
      loan_balance_as_of: form.loan_balance_as_of || (num(form.loan_balance) !== null ? todayISO() : null),
      interest_rate: num(form.interest_rate),
      monthly_payment: num(form.monthly_payment),
      monthly_escrow: num(form.monthly_escrow),
      mortgage_paid_by: form.mortgage_paid_by,
      other_monthly_costs: num(form.other_monthly_costs),
      selling_cost_pct: num(form.selling_cost_pct) ?? 6,
    };
    const { error } = await supabase.from("property_finances").upsert(row, { onConflict: "property_id" });
    setBusy(false);
    if (error) return setError(error.message);
    setEditing(false);
    onChange();
  }

  const fld = (k: keyof Form, label: string, opts: { type?: string; hint?: string; step?: string } = {}) => (
    <label className="field">
      <span>{label}</span>
      <input
        type={opts.type ?? "number"}
        min={opts.type ? undefined : 0}
        step={opts.step ?? (opts.type ? undefined : "0.01")}
        value={form[k]}
        onChange={(e) => set(k, e.target.value)}
      />
      {opts.hint && <small>{opts.hint}</small>}
    </label>
  );

  if (!editing) {
    return (
      <div className="card">
        <div className="card-head">
          <h2>Purchase and mortgage</h2>
          <button className="btn btn-primary btn-xs" onClick={() => { setForm(toForm(f)); setEditing(true); }}>
            {f ? "Edit" : "Add numbers"}
          </button>
        </div>
        {!f ? (
          <p className="muted">
            Add what {you} paid and the mortgage to see cash-on-cash, return on equity and IRR. Only {staff ? "the owner and DH" : "you and DH"} can see these.
          </p>
        ) : (
          <dl className="kv">
            <dt>Purchased</dt>
            <dd>{f.purchase_price !== null ? money(f.purchase_price) : "—"}{f.purchase_date ? ` on ${fullDate(f.purchase_date)}` : ""}</dd>
            <dt>Closing + improvements</dt>
            <dd>{money(Number(f.closing_costs ?? 0))} + {money(Number(f.improvements ?? 0))}</dd>
            <dt>Mortgage</dt>
            <dd>
              {f.original_loan ? (
                <>
                  {est?.balance !== null && est?.balance !== undefined ? money(est.balance) : "—"} left
                  {est?.estimated ? <span className="muted"> (estimated from {money(Number(f.loan_balance))} on {fullDate(f.loan_balance_as_of)})</span> : null}
                  {f.interest_rate !== null ? ` · ${Number(f.interest_rate)}%` : ""}
                  {f.lender ? ` · ${f.lender}` : ""}
                </>
              ) : (
                "None (bought with cash)"
              )}
            </dd>
            {f.original_loan ? (
              <>
                <dt>Monthly payment</dt>
                <dd>
                  {f.monthly_payment !== null ? money(f.monthly_payment) : "—"} principal and interest
                  {f.monthly_escrow ? ` + ${money(f.monthly_escrow)} escrow` : ""} · {f.mortgage_paid_by === "trust" ? "paid from the trust account" : `paid by ${you}`}
                </dd>
              </>
            ) : null}
            <dt>Other costs {you} pay</dt>
            <dd>{f.other_monthly_costs ? `${money(f.other_monthly_costs)} a month` : "None"}</dd>
          </dl>
        )}
      </div>
    );
  }

  return (
    <div className="card">
      <h2>Purchase and mortgage</h2>
      <form className="form numbers-form" onSubmit={(e) => void save(e)}>
        <h3>Purchase</h3>
        <div className="row">
          {fld("purchase_price", "Purchase price")}
          {fld("purchase_date", "Purchase date", { type: "date" })}
        </div>
        <div className="row">
          {fld("closing_costs", "Closing costs")}
          {fld("improvements", "Improvements since", { hint: "Big upgrades paid outside the trust account (roof, kitchen…)." })}
        </div>
        <h3>Mortgage</h3>
        <div className="row">
          {fld("original_loan", "Original loan amount", { hint: "0 or blank if bought with cash." })}
          <label className="field"><span>Lender (optional)</span><input maxLength={120} value={form.lender} onChange={(e) => set("lender", e.target.value)} /></label>
        </div>
        <div className="row">
          {fld("loan_balance", "Balance owed now", { hint: "From the latest mortgage statement." })}
          {fld("loan_balance_as_of", "Balance as of", { type: "date", hint: "We roll it forward each month from here." })}
        </div>
        <div className="row">
          {fld("interest_rate", "Interest rate (%)", { step: "0.001" })}
          {fld("monthly_payment", "Monthly principal + interest")}
        </div>
        <div className="row">
          {fld("monthly_escrow", "Monthly escrow (taxes + insurance)", { hint: "Leave blank if taxes and insurance aren't in the mortgage payment." })}
          <label className="field">
            <span>Who pays the mortgage?</span>
            <select value={form.mortgage_paid_by} onChange={(e) => set("mortgage_paid_by", e.target.value)}>
              <option value="owner">{staff ? "The owner, directly" : "I pay it myself"}</option>
              <option value="trust">DH pays it from the trust account</option>
            </select>
          </label>
        </div>
        <h3>Other costs and selling</h3>
        <div className="row">
          {fld("other_monthly_costs", "Other monthly costs paid directly", { hint: "Insurance, property tax or HOA not paid through DH or escrow." })}
          {fld("selling_cost_pct", "Selling costs if sold (%)", { step: "0.1", hint: "Agent commission and closing costs; 6% is typical." })}
        </div>
        <FormMessage error={error} />
        <div className="btn-row">
          <button className="btn btn-primary btn-sm" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>Cancel</button>
        </div>
      </form>
    </div>
  );
}
