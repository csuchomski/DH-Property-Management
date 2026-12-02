// Owners: every "problem, plan, price" alert we've sent them, decisions first.
import { ALERT_SELECT, AlertList, isOpen, type OwnerAlert } from "../../../components/OwnerAlerts";
import { useOwnerSelection } from "../../../components/OwnerPicker";
import { Loading } from "../../../components/Status";
import { supabase } from "../../../lib/supabase";
import { useQuery } from "../../../lib/useQuery";

export default function OwnerAlertsPage() {
  const { ownerId, picker } = useOwnerSelection();
  const alerts = useQuery<OwnerAlert[]>(
    async () =>
      ownerId
        ? await supabase.from("owner_alerts").select(ALERT_SELECT).eq("owner_id", ownerId).order("created_at", { ascending: false })
        : { data: [], error: null },
    [ownerId],
  );
  const items = alerts.data ?? [];
  const open = items.filter(isOpen);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Decisions &amp; alerts</h1>
          <p className="sub">
            When something out of the ordinary comes up, you get the problem, our plan and the price in one place, and you
            decide with one click.
          </p>
        </div>
        <div className="controls">{picker}</div>
      </div>
      <Loading error={alerts.error} loading={alerts.loading && !alerts.data} />
      {alerts.data && (
        <>
          <div className="card">
            <h2>Waiting on you</h2>
            <AlertList items={open} onDone={alerts.reload} empty="Nothing needs your decision right now." />
          </div>
          <div className="card">
            <h2>Earlier</h2>
            <AlertList items={items.filter((a) => !isOpen(a))} onDone={alerts.reload} empty="No earlier alerts." />
          </div>
        </>
      )}
    </>
  );
}
