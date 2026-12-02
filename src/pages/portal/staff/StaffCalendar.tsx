// Staff: everything coming up across the portfolio, week by week, with the freeze forecast.
import { useState } from "react";
import { HeadsUpList, KIND, type HeadsUpItem } from "../../../components/HeadsUp";
import { Loading } from "../../../components/Status";
import { dayDate } from "../../../lib/format";
import { supabase } from "../../../lib/supabase";
import { useQuery } from "../../../lib/useQuery";

interface Day {
  day: string;
  low_f: number;
  high_f: number | null;
}

export default function StaffCalendar() {
  const [span, setSpan] = useState(120);
  const [owner, setOwner] = useState("");
  const [kind, setKind] = useState("");
  const items = useQuery<HeadsUpItem[]>(async () => supabase.rpc("heads_up", { p_days: span }), [span]);
  const weather = useQuery<{ days: Day[]; freeze: number }>(async () => {
    const [w, s] = await Promise.all([
      supabase.from("weather_daily").select("day, low_f, high_f").gte("day", new Date().toISOString().slice(0, 10)).order("day").limit(7),
      supabase.from("app_settings").select("value").eq("key", "freeze_alert_f").maybeSingle(),
    ]);
    const error = w.error ?? s.error;
    return error ? { data: null, error } : { data: { days: (w.data ?? []) as Day[], freeze: Number(s.data?.value ?? 20) }, error: null };
  }, []);

  const all = items.data ?? [];
  const owners = [...new Map(all.filter((i) => i.owner_id).map((i) => [i.owner_id!, i.owner_name ?? ""])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const kinds = [...new Set(all.map((i) => i.kind))];
  const shown = all.filter((i) => (!owner || i.owner_id === owner) && (!kind || i.kind === kind));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Calendar</h1>
          <p className="sub">
            Lease ends, renewal conversations, move-outs, deposit deadlines, insurance lapsing, units coming available, owner
            decisions due and hard freezes at vacant units. The daily heads-up emails come from this list.
          </p>
        </div>
        <div className="controls">
          <label className="field">
            <span>Owner</span>
            <select value={owner} onChange={(e) => setOwner(e.target.value)}>
              <option value="">All owners</option>
              {owners.map(([id, name]) => (
                <option key={id} value={id}>{name}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Type</span>
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">Everything</option>
              {kinds.map((k) => (
                <option key={k} value={k}>{KIND[k]?.label ?? k}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Ahead</span>
            <select value={span} onChange={(e) => setSpan(Number(e.target.value))}>
              <option value={30}>30 days</option>
              <option value={60}>60 days</option>
              <option value={120}>120 days</option>
              <option value={365}>A year</option>
            </select>
          </label>
        </div>
      </div>

      {weather.data && weather.data.days.length > 0 && (
        <div className="card">
          <div className="card-head">
            <h2>Forecast lows</h2>
            <span className="muted sm">Freeze alerts at {weather.data.freeze}°F or colder while a unit is vacant</span>
          </div>
          <div className="wx">
            {weather.data.days.map((d) => (
              <div key={d.day} className={Number(d.low_f) <= weather.data!.freeze ? "wx-day cold" : "wx-day"}>
                <span>{dayDate(d.day).split(",")[0]}</span>
                <b>{Math.round(Number(d.low_f))}°</b>
                <small>{d.high_f !== null ? `high ${Math.round(Number(d.high_f))}°` : ""}</small>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="card">
        <Loading error={items.error} loading={items.loading && !items.data} />
        {items.data && <HeadsUpList items={shown} staff showOwner={!owner} grouped />}
      </div>
    </>
  );
}
