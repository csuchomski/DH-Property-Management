// Data for the trust books (journal, owner ledgers, trial balance) and reconciliation parties.
import { supabase } from "./supabase";

export interface BookTxn {
  id: string;
  txn_date: string;
  created_at: string;
  kind: "receipt" | "disbursement";
  category: string;
  amount: number;
  payee_payer: string | null;
  description: string | null;
  reference: string | null;
  property_id: string;
  properties: { address: string; city: string; owner_id: string; owners: { name: string } | null } | null;
}

export const signed = (t: Pick<BookTxn, "kind" | "amount">) => (t.kind === "receipt" ? Number(t.amount) : -Number(t.amount));
export const cents = (n: number) => Math.round(n * 100) / 100;

// Every ledger entry dated on or before `to`, oldest first, fetched in pages.
export async function loadBookTxns(to: string) {
  const out: BookTxn[] = [];
  for (let from = 0; ; from += 1000) {
    const res = await supabase
      .from("transactions")
      .select("id, txn_date, created_at, kind, category, amount, payee_payer, description, reference, property_id, properties(address, city, owner_id, owners(name))")
      .lte("txn_date", to)
      .order("txn_date")
      .order("created_at")
      .order("id")
      .range(from, from + 999);
    if (res.error) return { data: null, error: res.error };
    out.push(...((res.data ?? []) as unknown as BookTxn[]));
    if ((res.data ?? []).length < 1000) break;
  }
  return { data: out, error: null };
}

export interface Party {
  name: string;
  detail?: string;
  amount: number;
}

// Amount held for each owner in the rent trust account at a date.
export async function loadOwnerParties(asOf: string) {
  const res = await supabase.rpc("trust_owner_balances", { p_as_of: asOf });
  if (res.error) return { data: null, error: res.error };
  const rows = (res.data ?? []) as { owner_name: string; balance: number }[];
  return { data: rows.map((r) => ({ name: r.owner_name, amount: cents(Number(r.balance)) })) as Party[], error: null };
}

interface LeaseRow {
  id: string;
  deposit: number;
  status: string;
  units: { label: string; properties: { address: string; owners: { name: string } | null } | null } | null;
  lease_tenants: { tenants: { full_name: string } | null }[];
  move_outs: { deposit_statement_sent_on: string | null } | { deposit_statement_sent_on: string | null }[] | null;
}

// Security deposits currently held: leases not ended, plus ended leases whose deposit statement hasn't gone out.
export async function loadDepositParties() {
  const res = await supabase
    .from("leases")
    .select("id, deposit, status, units(label, properties(address, owners(name))), lease_tenants(tenants(full_name)), move_outs(deposit_statement_sent_on)");
  if (res.error) return { data: null, error: res.error };
  const parties: Party[] = [];
  for (const l of (res.data ?? []) as unknown as LeaseRow[]) {
    const mo = Array.isArray(l.move_outs) ? l.move_outs[0] : l.move_outs;
    const held = l.status !== "ended" || (mo && !mo.deposit_statement_sent_on);
    if (!held || !Number(l.deposit)) continue;
    const tenants = l.lease_tenants.map((x) => x.tenants?.full_name).filter(Boolean).join(", ") || "Tenant";
    const unit = l.units ? `${l.units.properties?.address ?? ""}${l.units.label ? ` — ${l.units.label}` : ""}` : "";
    parties.push({ name: tenants, detail: [unit, l.units?.properties?.owners?.name].filter(Boolean).join(" · "), amount: cents(Number(l.deposit)) });
  }
  parties.sort((a, b) => (a.detail ?? "").localeCompare(b.detail ?? "", undefined, { numeric: true }));
  return { data: parties, error: null };
}
