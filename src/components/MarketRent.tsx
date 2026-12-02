// Economic occupancy with its working shown, and flags for market rents that are missing or stale.
// Units without a market rent are left out of the figure (counting them as $0 would flatter it).
import { withBase } from "../lib/base";
import { acct, parseDate, pct, todayISO } from "../lib/format";

export interface RentUnit {
  id: string;
  label: string;
  market_rent: number | null;
  market_rent_updated_on?: string | null;
}

export type RentFlag = "ok" | "missing" | "stale";

export interface RentRow {
  unit: RentUnit;
  place: string;
  market: number | null;
  inPlace: number | null; // null = vacant
  flag: RentFlag;
  updated: string | null;
}

const YEAR = 365 * 86_400_000;

export function rentFlag(u: RentUnit): RentFlag {
  if (u.market_rent === null || u.market_rent === undefined || Number(u.market_rent) === 0) return "missing";
  if (u.market_rent_updated_on && parseDate(todayISO()).getTime() - parseDate(u.market_rent_updated_on).getTime() > YEAR) return "stale";
  return "ok";
}

export function economics(items: { unit: RentUnit; place: string; rent: number | null }[]) {
  const rows: RentRow[] = items.map(({ unit, place, rent }) => ({
    unit,
    place,
    market: unit.market_rent === null || Number(unit.market_rent) === 0 ? null : Number(unit.market_rent),
    inPlace: rent === null ? null : Number(rent),
    flag: rentFlag(unit),
    updated: unit.market_rent_updated_on ?? null,
  }));
  const counted = rows.filter((r) => r.market !== null);
  const market = counted.reduce((s, r) => s + (r.market ?? 0), 0);
  const inPlace = counted.reduce((s, r) => s + (r.inPlace ?? 0), 0);
  return {
    rows,
    market,
    inPlace,
    ratio: market ? inPlace / market : null,
    counted: counted.length,
    missing: rows.filter((r) => r.flag === "missing"),
    stale: rows.filter((r) => r.flag === "stale"),
  };
}

const monthYear = (iso: string) => parseDate(iso).toLocaleDateString("en-US", { month: "short", year: "numeric" });

export function FlagNote({ e }: { e: ReturnType<typeof economics> }) {
  const parts = [];
  if (e.missing.length) parts.push(`${e.missing.length} ${e.missing.length === 1 ? "unit has" : "units have"} no market rent (left out)`);
  if (e.stale.length) parts.push(`${e.stale.length} ${e.stale.length === 1 ? "estimate is" : "estimates are"} over a year old`);
  if (!parts.length) return null;
  return <span className="mr-flag">{parts.join(" · ")}</span>;
}

// The working: every unit's market rent, rent in place and the gap.
export function RentBreakdown({ e, staff }: { e: ReturnType<typeof economics>; staff?: boolean }) {
  return (
    <div className="mr-breakdown">
      <p className="muted sm">
        Economic occupancy is the rent being collected divided by what the units could rent for, with vacant units counted
        at their market rent. Market rents are estimates we set from comparable rentals{staff ? " (edit them on each unit's page)" : ""}.
      </p>
      <div className="tbl-wrap">
        <table className="tbl rt">
          <thead>
            <tr>
              <th>Unit</th>
              <th className="n">Market rent</th>
              <th className="n">Rent in place</th>
              <th className="n">Gap</th>
            </tr>
          </thead>
          <tbody>
            {e.rows.map((r) => (
              <tr key={r.unit.id} className={r.flag === "missing" ? "past" : undefined}>
                <td data-label="Unit">
                  <div className="cell">
                    {staff ? <a href={withBase(`/portal/units/${r.unit.id}`)}>{r.place}</a> : r.place}
                    {r.flag === "missing" && <span className="tag warn mr-tag">No market rent</span>}
                    {r.flag === "stale" && <span className="tag warn mr-tag">Set {monthYear(r.updated!)}: over a year old</span>}
                  </div>
                </td>
                <td data-label="Market rent" className="n"><div className="cell">{r.market !== null ? acct(r.market) : "—"}</div></td>
                <td data-label="Rent in place" className="n"><div className="cell">{r.inPlace !== null ? acct(r.inPlace) : <span className="muted">Vacant</span>}</div></td>
                <td data-label="Gap" className="n">
                  <div className="cell">{r.market !== null ? acct(r.market - (r.inPlace ?? 0)) : <span className="muted">left out</span>}</div>
                </td>
              </tr>
            ))}
            <tr className="total">
              <td>
                {e.counted} of {e.rows.length} units counted
              </td>
              <td className="n">{acct(e.market)}</td>
              <td className="n">{acct(e.inPlace)}</td>
              <td className="n">{e.ratio !== null ? pct(e.ratio) : "—"}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Staff owner and property pages: flags with links to fix them, and the full working on request.
export function MarketRentCheck({ e }: { e: ReturnType<typeof economics> }) {
  const flagged = [...e.missing, ...e.stale];
  return (
    <div className={`mr-check${flagged.length ? " warn" : ""}`}>
      {flagged.length > 0 && (
        <p>
          <b>Market rent to update:</b>{" "}
          {flagged.map((r, i) => (
            <span key={r.unit.id}>
              {i > 0 && "; "}
              <a href={withBase(`/portal/units/${r.unit.id}`)}>{r.place}</a> ({r.flag === "missing" ? "not set" : `set ${monthYear(r.updated!)}`})
            </span>
          ))}
          . {e.missing.length > 0 && "Units without one are left out of economic occupancy."}
        </p>
      )}
      <details>
        <summary>
          Economic occupancy {e.ratio !== null ? pct(e.ratio) : "—"}: see the math
        </summary>
        <RentBreakdown e={e} staff />
      </details>
    </div>
  );
}
