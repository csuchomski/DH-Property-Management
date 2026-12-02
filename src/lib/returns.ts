// Investment returns for one property, from the owner's figures (purchase, mortgage, costs paid
// outside the trust account, current value) and the trust ledger.
//
// Definitions (the owner page explains each one in plain words):
//   NOI             rent and other income − operating expenses − management fees − costs the owner pays
//                   directly (escrowed taxes/insurance, HOA…), last 12 months. Mortgage excluded.
//   Cap rate        NOI ÷ current value.
//   Debt service    mortgage principal and interest, last 12 months.
//   Cash flow       NOI − debt service.
//   Cash invested   down payment (price − original loan) + closing costs + improvements.
//   Cash-on-cash    cash flow ÷ cash invested ("ROI").
//   Equity          current value − mortgage balance (estimated forward from the last balance entered).
//   Return on equity  cash flow ÷ equity. Total ROE adds a year of principal paid down.
//   Appreciation    current value − purchase price; yearly rate compounded since purchase.
//   IRR             yearly rate that makes these cash flows net to zero: −cash invested at purchase,
//                   each month's cash flow since then, and today's equity after selling costs as if sold.
//                   Months before the ledger begins use the average of the months on record.
import { INCOME_CATEGORIES, EXPENSE_CATEGORIES, CAPITAL_CATEGORIES } from "./types";
import { parseDate, todayISO } from "./format";

export interface Finances {
  property_id: string;
  purchase_price: number | null;
  purchase_date: string | null;
  closing_costs: number | null;
  improvements: number | null;
  original_loan: number | null;
  lender: string | null;
  loan_balance: number | null;
  loan_balance_as_of: string | null;
  interest_rate: number | null;
  monthly_payment: number | null;
  monthly_escrow: number | null;
  mortgage_paid_by: "owner" | "trust";
  other_monthly_costs: number | null;
  selling_cost_pct: number;
  updated_at?: string;
}

export interface ValueRow {
  id: string;
  property_id: string;
  value: number;
  as_of: string;
  source: string;
  note: string | null;
  created_at: string;
}

export interface Txn {
  txn_date: string;
  kind: "receipt" | "disbursement";
  category: string;
  amount: number;
}

export const SOURCE_LABEL: Record<string, string> = {
  owner: "Your estimate",
  staff: "DH estimate",
  zillow: "Zillow Zestimate",
  appraisal: "Appraisal",
  broker: "Broker opinion",
  tax: "Tax assessment",
  other: "Other",
};

const n = (x: number | string | null | undefined) => (x === null || x === undefined || x === "" ? null : Number(x));
const ym = (iso: string) => iso.slice(0, 7);
const monthsBetween = (a: string, b: string) => {
  const x = parseDate(a);
  const y = parseDate(b);
  return (y.getFullYear() - x.getFullYear()) * 12 + (y.getMonth() - x.getMonth());
};
const addMonths = (iso: string, k: number) => {
  const d = parseDate(`${iso.slice(0, 7)}-01`);
  d.setMonth(d.getMonth() + k);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

// Mortgage balance today, rolled forward from the last balance entered using the rate and payment.
export function estimateBalance(f: Finances, today = todayISO()) {
  const bal = n(f.loan_balance);
  if (bal === null) return { balance: null as number | null, estimated: false, principalYear: null as number | null };
  const rate = (n(f.interest_rate) ?? 0) / 100 / 12;
  const pay = n(f.monthly_payment) ?? 0;
  const months = f.loan_balance_as_of ? Math.max(0, monthsBetween(f.loan_balance_as_of, today)) : 0;
  let b = bal;
  for (let i = 0; i < months && b > 0; i++) b = Math.max(0, b - (pay - b * rate));
  // Principal paid over the next 12 months, for total return on equity.
  let c = b;
  let principal = 0;
  for (let i = 0; i < 12 && c > 0; i++) {
    const p = Math.min(c, pay - c * rate);
    if (p <= 0) break;
    principal += p;
    c -= p;
  }
  return { balance: b, estimated: months > 0 && pay > 0, principalYear: pay > 0 ? principal : null };
}

// Monthly net figures from the trust ledger for one property.
export function monthly(txns: Txn[]) {
  const m = new Map<string, { income: number; opex: number; fees: number; mortgage: number; capex: number }>();
  for (const t of txns) {
    const k = ym(t.txn_date);
    const row = m.get(k) ?? { income: 0, opex: 0, fees: 0, mortgage: 0, capex: 0 };
    const amt = Number(t.amount);
    const sign = t.kind === "receipt" ? 1 : -1;
    if ((INCOME_CATEGORIES as readonly string[]).includes(t.category)) row.income += sign * amt;
    else if ((EXPENSE_CATEGORIES as readonly string[]).includes(t.category)) row.opex -= sign * amt; // refunds reduce expenses
    else if ((CAPITAL_CATEGORIES as readonly string[]).includes(t.category)) row.capex -= sign * amt;
    else if (t.category === "management_fee") row.fees -= sign * amt;
    else if (t.category === "mortgage_payment") row.mortgage -= sign * amt;
    else continue; // owner contributions and payouts are the owner's own money moving
    m.set(k, row);
  }
  return m;
}

// Annual rate r such that the monthly cash flows (first at t=0) have zero net present value.
export function irr(flows: number[]): number | null {
  if (flows.length < 2 || !flows.some((x) => x > 0) || !flows.some((x) => x < 0)) return null;
  const npv = (r: number) => flows.reduce((s, c, i) => s + c / Math.pow(1 + r, i), 0);
  let lo = -0.99;
  let hi = 1;
  let flo = npv(lo);
  let fhi = npv(hi);
  if (flo * fhi > 0) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const fm = npv(mid);
    if (Math.abs(fm) < 1e-7) {
      lo = hi = mid;
      break;
    }
    if (flo * fm < 0) {
      hi = mid;
      fhi = fm;
    } else {
      lo = mid;
      flo = fm;
    }
  }
  const monthlyRate = (lo + hi) / 2;
  return Math.pow(1 + monthlyRate, 12) - 1;
}

export interface Returns {
  value: number | null;
  valueAsOf: string | null;
  income: number;
  opex: number;
  fees: number;
  ownerCosts: number;
  noi: number;
  debtService: number;
  capex: number;
  cashFlow: number;
  capRate: number | null;
  cashInvested: number | null;
  cashOnCash: number | null;
  balance: number | null;
  balanceEstimated: boolean;
  equity: number | null;
  roe: number | null;
  totalRoe: number | null;
  principalYear: number | null;
  ltv: number | null;
  appreciation: number | null;
  appreciationRate: number | null;
  irr: number | null;
  irrAssumedMonths: number;
  monthsOnRecord: number;
  missing: string[];
}

export function computeReturns(f: Finances | null, values: ValueRow[], txns: Txn[], today = todayISO()): Returns {
  const latest = [...values].sort((a, b) => b.as_of.localeCompare(a.as_of) || b.created_at.localeCompare(a.created_at))[0] ?? null;
  const value = latest ? Number(latest.value) : null;
  const months = monthly(txns);
  const thisMonth = ym(today);
  // Last 12 full months plus this month so far would double count; use the 12 months ending last month,
  // or this month too when the ledger is younger than a year.
  const windowStart = addMonths(thisMonth, -12);
  let income = 0, opex = 0, fees = 0, trustMortgage = 0, capex = 0;
  for (const [k, r] of months) {
    if (k >= windowStart && k < thisMonth) {
      income += r.income;
      opex += r.opex;
      fees += r.fees;
      trustMortgage += r.mortgage;
      capex += r.capex;
    }
  }
  const recordMonths = [...months.keys()].filter((k) => k < thisMonth).sort();
  const monthsOnRecord = recordMonths.length ? Math.min(12, monthsBetween(`${recordMonths[0]}-01`, `${thisMonth}-01`)) : 0;
  // Annualize when the ledger has less than a year.
  const scale = monthsOnRecord > 0 && monthsOnRecord < 12 ? 12 / monthsOnRecord : 1;
  income *= scale;
  opex *= scale;
  fees *= scale;
  trustMortgage *= scale;
  capex *= scale;

  const ownerPaysMortgage = f?.mortgage_paid_by !== "trust";
  const ownerCosts = ((n(f?.other_monthly_costs) ?? 0) + (ownerPaysMortgage ? n(f?.monthly_escrow) ?? 0 : 0)) * 12;
  const noi = income - opex - fees - ownerCosts;
  const debtService = ownerPaysMortgage ? (n(f?.monthly_payment) ?? 0) * 12 : trustMortgage;
  const cashFlow = noi - debtService - capex;

  const price = n(f?.purchase_price);
  const loan = n(f?.original_loan) ?? 0;
  const cashInvested = price !== null ? Math.max(0, price - loan) + (n(f?.closing_costs) ?? 0) + (n(f?.improvements) ?? 0) : null;

  const bal = f ? estimateBalance(f, today) : { balance: null, estimated: false, principalYear: null };
  const balance = bal.balance ?? (loan === 0 && price !== null ? 0 : null);
  const equity = value !== null ? value - (balance ?? 0) : null;
  const years = f?.purchase_date ? Math.max(0, (parseDate(today).getTime() - parseDate(f.purchase_date).getTime()) / (365.25 * 86_400_000)) : null;
  const appreciation = value !== null && price ? value - price : null;
  const appreciationRate = value !== null && price && years && years >= 0.5 ? Math.pow(value / price, 1 / years) - 1 : null;

  // IRR: monthly flows from purchase to today.
  let irrValue: number | null = null;
  let assumed = 0;
  if (cashInvested !== null && f?.purchase_date && equity !== null && years !== null && years >= 0.25) {
    const start = ym(f.purchase_date);
    const span = monthsBetween(`${start}-01`, `${thisMonth}-01`);
    const avg = monthsOnRecord ? cashFlow / 12 : 0;
    const ownerMonthly = (ownerPaysMortgage ? (n(f.monthly_payment) ?? 0) + (n(f.monthly_escrow) ?? 0) : 0) + (n(f.other_monthly_costs) ?? 0);
    const flows = [-cashInvested];
    for (let i = 1; i <= span; i++) {
      const k = addMonths(start, i);
      const r = months.get(k);
      if (k >= thisMonth) break;
      if (!r && (!recordMonths.length || k < recordMonths[0])) {
        flows.push(avg);
        assumed++;
      } else {
        const x = r ?? { income: 0, opex: 0, fees: 0, mortgage: 0, capex: 0 };
        flows.push(x.income - x.opex - x.fees - x.mortgage - x.capex - ownerMonthly);
      }
    }
    const sale = equity - (value ?? 0) * (Number(f.selling_cost_pct ?? 6) / 100);
    flows.push(sale);
    irrValue = irr(flows);
  }

  const missing: string[] = [];
  if (value === null) missing.push("current value");
  if (price === null) missing.push("purchase price");
  if (!f?.purchase_date) missing.push("purchase date");
  if (loan > 0 && n(f?.loan_balance) === null) missing.push("mortgage balance");
  if (loan > 0 && ownerPaysMortgage && n(f?.monthly_payment) === null) missing.push("monthly mortgage payment");

  return {
    value,
    valueAsOf: latest?.as_of ?? null,
    income,
    opex,
    fees,
    ownerCosts,
    noi,
    debtService,
    capex,
    cashFlow,
    capRate: value ? noi / value : null,
    cashInvested,
    cashOnCash: cashInvested ? cashFlow / cashInvested : null,
    balance,
    balanceEstimated: bal.estimated,
    equity,
    roe: equity && equity > 0 ? cashFlow / equity : null,
    totalRoe: equity && equity > 0 ? (cashFlow + (bal.principalYear ?? 0)) / equity : null,
    principalYear: bal.principalYear,
    ltv: value && balance !== null ? balance / value : null,
    appreciation,
    appreciationRate,
    irr: irrValue,
    irrAssumedMonths: assumed,
    monthsOnRecord,
    missing,
  };
}

// A Zillow search for the address, to look up the Zestimate by hand.
export const zillowUrl = (p: { address: string; city: string; state?: string | null; zip?: string | null }) =>
  `https://www.zillow.com/homes/${encodeURIComponent(`${p.address}, ${p.city}, ${p.state ?? "WI"} ${p.zip ?? ""}`.trim()).replace(/%20/g, "-")}_rb/`;
