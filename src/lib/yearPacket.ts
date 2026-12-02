// The year-end packet for one property, as a single PDF: a summary with the Schedule E lines, every
// month's receipts and bills, then each vendor invoice (PDFs appended page by page, photos placed on
// their own page). Built in the browser with pdf-lib, loaded only when someone asks for a packet.
import { BUCKET, type DocumentRow } from "./documents";
import { managementFee, sum } from "./portfolio";
import { supabase } from "./supabase";
import { CATEGORY_LABEL, SCHEDULE_E, isCapital, isIncome, isOutflow, type Transaction } from "./types";

export interface PacketInput {
  year: number;
  ownerName: string;
  property: { id: string; address: string; city: string };
  rate: number;
  txns: Transaction[];
  unitLabel: Map<string, string>;
  invoices: Map<string, DocumentRow[]>;
}

// The standard PDF fonts only cover Latin-1 plus a few typographic marks.
const clean = (s: string) =>
  s
    .replace(/−/g, "-")
    .replace(/→/g, "->")
    .replace(/·/g, "·")
    .replace(/[^\x20-\x7E\xA0-\xFF–—‘’“”•…]/g, "?");
const usd = (n: number) => (n < 0 ? "-" : "") + "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const monthName = (m: number, y: number) => new Date(y, m, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });

export async function buildYearPacket(input: PacketInput): Promise<{ blob: Blob; skipped: string[] }> {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${input.year} year-end packet · ${input.property.address}`);
  pdf.setAuthor("DH Property Management");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 612, H = 792, M = 54;
  const ink = rgb(0.06, 0.11, 0.17), muted = rgb(0.42, 0.49, 0.55), line = rgb(0.85, 0.83, 0.79);

  let page = pdf.addPage([W, H]);
  let y = H - M;
  const newPage = () => {
    page = pdf.addPage([W, H]);
    y = H - M;
  };
  const need = (h: number) => {
    if (y - h < M) newPage();
  };
  const text = (s: string, x: number, size = 10, f = font, color = ink) => page.drawText(clean(s), { x, y, size, font: f, color });
  const right = (s: string, xRight: number, size = 10, f = font) => {
    const t = clean(s);
    page.drawText(t, { x: xRight - f.widthOfTextAtSize(t, size), y, size, font: f, color: ink });
  };
  const fit = (s: string, width: number, size = 9) => {
    let t = clean(s);
    while (t.length > 1 && font.widthOfTextAtSize(t, size) > width) t = t.slice(0, -2) + "…";
    return t;
  };
  // A divider between the row just written and the next one.
  const rule = () => {
    page.drawLine({ start: { x: M, y: y + 10 }, end: { x: W - M, y: y + 10 }, thickness: 0.6, color: line });
    y -= 3;
  };
  const heading = (s: string, size = 13) => {
    need(size + 18);
    y -= 6;
    text(s, M, size, bold);
    y -= size + 6;
  };
  const row = (cells: { t: string; x: number; w?: number; right?: boolean; b?: boolean }[], size = 9) => {
    need(size + 6);
    for (const c of cells) {
      if (c.right) right(c.t, c.x, size, c.b ? bold : font);
      else page.drawText(c.w ? fit(c.t, c.w, size) : clean(c.t), { x: c.x, y, size, font: c.b ? bold : font, color: ink });
    }
    y -= size + 5;
  };

  const ts = input.txns;
  const where = (t: Transaction) => (t.unit_id ? input.unitLabel.get(t.unit_id) || "Unit" : "Common");
  const rents = sum(ts.filter((t) => t.kind === "receipt" && isIncome(t.category)));
  const fee = managementFee(ts, input.rate);
  const lines = SCHEDULE_E.map((l) => ({ ...l, amount: sum(ts.filter((t) => t.kind === "disbursement" && l.categories.includes(t.category))) }));
  const expenses = Math.round((lines.reduce((s, l) => s + l.amount, 0) + fee) * 100) / 100;
  const payouts = sum(ts.filter((t) => t.category === "owner_distribution"));
  const mortgage = sum(ts.filter((t) => t.category === "mortgage_payment"));
  const invoiceDocs = ts.flatMap((t) => (input.invoices.get(t.id) ?? []).map((d) => ({ d, t })));

  // Cover and summary
  text("DH Property Management", M, 10, bold, muted);
  y -= 30;
  text(`${input.year} year-end packet`, M, 22, bold);
  y -= 24;
  text(`${input.property.address}, ${input.property.city}`, M, 13);
  y -= 16;
  text(`Prepared for ${input.ownerName} · ${new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })} · cash basis`, M, 10, font, muted);
  y -= 28;
  heading("Schedule E summary");
  row([{ t: "Line", x: M, b: true }, { t: "Item", x: M + 40, b: true }, { t: "Amount", x: W - M, right: true, b: true }]);
  rule();
  row([{ t: "3", x: M }, { t: "Rents received", x: M + 40 }, { t: usd(rents), x: W - M, right: true }]);
  for (const l of lines.filter((l) => l.line < 11)) row([{ t: String(l.line), x: M }, { t: l.label, x: M + 40 }, { t: usd(l.amount), x: W - M, right: true }]);
  row([{ t: "11", x: M }, { t: "Management fees", x: M + 40 }, { t: usd(fee), x: W - M, right: true }]);
  for (const l of lines.filter((l) => l.line > 11)) row([{ t: String(l.line), x: M }, { t: l.label, x: M + 40 }, { t: usd(l.amount), x: W - M, right: true }]);
  rule();
  row([{ t: "20", x: M, b: true }, { t: "Total expenses", x: M + 40, b: true }, { t: usd(expenses), x: W - M, right: true, b: true }]);
  row([{ t: "", x: M }, { t: "Income before depreciation", x: M + 40, b: true }, { t: usd(rents - expenses), x: W - M, right: true, b: true }]);
  y -= 8;
  const capital = sum(ts.filter((t) => t.kind === "disbursement" && isCapital(t.category)));
  if (capital) row([{ t: "Capital improvements paid (depreciated over time, not a line above; ask your CPA)", x: M, w: 400 }, { t: usd(capital), x: W - M, right: true }]);
  row([{ t: "Paid out to you during the year", x: M }, { t: usd(payouts), x: W - M, right: true }]);
  if (mortgage) row([{ t: "Mortgage payments made for you (interest is on your lender's Form 1098)", x: M, w: 400 }, { t: usd(mortgage), x: W - M, right: true }]);
  row([{ t: `Vendor invoices included at the end of this packet`, x: M }, { t: String(invoiceDocs.length), x: W - M, right: true }]);
  y -= 10;
  for (const note of [
    "Covers only money that passed through our trust account. Mortgage interest, and insurance or property tax you paid",
    "directly, come from your own records. Depreciation (line 18) is left to your CPA. This is not tax advice.",
  ]) {
    need(14);
    text(note, M, 8.5, font, muted);
    y -= 12;
  }

  // Month by month
  for (let m = 0; m < 12; m++) {
    const mt = ts.filter((t) => Number(t.txn_date.slice(5, 7)) === m + 1);
    if (!mt.length) continue;
    need(120);
    heading(monthName(m, input.year), 12);
    const rec = mt.filter((t) => t.kind === "receipt" && isIncome(t.category));
    const bills = mt.filter((t) => t.kind === "disbursement" && isOutflow(t.category));
    const other = mt.filter((t) => !isIncome(t.category) && !isOutflow(t.category));
    if (rec.length) {
      row([{ t: "Receipts", x: M, b: true }]);
      for (const t of rec)
        row([{ t: day(t.txn_date), x: M }, { t: where(t), x: M + 50, w: 70 }, { t: t.payee_payer ?? "", x: M + 125, w: 170 }, { t: CATEGORY_LABEL[t.category] ?? t.category, x: M + 300, w: 110 }, { t: usd(Number(t.amount)), x: W - M, right: true }]);
    }
    if (bills.length) {
      row([{ t: "Bills paid", x: M, b: true }]);
      for (const t of bills) {
        const inv = (input.invoices.get(t.id) ?? []).length;
        row([
          { t: day(t.txn_date), x: M },
          { t: where(t), x: M + 50, w: 70 },
          { t: `${CATEGORY_LABEL[t.category] ?? t.category}${t.description ? ` · ${t.description}` : ""}`, x: M + 125, w: 170 },
          { t: `${t.payee_payer ?? ""}${inv ? " (invoice attached)" : ""}`, x: M + 300, w: 140 },
          { t: usd(Number(t.amount)), x: W - M, right: true },
        ]);
      }
    }
    const mFee = managementFee(mt, input.rate);
    if (mFee) row([{ t: "Management fee", x: M + 125 }, { t: usd(mFee), x: W - M, right: true }]);
    for (const t of other) row([{ t: day(t.txn_date), x: M }, { t: CATEGORY_LABEL[t.category] ?? t.category, x: M + 125, w: 250 }, { t: (t.kind === "receipt" ? "" : "-") + usd(Number(t.amount)), x: W - M, right: true }]);
    rule();
    row([{ t: "Net for the month (receipts - bills - fee)", x: M + 125, b: true }, { t: usd(sum(rec) - sum(bills) - mFee), x: W - M, right: true, b: true }]);
    y -= 6;
  }

  // Invoices
  const skipped: string[] = [];
  if (invoiceDocs.length) {
    newPage();
    heading("Vendor invoices");
    for (const { d, t } of invoiceDocs) row([{ t: day(t.txn_date), x: M }, { t: t.payee_payer ?? "", x: M + 50, w: 200 }, { t: d.title, x: M + 260, w: 180 }, { t: usd(Number(t.amount)), x: W - M, right: true }]);
    for (const { d, t } of invoiceDocs) {
      const { data, error } = await supabase.storage.from(BUCKET).download(d.storage_path);
      if (error || !data) {
        skipped.push(d.title);
        continue;
      }
      const bytes = new Uint8Array(await data.arrayBuffer());
      const type = d.mime_type ?? data.type;
      try {
        if (type === "application/pdf" || /\.pdf$/i.test(d.storage_path)) {
          const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
          const pages = await pdf.copyPages(src, src.getPageIndices());
          pages.forEach((p) => pdf.addPage(p));
        } else if (type === "image/jpeg" || type === "image/png") {
          const img = type === "image/png" ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
          newPage();
          text(`Invoice · ${t.payee_payer ?? ""} · ${day(t.txn_date)} · ${usd(Number(t.amount))}`, M, 10, bold);
          const maxW = W - 2 * M, maxH = H - 2 * M - 24;
          const s = Math.min(maxW / img.width, maxH / img.height, 1);
          page.drawImage(img, { x: M, y: H - M - 20 - img.height * s, width: img.width * s, height: img.height * s });
        } else {
          skipped.push(d.title);
        }
      } catch {
        skipped.push(d.title);
      }
    }
  }

  // Page numbers
  const pages = pdf.getPages();
  pages.forEach((p, i) =>
    p.drawText(clean(`${input.property.address} · ${input.year} · page ${i + 1} of ${pages.length}`), { x: M, y: 28, size: 7.5, font, color: muted }),
  );
  const out = await pdf.save();
  return { blob: new Blob([out as BlobPart], { type: "application/pdf" }), skipped };
}
