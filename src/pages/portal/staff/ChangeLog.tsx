// Who changed what in the money and ownership records (the audit log), month by month.
import { Loading } from "../../../components/Status";
import { fullDate, monthLabel, nextMonth } from "../../../lib/format";
import { supabase } from "../../../lib/supabase";
import { CATEGORY_LABEL } from "../../../lib/types";
import { useQuery } from "../../../lib/useQuery";

interface Entry {
  id: number;
  at: string;
  actor_email: string | null;
  table_name: string;
  action: "INSERT" | "UPDATE" | "DELETE";
  old_row: Record<string, unknown> | null;
  new_row: Record<string, unknown> | null;
}

const TABLE: Record<string, string> = {
  transactions: "Ledger entry",
  trust_reconciliations: "Reconciliation",
  owners: "Owner",
  properties: "Property",
  leases: "Lease",
  profiles: "Account",
  app_settings: "Setting",
};
const VERB = { INSERT: "Added", UPDATE: "Changed", DELETE: "Deleted" } as const;
// Bookkeeping columns not worth showing in a change.
const SKIP = new Set(["id", "created_at", "updated_at", "client_hash"]);

const show = (v: unknown) => {
  if (v === null || v === undefined || v === "") return "blank";
  if (Array.isArray(v)) return v.join(", ") || "none";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
};

// A one-line description of the record itself.
function describe(table: string, r: Record<string, unknown> | null) {
  if (!r) return "";
  switch (table) {
    case "transactions":
      return `${fullDate(String(r.txn_date))} · ${CATEGORY_LABEL[String(r.category)] ?? r.category} · $${Number(r.amount).toFixed(2)}${
        r.payee_payer ? ` · ${r.payee_payer}` : ""
      }`;
    case "trust_reconciliations":
      return `${r.account} account · month ending ${fullDate(String(r.period_end))}`;
    case "owners":
      return String(r.name ?? "");
    case "properties":
      return `${r.address}, ${r.city}`;
    case "leases":
      return `lease starting ${fullDate(String(r.start_date))} · rent $${r.rent}`;
    case "profiles":
      return String(r.email ?? "");
    default:
      return String(r.key ?? r.id ?? "");
  }
}

function changes(e: Entry) {
  if (e.action !== "UPDATE" || !e.old_row || !e.new_row) return [];
  const before = e.old_row;
  const after = e.new_row;
  return Object.keys(after)
    .filter((k) => !SKIP.has(k) && JSON.stringify(before[k]) !== JSON.stringify(after[k]))
    .map((k) => `${k.replace(/_/g, " ")}: ${show(before[k])} to ${show(after[k])}`);
}

export default function ChangeLog({ month }: { month: string }) {
  const from = `${month}-01T00:00:00`;
  const to = `${nextMonth(month)}T00:00:00`;
  const log = useQuery<Entry[]>(
    async () =>
      supabase.from("audit_log").select("*").gte("at", from).lt("at", to).order("at", { ascending: false }).limit(500),
    [month],
  );
  const rows = log.data ?? [];
  return (
    <div className="card book">
      <h2>Change log · {monthLabel(month)}</h2>
      <p className="muted book-note">
        Every change to ledger entries, reconciliations, owners, properties, leases and accounts, with who made it and the
        values before and after. No one, staff included, can edit or delete this log. Months are by the date the change
        was made.
      </p>
      <Loading error={log.error} loading={log.loading && !log.data} />
      {log.data && rows.length === 0 && <p className="muted">No changes recorded this month.</p>}
      {rows.length > 0 && (
        <div className="tbl-wrap">
          <table className="tbl rt">
            <thead>
              <tr>
                <th>When</th>
                <th>Who</th>
                <th>What</th>
                <th>Change</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => {
                const diff = changes(e);
                return (
                  <tr key={e.id}>
                    <td data-label="When">
                      <div className="cell">
                        {new Date(e.at).toLocaleString("en-US", {
                          month: "numeric",
                          day: "numeric",
                          year: "2-digit",
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </div>
                    </td>
                    <td data-label="Who">
                      <div className="cell">{e.actor_email ?? <span className="muted">System</span>}</div>
                    </td>
                    <td data-label="What">
                      <div className="cell">
                        <b>{VERB[e.action]}</b> {(TABLE[e.table_name] ?? e.table_name).toLowerCase()}
                        <span className="cell-sub">{describe(e.table_name, e.new_row ?? e.old_row)}</span>
                      </div>
                    </td>
                    <td data-label="Change">
                      <div className="cell">
                        {e.action === "UPDATE" ? (
                          diff.map((d) => (
                            <span className="cell-line" key={d}>
                              {d}
                            </span>
                          ))
                        ) : e.action === "DELETE" ? (
                          <span className="neg">Removed</span>
                        ) : (
                          <span className="muted">New record</span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
