import { useSearchParams } from "react-router-dom";
import { useOwnerSelection } from "../../../components/OwnerPicker";
import { Loading } from "../../../components/Status";
import { acct, money } from "../../../lib/format";
import { loadPortfolio, loadTransactions, managementFee, sum, type TxnWithProperty } from "../../../lib/portfolio";
import { CATEGORY_LABEL, SCHEDULE_E, isIncome } from "../../../lib/types";
import { useQuery } from "../../../lib/useQuery";
import { useState } from "react";
import { useInvoices } from "../../../components/Invoices";
import { withBase } from "../../../lib/base";

const lineFor = (category: string): number | string => {
  if (["owner_contribution", "management_fee", "owner_distribution", "mortgage_payment"].includes(category)) return "transfer";
  if (["rent", "late_fee", "other_income"].includes(category)) return 3;
  return SCHEDULE_E.find((l) => l.categories.includes(category))?.line ?? 19;
};

function downloadCsv(year: number, rows: TxnWithProperty[]) {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = ["date", "property", "kind", "category", "schedule_e_line", "description", "payee_payer", "reference", "amount"];
  const lines = rows.map((t) =>
    [t.txn_date, t.properties.address, t.kind, CATEGORY_LABEL[t.category] ?? t.category, lineFor(t.category), t.description, t.payee_payer, t.reference, Number(t.amount).toFixed(2)]
      .map(esc)
      .join(","),
  );
  const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `transactions-${year}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

export default function TaxSummary() {
  const { ownerId, picker } = useOwnerSelection();
  const [params, setParams] = useSearchParams();
  const year = Number(params.get("year") ?? new Date().getFullYear() - 1);

  const portfolio = useQuery(async () => (ownerId ? loadPortfolio(ownerId) : { data: null, error: null }), [ownerId]);
  const txns = useQuery(
    async () => (ownerId ? loadTransactions(ownerId, `${year}-01-01`, `${year + 1}-01-01`) : { data: [], error: null }),
    [ownerId, year],
  );

  const rate = Number(portfolio.data?.owner.mgmt_rate ?? 0);
  const properties = portfolio.data?.properties ?? [];
  const rows = txns.data ?? [];
  const cols = properties.map((p) => {
    const ts = rows.filter((t) => t.property_id === p.id);
    const expense = (cats: string[]) => sum(ts.filter((t) => t.kind === "disbursement" && cats.includes(t.category)));
    const rents = sum(ts.filter((t) => t.kind === "receipt" && isIncome(t.category)));
    const fee = managementFee(ts, rate);
    const lines = SCHEDULE_E.map((l) => expense(l.categories));
    const total = Math.round((lines.reduce((a, b) => a + b, 0) + fee) * 100) / 100;
    return { id: p.id, address: p.address, rents, fee, lines, total, income: Math.round((rents - total) * 100) / 100 };
  });
  const mortgagePaid = sum(rows.filter((t) => t.category === "mortgage_payment"));
  const capitalPaid = sum(rows.filter((t) => t.kind === "disbursement" && t.category === "capital_improvement"));
  const tot = (f: (c: (typeof cols)[number]) => number) => Math.round(cols.reduce((s, c) => s + f(c), 0) * 100) / 100;
  const years = Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - i);
  const invoices = useInvoices(rows.filter((t) => t.kind === "disbursement").map((t) => t.id));
  const unitLabel = new Map(properties.flatMap((p) => p.units.map((u) => [u.id, u.label ? `Unit ${u.label}` : "House"] as const)));
  const [building, setBuilding] = useState<string | null>(null);
  const [packetMsg, setPacketMsg] = useState<string | null>(null);
  const rentsCollected = tot((c) => c.rents);
  const threshold = year >= 2026 ? 2000 : 600;

  async function packet(propertyId: string) {
    const prop = properties.find((p) => p.id === propertyId)!;
    setBuilding(propertyId);
    setPacketMsg(null);
    try {
      const { buildYearPacket } = await import("../../../lib/yearPacket");
      const { blob, skipped } = await buildYearPacket({
        year,
        ownerName: portfolio.data?.owner.name ?? "",
        property: prop,
        rate,
        txns: rows.filter((t) => t.property_id === propertyId),
        unitLabel,
        invoices: invoices.byTxn,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${year} year-end packet - ${prop.address}.pdf`.replace(/[^\w .,-]+/g, "");
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setPacketMsg(skipped.length ? `Downloaded. ${skipped.length} invoice${skipped.length === 1 ? " is" : "s are"} a Word or HEIC file and couldn't go in the PDF: ${skipped.join(", ")}. Open them from the statement.` : "Downloaded.");
    } catch (e) {
      setPacketMsg(`Couldn't build the packet: ${(e as Error).message}`);
    } finally {
      setBuilding(null);
    }
  }

  // Management fees (line 11) sit between lines 10 and 14 on the form.
  const beforeFee = SCHEDULE_E.filter((l) => l.line < 11);
  const afterFee = SCHEDULE_E.filter((l) => l.line > 11);
  const row = (l: (typeof SCHEDULE_E)[number]) => {
    const i = SCHEDULE_E.indexOf(l);
    // Lines with nothing this year are left out on phones, where every line becomes its own block.
    return (
      <tr key={l.line} className={tot((c) => c.lines[i]) ? undefined : "zero-sm"}>
        <td className="hide-sm">{l.line}</td>
        <td className="lead"><span className="sm-only">Line {l.line} &middot; </span>{l.label}</td>
        {cols.map((c) => (
          <td className="n" key={c.id} data-label={c.address}>{c.lines[i] ? acct(c.lines[i]) : "—"}</td>
        ))}
        <td className="n" data-label="Total">{acct(tot((c) => c.lines[i]))}</td>
      </tr>
    );
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Year-end tax summary</h1>
          <p className="sub">Tax year {year}, cash basis &middot; income and expense by property, mapped to Schedule E lines</p>
        </div>
        <div className="controls">
          {picker}
          <label className="field">
            <span>Tax year</span>
            <select
              value={year}
              onChange={(e) => {
                const next = new URLSearchParams(params);
                next.set("year", e.target.value);
                setParams(next);
              }}
            >
              {years.map((y) => (
                <option key={y}>{y}</option>
              ))}
            </select>
          </label>
          <button className="btn btn-ghost btn-sm" disabled={!rows.length} onClick={() => downloadCsv(year, rows)}>
            Download CSV
          </button>
        </div>
      </div>
      <Loading error={portfolio.error ?? txns.error} loading={txns.loading && !txns.data} />
      {!txns.loading && rows.length === 0 && <p className="notice">No transactions recorded for {year}.</p>}

      {rows.length > 0 && (
        <div className="card">
          <div className="card-head">
            <h2>Year-end packet</h2>
            <span className="muted sm">One PDF per property for your CPA</span>
          </div>
          <p className="muted sm">
            The Schedule E summary, every month's receipts and bills, and each vendor invoice we paid, in one file.
          </p>
          <div className="btn-row">
            {properties
              .filter((p) => rows.some((t) => t.property_id === p.id))
              .map((p) => (
                <button key={p.id} className="btn btn-primary btn-sm" disabled={building !== null} onClick={() => void packet(p.id)}>
                  {building === p.id ? "Building…" : `${p.address} (PDF)`}
                </button>
              ))}
          </div>
          {packetMsg && <p className="form-msg ok" style={{ marginTop: 10 }}>{packetMsg}</p>}
          <h3 style={{ marginTop: 18 }}>Form 1099-MISC</h3>
          <p className="sm">
            We collected <b>{money(rentsCollected)}</b> in rent and fees for you in {year}.{" "}
            {rentsCollected >= threshold
              ? `That's over the ${money(threshold)} reporting threshold, so we'll send you a Form 1099-MISC by January 31, ${year + 1}. It will appear on your Documents page.`
              : `That's under the ${money(threshold)} reporting threshold, so no Form 1099-MISC is required.`}{" "}
            We need your W-9 on file to send it: you can upload it from the <a href={withBase("/portal/documents")}>Documents</a> page.
          </p>
        </div>
      )}

      <div className="card">
        <h2>Schedule E worksheet</h2>
        <div className="tbl-wrap">
          <table className="tbl stack" style={{ minWidth: 640 + cols.length * 90 }}>
            <thead>
              <tr>
                <th>Sch. E</th>
                <th>Line item</th>
                {cols.map((c) => (
                  <th className="n" key={c.id}>{c.address}</th>
                ))}
                <th className="n">Total</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="hide-sm">3</td>
                <td className="lead"><span className="sm-only">Line 3 &middot; </span>Rents received</td>
                {cols.map((c) => (
                  <td className="n" key={c.id} data-label={c.address}>{acct(c.rents)}</td>
                ))}
                <td className="n" data-label="Total">{acct(tot((c) => c.rents))}</td>
              </tr>
              <tr className="group">
                <td colSpan={3 + cols.length}>Expenses paid through us</td>
              </tr>
              {beforeFee.map(row)}
              <tr>
                <td className="hide-sm">11</td>
                <td className="lead"><span className="sm-only">Line 11 &middot; </span>Management fees</td>
                {cols.map((c) => (
                  <td className="n" key={c.id} data-label={c.address}>{acct(c.fee)}</td>
                ))}
                <td className="n" data-label="Total">{acct(tot((c) => c.fee))}</td>
              </tr>
              {afterFee.map(row)}
              <tr className="total">
                <td className="hide-sm">20</td>
                <td className="lead"><span className="sm-only">Line 20 &middot; </span>Total expenses</td>
                {cols.map((c) => (
                  <td className="n" key={c.id} data-label={c.address}>{acct(c.total)}</td>
                ))}
                <td className="n" data-label="Total">{acct(tot((c) => c.total))}</td>
              </tr>
              <tr className="total">
                <td className="hide-sm" />
                <td className="lead">Income before depreciation</td>
                {cols.map((c) => (
                  <td className="n" key={c.id} data-label={c.address}>{acct(c.income)}</td>
                ))}
                <td className="n" data-label="Total">{acct(tot((c) => c.income))}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="muted sm-block" style={{ fontSize: ".85rem", marginTop: 8 }}>
          Lines with nothing this year are left out on this screen size.
        </p>
        <p className="muted" style={{ fontSize: ".85rem", marginTop: 8 }}>
          Covers only what passed through our books. Mortgage interest (line 12), and any insurance or property tax you
          paid directly, come from your own records. Line 18, depreciation, is left to your CPA. Not tax advice.
        </p>
        {capitalPaid > 0 && (
          <p className="notice" style={{ marginTop: 10 }}>
            We paid {money(capitalPaid)} for capital improvements (a new roof, furnace, appliances and the like) in {year}. Those
            aren't deducted in one year: they're depreciated over time, so they're not in the lines above. Your CPA will set up
            the depreciation; the year-end packet lists each one with its invoice.
          </p>
        )}
        {mortgagePaid > 0 && (
          <p className="notice" style={{ marginTop: 10 }}>
            We paid {money(mortgagePaid)} toward your mortgage from your trust balance in {year}. That isn't listed as an
            expense above: only the interest is deductible, and your lender's Form 1098 shows the amount for line 12. Any
            property tax or insurance paid through the lender's escrow is also on that form.
          </p>
        )}
      </div>
    </>
  );
}
