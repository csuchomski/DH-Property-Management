// Month-by-month performance for a property or a whole portfolio: rent due vs collected, costs by
// bucket, cash flow, rolling returns, equity and occupancy. Pure functions over the ledger, leases and
// the owner's numbers (purchase, mortgage, values).
import { managementFee } from "./portfolio";
import { parseDate, todayISO } from "./format";
import type { Finances, ValueRow } from "./returns";
import type { Transaction } from "./types";

export interface PerfLease {
  start_date: string;
  end_date: string | null;
  rent: number;
}
export interface PerfUnit {
  id: string;
  market_rent: number | null;
  leases: PerfLease[];
}
export interface PerfProperty {
  id: string;
  units: PerfUnit[];
}
export type PerfTxn = Pick<Transaction, "property_id" | "txn_date" | "kind" | "category" | "amount">;

export type Bucket = "maintenance" | "capex" | "turnover" | "management" | "taxes" | "utilities" | "other" | "vacancy";

export const BUCKETS: { key: Bucket; label: string; categories: string[]; typical: [number, number] | null; note: string }[] = [
  { key: "maintenance", label: "Repairs and maintenance", categories: ["repairs", "cleaning_maintenance", "supplies"], typical: [0.05, 0.1], note: "Day-to-day repairs and upkeep." },
  { key: "capex", label: "Capital improvements", categories: ["capital_improvement"], typical: [0.05, 0.1], note: "Roofs, furnaces, appliances. Lumpy: judge it over a few years." },
  { key: "turnover", label: "Turnover and leasing", categories: ["turnover", "advertising", "leasing_fee"], typical: [0.02, 0.05], note: "Make-ready between tenants, advertising and leasing fees." },
  { key: "management", label: "Management fees", categories: [], typical: [0.08, 0.1], note: "Our percentage of rent collected." },
  { key: "taxes", label: "Taxes and insurance", categories: ["taxes", "insurance"], typical: null, note: "Paid through us, plus escrow and costs you entered that you pay yourself." },
  { key: "utilities", label: "Utilities and grounds", categories: ["utilities", "grounds"], typical: null, note: "Depends on what tenants pay." },
  { key: "other", label: "Other", categories: ["legal_professional", "other"], typical: null, note: "Legal, licenses, inspections and the rest." },
  { key: "vacancy", label: "Vacancy and unpaid rent", categories: [], typical: [0.05, 0.08], note: "Rent lost to empty months (at market rent) and rent due but not collected." },
];

export interface Month {
  ym: string;
  income: number;
  rentCollected: number;
  rentDue: number;
  costs: Record<Bucket, number>;
  operating: number; // costs that count for NOI (everything but capex and vacancy)
  mortgage: number;
  cashFlow: number;
  payouts: number;
  physicalOcc: number | null;
  economicOcc: number | null;
  collection: number | null;
  value: number | null;
  balance: number | null;
  equity: { downPayment: number; principal: number; appreciation: number } | null;
  // Rolling 12 months ending this month
  coc: number | null;
  capRate: number | null;
  windowMonths: number;
}

const ym = (iso: string) => iso.slice(0, 7);
const daysIn = (y: number, m0: number) => new Date(y, m0 + 1, 0).getDate();
export function addMonths(m: string, k: number) {
  const d = parseDate(`${m}-01`);
  d.setMonth(d.getMonth() + k);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
const monthsBetween = (a: string, b: string) => {
  const x = parseDate(`${a}-01`), y = parseDate(`${b}-01`);
  return (y.getFullYear() - x.getFullYear()) * 12 + (y.getMonth() - x.getMonth());
};

// Days of month m covered by [start, end] (end inclusive, null = open).
function covered(m: string, start: string, end: string | null) {
  const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7)) - 1;
  const first = new Date(y, mo, 1).getTime(), last = new Date(y, mo, daysIn(y, mo)).getTime();
  const s = Math.max(first, parseDate(start).getTime());
  const e = Math.min(last, end ? parseDate(end).getTime() : last);
  return e < s ? 0 : Math.round((e - s) / 86_400_000) + 1;
}

// Mortgage balance at the end of month m, rolled forward or back from the last balance entered.
function balanceAt(f: Finances, m: string): number | null {
  if (f.loan_balance === null || f.loan_balance === undefined) return f.original_loan ? null : 0;
  const r = Number(f.interest_rate ?? 0) / 100 / 12;
  const pay = Number(f.monthly_payment ?? 0);
  let b = Number(f.loan_balance);
  const base = f.loan_balance_as_of ? ym(f.loan_balance_as_of) : ym(todayISO());
  let k = monthsBetween(base, m);
  if (!pay) return b;
  while (k > 0 && b > 0) {
    b = Math.max(0, b - (pay - b * r));
    k--;
  }
  while (k < 0) {
    b = (b + pay) / (1 + r);
    if (f.original_loan && b > Number(f.original_loan)) return Number(f.original_loan);
    k++;
  }
  return b;
}

function valueAt(values: ValueRow[], m: string): number | null {
  if (!values.length) return null;
  const end = `${m}-31`;
  const sorted = [...values].sort((a, b) => a.as_of.localeCompare(b.as_of));
  const before = sorted.filter((v) => v.as_of <= end);
  return Number((before[before.length - 1] ?? sorted[0]).value);
}

export function performance(input: {
  properties: PerfProperty[];
  txns: PerfTxn[];
  finances: Finances[];
  values: ValueRow[];
  rate: number;
  from?: string; // YYYY-MM
}) {
  const { properties, txns, finances, values, rate } = input;
  const thisMonth = ym(todayISO());
  const last = addMonths(thisMonth, -1);
  const firstTxn = txns.map((t) => ym(t.txn_date)).sort()[0];
  const firstLease = properties.flatMap((p) => p.units.flatMap((u) => u.leases.map((l) => ym(l.start_date)))).sort()[0];
  // Months start when the ledger does; leases alone (before any records) would show empty months.
  const start = input.from ?? firstTxn ?? firstLease ?? last;
  const months: string[] = [];
  for (let m = start > last ? last : start; m <= last; m = addMonths(m, 1)) months.push(m);

  const finBy = new Map(finances.map((f) => [f.property_id, f]));
  const valuesBy = new Map<string, ValueRow[]>();
  for (const v of values) valuesBy.set(v.property_id, [...(valuesBy.get(v.property_id) ?? []), v]);
  // Each unit counts from when its records start: its first lease, the purchase, or the property's
  // first ledger entry, whichever is earliest. Before that it's neither vacant nor occupied.
  const firstTxnBy = new Map<string, string>();
  for (const t of txns) {
    const k = ym(t.txn_date);
    if (!firstTxnBy.has(t.property_id) || k < firstTxnBy.get(t.property_id)!) firstTxnBy.set(t.property_id, k);
  }
  const units = properties.flatMap((p) =>
    p.units.map((u) => {
      const f = finBy.get(p.id);
      const starts = [...u.leases.map((l) => ym(l.start_date)), f?.purchase_date ? ym(f.purchase_date) : null, firstTxnBy.get(p.id) ?? null].filter((x): x is string => !!x).sort();
      return { ...u, since: starts[0] ?? null };
    }),
  );

  const cashInvested = properties.reduce((s, p) => {
    const f = finBy.get(p.id);
    if (!f || f.purchase_price === null) return s;
    return s + Math.max(0, Number(f.purchase_price) - Number(f.original_loan ?? 0)) + Number(f.closing_costs ?? 0) + Number(f.improvements ?? 0);
  }, 0);
  const allHavePurchase = properties.length > 0 && properties.every((p) => finBy.get(p.id)?.purchase_price != null);

  const out: Month[] = months.map((m) => {
    const mt = txns.filter((t) => ym(t.txn_date) === m);
    const signed = (cats: string[]) =>
      mt.filter((t) => cats.includes(t.category)).reduce((s, t) => s + (t.kind === "disbursement" ? 1 : -1) * Number(t.amount), 0);
    const income = mt.filter((t) => ["rent", "late_fee", "other_income"].includes(t.category)).reduce((s, t) => s + (t.kind === "receipt" ? 1 : -1) * Number(t.amount), 0);
    const rentCollected = mt.filter((t) => t.category === "rent").reduce((s, t) => s + (t.kind === "receipt" ? 1 : -1) * Number(t.amount), 0);
    const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7)) - 1, dim = daysIn(y, mo);

    let rentDue = 0, vacancy = 0, occupied = 0, active = 0, marketTotal = 0;
    for (const u of units) {
      if (!u.since || u.since > m) continue;
      active++;
      marketTotal += Number(u.market_rent ?? 0);
      let days = 0;
      for (const l of u.leases) {
        const c = covered(m, l.start_date, l.end_date);
        days += c;
        rentDue += (Number(l.rent) * c) / dim;
      }
      days = Math.min(dim, days);
      if (days >= dim / 2) occupied++;
      if (u.market_rent) vacancy += (Number(u.market_rent) * (dim - days)) / dim;
    }
    const unpaid = Math.max(0, rentDue - rentCollected);

    // Costs the owner pays outside the trust account, from their numbers.
    let ownerTaxes = 0, ownerOther = 0, ownerMortgage = 0;
    for (const p of properties) {
      const f = finBy.get(p.id);
      if (!f) continue;
      const fromPurchase = !f.purchase_date || ym(f.purchase_date) <= m;
      if (!fromPurchase) continue;
      ownerOther += Number(f.other_monthly_costs ?? 0);
      if (f.mortgage_paid_by !== "trust") {
        ownerTaxes += Number(f.monthly_escrow ?? 0);
        if ((balanceAt(f, addMonths(m, -1)) ?? 0) > 0) ownerMortgage += Number(f.monthly_payment ?? 0);
      }
    }

    const costs = {} as Record<Bucket, number>;
    for (const b of BUCKETS) costs[b.key] = signed(b.categories);
    costs.management = managementFee(mt as Transaction[], rate);
    costs.taxes += ownerTaxes;
    costs.other += ownerOther;
    costs.vacancy = vacancy + unpaid;
    const operating = costs.maintenance + costs.turnover + costs.management + costs.taxes + costs.utilities + costs.other;
    const mortgage = ownerMortgage + signed(["mortgage_payment"]);
    const cashFlow = income - operating - costs.capex - mortgage;

    // Value, mortgage and equity at month end.
    let value: number | null = 0, balance: number | null = 0, down = 0, principal = 0, appreciation = 0, equityKnown = true;
    for (const p of properties) {
      const v = valueAt(valuesBy.get(p.id) ?? [], m);
      const f = finBy.get(p.id);
      if (v === null) value = null;
      else if (value !== null) value += v;
      const b = f ? balanceAt(f, m) : null;
      if (b === null) balance = null;
      else if (balance !== null) balance += b;
      if (!f || f.purchase_price === null || v === null || b === null || (f.purchase_date && ym(f.purchase_date) > m)) {
        equityKnown = false;
        continue;
      }
      down += Math.max(0, Number(f.purchase_price) - Number(f.original_loan ?? 0));
      principal += Math.max(0, Number(f.original_loan ?? 0) - b);
      appreciation += v - Number(f.purchase_price);
    }

    return {
      ym: m,
      income,
      rentCollected,
      rentDue,
      costs,
      operating,
      mortgage,
      cashFlow,
      payouts: signed(["owner_distribution"]),
      physicalOcc: active ? occupied / active : null,
      economicOcc: marketTotal ? Math.min(1.5, rentDue / marketTotal) : null,
      collection: rentDue > 0 ? rentCollected / rentDue : null,
      value,
      balance,
      equity: equityKnown && properties.length ? { downPayment: down, principal, appreciation } : null,
      coc: null,
      capRate: null,
      windowMonths: 0,
    };
  });

  // Rolling 12-month returns.
  out.forEach((mo, i) => {
    const win = out.slice(Math.max(0, i - 11), i + 1);
    const n = win.length;
    mo.windowMonths = n;
    if (n < 3) return;
    const scale = 12 / n;
    const cf = win.reduce((s, x) => s + x.cashFlow, 0) * scale;
    const noi = win.reduce((s, x) => s + x.income - x.operating, 0) * scale;
    mo.coc = allHavePurchase && cashInvested > 0 ? cf / cashInvested : null;
    mo.capRate = mo.value ? noi / mo.value : null;
  });

  return { months: out, cashInvested: allHavePurchase ? cashInvested : null };
}

// Totals and shares of rent for a run of months.
export function summarize(months: Month[]) {
  const income = months.reduce((s, m) => s + m.income, 0);
  const due = months.reduce((s, m) => s + m.rentDue, 0);
  const collected = months.reduce((s, m) => s + m.rentCollected, 0);
  const costs = {} as Record<Bucket, number>;
  for (const b of BUCKETS) costs[b.key] = months.reduce((s, m) => s + m.costs[b.key], 0);
  const operating = months.reduce((s, m) => s + m.operating, 0);
  return {
    income,
    costs,
    share: Object.fromEntries(BUCKETS.map((b) => [b.key, income > 0 ? costs[b.key] / income : null])) as Record<Bucket, number | null>,
    operating,
    opexRatio: income > 0 ? operating / income : null,
    cashFlow: months.reduce((s, m) => s + m.cashFlow, 0),
    payouts: months.reduce((s, m) => s + m.payouts, 0),
    collection: due > 0 ? collected / due : null,
  };
}
