// Trust books: the journal, each owner's ledger, and the month-end trial balance (REEB 18).
import { useSearchParams } from "react-router-dom";
import { Loading } from "../../../components/Status";
import ChangeLog from "./ChangeLog";
import { acct, fullDate, monthLabel, nextMonth } from "../../../lib/format";
import { supabase } from "../../../lib/supabase";
import { cents, loadBookTxns, signed, type BookTxn } from "../../../lib/trustBooks";
import { CATEGORY_LABEL } from "../../../lib/types";
import { useQuery } from "../../../lib/useQuery";

type Tab = "journal" | "ledgers" | "trial" | "log";
const TABS: { id: Tab; label: string }[] = [
  { id: "journal", label: "Journal" },
  { id: "ledgers", label: "Owner ledgers" },
  { id: "trial", label: "Trial balance" },
  { id: "log", label: "Change log" },
];

function lastMonth() {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function lastDay(month: string) {
  const d = new Date(`${nextMonth(month)}T12:00:00`);
  d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10);
}

const ownerName = (t: BookTxn) => t.properties?.owners?.name ?? "Unknown owner";
const ownerId = (t: BookTxn) => t.properties?.owner_id ?? "none";
const money0 = (n: number) => acct(cents(n));
const label = (c: string) => CATEGORY_LABEL[c] ?? c;

export default function StaffTrustBooks() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find((t) => t.id === params.get("tab"))?.id ?? "journal") as Tab;
  const month = params.get("month") ?? lastMonth();
  const owner = params.get("owner") ?? "";
  const from = `${month}-01`;
  const end = lastDay(month);
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  const txns = useQuery(() => loadBookTxns(end), [end]);
  const owners = useQuery<{ id: string; name: string }[]>(async () => supabase.from("owners").select("id, name").order("name"), []);

  const all = txns.data ?? [];
  const before = all.filter((t) => t.txn_date < from);
  const during = all.filter((t) => t.txn_date >= from);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Trust books</h1>
          <p className="sub">
            The rent trust account's journal, a ledger for each owner, and the month-end trial balance. Print each one
            for your monthly trust file.
          </p>
        </div>
        <div className="controls">
          <label className="field">
            <span>Month</span>
            <input type="month" value={month} onChange={(e) => e.target.value && set("month", e.target.value)} />
          </label>
          <button className="btn btn-ghost btn-sm" onClick={() => window.print()}>
            Print / PDF
          </button>
        </div>
      </div>

      <div className="tabs noprint" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? "on" : undefined} onClick={() => set("tab", t.id)}>
            {t.label}
          </button>
        ))}
      </div>

      <Loading error={txns.error ?? owners.error} loading={txns.loading && !txns.data} />
      {txns.data && tab === "journal" && <Journal before={before} during={during} month={month} />}
      {txns.data && tab === "ledgers" && (
        <OwnerLedgers before={before} during={during} month={month} owners={owners.data ?? []} owner={owner} setOwner={(v) => set("owner", v)} />
      )}
      {txns.data && tab === "trial" && <TrialBalance all={all} end={end} month={month} />}
      {tab === "log" && <ChangeLog month={month} />}
    </>
  );
}

// ---------------------------------------------------------------------------

function Journal({ before, during, month }: { before: BookTxn[]; during: BookTxn[]; month: string }) {
  const opening = before.reduce((s, t) => s + signed(t), 0);
  let running = opening;
  const inTotal = during.filter((t) => t.kind === "receipt").reduce((s, t) => s + Number(t.amount), 0);
  const outTotal = during.filter((t) => t.kind === "disbursement").reduce((s, t) => s + Number(t.amount), 0);
  return (
    <div className="card book">
      <h2>Journal · rent trust account · {monthLabel(month)}</h2>
      <p className="muted book-note">Every receipt and disbursement in date order, with the account's running balance.</p>
      <div className="tbl-wrap">
        <table className="tbl">
          <thead>
            <tr>
              <th>Date</th>
              <th>Owner · property</th>
              <th>Paid to / received from</th>
              <th>Category</th>
              <th>Ref</th>
              <th className="n">Receipts</th>
              <th className="n">Disbursements</th>
              <th className="n">Balance</th>
            </tr>
          </thead>
          <tbody>
            <tr className="group">
              <td colSpan={7}>Opening balance</td>
              <td className="n">{money0(opening)}</td>
            </tr>
            {during.map((t) => {
              running += signed(t);
              return (
                <tr key={t.id}>
                  <td>{fullDate(t.txn_date)}</td>
                  <td>
                    {ownerName(t)}
                    <div className="muted sm">{t.properties?.address}</div>
                  </td>
                  <td>
                    {t.payee_payer ?? ""}
                    {t.description && <div className="muted sm">{t.description}</div>}
                  </td>
                  <td>{label(t.category)}</td>
                  <td>{t.reference ?? ""}</td>
                  <td className="n">{t.kind === "receipt" ? money0(Number(t.amount)) : ""}</td>
                  <td className="n">{t.kind === "disbursement" ? money0(Number(t.amount)) : ""}</td>
                  <td className={running < 0 ? "n neg" : "n"}>{money0(running)}</td>
                </tr>
              );
            })}
            {during.length === 0 && (
              <tr>
                <td colSpan={8} className="muted">No entries this month.</td>
              </tr>
            )}
            <tr className="total">
              <td colSpan={5}>Closing balance · {during.length} entries</td>
              <td className="n">{money0(inTotal)}</td>
              <td className="n">{money0(outTotal)}</td>
              <td className="n">{money0(opening + inTotal - outTotal)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function OwnerLedgers({
  before,
  during,
  month,
  owners,
  owner,
  setOwner,
}: {
  before: BookTxn[];
  during: BookTxn[];
  month: string;
  owners: { id: string; name: string }[];
  owner: string;
  setOwner: (v: string) => void;
}) {
  const shown = owner ? owners.filter((o) => o.id === owner) : owners;
  return (
    <>
      <div className="card noprint">
        <label className="field" style={{ maxWidth: 360, margin: 0 }}>
          <span>Owner</span>
          <select value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">All owners (one ledger each)</option>
            {owners.map((o) => (
              <option key={o.id} value={o.id}>{o.name}</option>
            ))}
          </select>
        </label>
      </div>
      {shown.map((o) => (
        <OwnerLedger key={o.id} name={o.name} before={before.filter((t) => ownerId(t) === o.id)} during={during.filter((t) => ownerId(t) === o.id)} month={month} />
      ))}
    </>
  );
}

function OwnerLedger({ name, before, during, month }: { name: string; before: BookTxn[]; during: BookTxn[]; month: string }) {
  const opening = before.reduce((s, t) => s + signed(t), 0);
  let running = opening;
  const closing = opening + during.reduce((s, t) => s + signed(t), 0);
  // Closing balance by property.
  const byProp = new Map<string, number>();
  for (const t of [...before, ...during]) {
    const k = t.properties?.address ?? "—";
    byProp.set(k, (byProp.get(k) ?? 0) + signed(t));
  }
  return (
    <div className="card book">
      <h2>
        {name} <span className="muted" style={{ fontWeight: 400 }}>· owner ledger · {monthLabel(month)}</span>
      </h2>
      <div className="tbl-wrap">
        <table className="tbl">
          <thead>
            <tr>
              <th>Date</th>
              <th>Property</th>
              <th>Paid to / received from</th>
              <th>Category</th>
              <th>Ref</th>
              <th className="n">In</th>
              <th className="n">Out</th>
              <th className="n">Balance</th>
            </tr>
          </thead>
          <tbody>
            <tr className="group">
              <td colSpan={7}>Opening balance</td>
              <td className="n">{money0(opening)}</td>
            </tr>
            {during.map((t) => {
              running += signed(t);
              return (
                <tr key={t.id}>
                  <td>{fullDate(t.txn_date)}</td>
                  <td>{t.properties?.address}</td>
                  <td>
                    {t.payee_payer ?? ""}
                    {t.description && <div className="muted sm">{t.description}</div>}
                  </td>
                  <td>{label(t.category)}</td>
                  <td>{t.reference ?? ""}</td>
                  <td className="n">{t.kind === "receipt" ? money0(Number(t.amount)) : ""}</td>
                  <td className="n">{t.kind === "disbursement" ? money0(Number(t.amount)) : ""}</td>
                  <td className={running < 0 ? "n neg" : "n"}>{money0(running)}</td>
                </tr>
              );
            })}
            {during.length === 0 && (
              <tr>
                <td colSpan={8} className="muted">No entries this month.</td>
              </tr>
            )}
            <tr className="total">
              <td colSpan={7}>Closing balance</td>
              <td className={closing < 0 ? "n neg" : "n"}>{money0(closing)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {byProp.size > 1 && (
        <p className="muted book-note">
          By property at month end: {[...byProp.entries()].map(([k, v]) => `${k} ${money0(v)}`).join(" · ")}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

interface Recon {
  account: string;
  bank_balance: number;
  adjustments: number;
  book_balance: number;
  difference: number;
}

function TrialBalance({ all, end, month }: { all: BookTxn[]; end: string; month: string }) {
  const recon = useQuery<Recon[]>(
    async () => supabase.from("trust_reconciliations").select("account, bank_balance, adjustments, book_balance, difference").eq("period_end", end),
    [end],
  );
  // Owner -> property -> balance.
  const owners = new Map<string, { name: string; props: Map<string, number> }>();
  for (const t of all) {
    const o = owners.get(ownerId(t)) ?? { name: ownerName(t), props: new Map<string, number>() };
    const k = t.properties?.address ?? "—";
    o.props.set(k, (o.props.get(k) ?? 0) + signed(t));
    owners.set(ownerId(t), o);
  }
  const rows = [...owners.values()].sort((a, b) => a.name.localeCompare(b.name));
  const ownerTotal = rows.reduce((s, o) => s + [...o.props.values()].reduce((a, b) => a + b, 0), 0);
  const book = all.reduce((s, t) => s + signed(t), 0);
  const rent = recon.data?.find((r) => r.account === "rent");
  const bankAdj = rent ? Number(rent.bank_balance) + Number(rent.adjustments) : null;
  const ok = (a: number, b: number) => cents(a) === cents(b);

  return (
    <div className="card book">
      <h2>Trial balance · rent trust account · as of {fullDate(end)}</h2>
      <p className="muted book-note">
        Each owner's ledger balance, by property. Their total must equal the journal balance and the reconciled bank
        balance for {monthLabel(month)}.
      </p>
      <div className="tbl-wrap">
        <table className="tbl">
          <thead>
            <tr>
              <th>Owner</th>
              <th>Property</th>
              <th className="n">Balance</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((o) => {
              const total = [...o.props.values()].reduce((a, b) => a + b, 0);
              return [
                ...[...o.props.entries()].map(([addr, bal], i) => (
                  <tr key={o.name + addr}>
                    <td>{i === 0 ? o.name : ""}</td>
                    <td>{addr}</td>
                    <td className={bal < 0 ? "n neg" : "n"}>{money0(bal)}</td>
                  </tr>
                )),
                <tr key={o.name + "-total"} className="group">
                  <td colSpan={2}>{o.name} total</td>
                  <td className={total < 0 ? "n neg" : "n"}>{money0(total)}</td>
                </tr>,
              ];
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={3} className="muted">No ledger entries yet.</td>
              </tr>
            )}
            <tr className="total">
              <td colSpan={2}>Total of owner ledgers</td>
              <td className="n">{money0(ownerTotal)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <dl className="kv" style={{ marginTop: 16 }}>
        <dt>Total of owner ledgers</dt>
        <dd>{money0(ownerTotal)}</dd>
        <dt>Journal (book) balance</dt>
        <dd>
          {money0(book)} {ok(book, ownerTotal) ? <span className="tag ok">Agrees</span> : <span className="tag flag">Off by {money0(book - ownerTotal)}</span>}
        </dd>
        <dt>Reconciled bank balance</dt>
        <dd>
          {bankAdj === null ? (
            <span className="muted">Not reconciled yet: enter it on the Trust page</span>
          ) : (
            <>
              {money0(bankAdj)}{" "}
              {ok(bankAdj, book) ? <span className="tag ok">Agrees</span> : <span className="tag flag">Off by {money0(bankAdj - book)}</span>}
            </>
          )}
        </dd>
      </dl>
      {rows.some((o) => [...o.props.values()].reduce((a, b) => a + b, 0) < -0.004) && (
        <p className="form-msg err" role="alert" style={{ marginTop: 12 }}>
          An owner is below zero: another owner's money is covering them. Collect a contribution.
        </p>
      )}
    </div>
  );
}
