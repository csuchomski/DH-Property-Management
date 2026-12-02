-- Response-time tracker: when each request first got a human response, what's waiting on staff
-- right now (with a due time), and response-time statistics.
--
-- Targets (hours, clock time):
--   maintenance request, P1/emergency   acknowledge within 1
--   maintenance request, other          acknowledge within 8   (the site promises "same business day")
--   open repair, no update              update every 72 (24 for P1/emergency)
--   bid waiting on the owner            nudge after 48
--   quote request / rental application  respond within 24
--   deposit statement                   21 days after move-out (Wisconsin)

alter table public.work_orders
  add column acknowledged_at timestamptz,
  add column updated_at timestamptz;
update public.work_orders set updated_at = created_at where updated_at is null;
-- Work orders from before tracking began: anything staff opened or already moved past "open" counts as handled.
update public.work_orders set acknowledged_at = created_at
where acknowledged_at is null and (submitted_by is null or status <> 'open');
alter table public.work_orders alter column updated_at set default now();

alter table public.quote_requests add column responded_at timestamptz;
alter table public.rental_applications add column responded_at timestamptz;

-- Work orders: any change counts as an update; leaving "open" (or a staff edit) acknowledges it.
create or replace function public.track_work_order_response()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.updated_at := now();
    -- Staff opening a work order themselves is its own response.
    if new.submitted_by is null then
      new.acknowledged_at := coalesce(new.acknowledged_at, now());
    end if;
    return new;
  end if;
  if row(new.*) is distinct from row(old.*) then
    new.updated_at := now();
    if new.acknowledged_at is null and public.is_staff()
       and (new.status <> 'open' or new.vendor is distinct from old.vendor or new.description is distinct from old.description) then
      new.acknowledged_at := now();
    end if;
  end if;
  return new;
end;
$$;
create trigger work_orders_track_response before insert or update on public.work_orders
  for each row execute function public.track_work_order_response();

-- When a tenant's request is first acknowledged, tell them a person has it.
create or replace function public.alert_work_order_acknowledged()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_lease uuid;
begin
  if old.acknowledged_at is null and new.acknowledged_at is not null
     and new.submitted_by is not null and new.unit_id is not null and new.status not in ('scheduled', 'closed') then
    select l.id into v_lease from public.leases l where l.unit_id = new.unit_id and l.status <> 'ended'
      order by l.start_date desc limit 1;
    if v_lease is not null then
      perform public.queue_lease_tenants_email(v_lease, 'work_order.acknowledged',
        'We''re on it: ' || new.title,
        array[
          'A person on our team has reviewed your request: ' || new.title || '.',
          case when new.priority::text = 'P1' or new.is_emergency
            then 'It''s marked urgent. We''re arranging someone now and will be in touch shortly.'
            else 'We''re arranging the repair and will email you when it''s scheduled. You''ll get notice before anyone enters.' end,
          'If it gets worse, call us right away.'
        ],
        '/maintenance');
    end if;
  end if;
  return null;
end;
$$;
create trigger work_orders_acknowledged_alert after update of acknowledged_at on public.work_orders
  for each row execute function public.alert_work_order_acknowledged();

-- Leads: leaving "new" / "submitted" is the response.
create or replace function public.track_lead_response()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.responded_at is null and new.status::text is distinct from old.status::text
     and old.status::text in ('new', 'submitted') then
    new.responded_at := now();
  end if;
  return new;
end;
$$;
create trigger quote_requests_track_response before update on public.quote_requests
  for each row execute function public.track_lead_response();
create trigger rental_applications_track_response before update on public.rental_applications
  for each row execute function public.track_lead_response();

-- Acknowledgement target for a work order, in hours.
create or replace function public.ack_target_hours(p_priority text, p_emergency boolean)
returns numeric language sql immutable set search_path = ''
as $$ select case when p_priority = 'P1' or coalesce(p_emergency, false) then 1 else 8 end::numeric $$;

-- What's waiting on staff now. kind: ack | stale | owner | lead | application | deposit
create or replace function public.staff_queue()
returns table (kind text, ref_id uuid, title text, detail text, href text, since timestamptz, due timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'staff only';
  end if;
  return query
  -- Maintenance requests nobody has acknowledged
  select 'ack', w.id, w.title,
         public.place_name(w.property_id, w.unit_id) || coalesce(' · ' || w.priority::text, '') || case when w.is_emergency then ' · emergency' else '' end,
         '/work-orders', w.created_at,
         w.created_at + make_interval(hours => public.ack_target_hours(w.priority::text, w.is_emergency)::int)
  from public.work_orders w
  where w.acknowledged_at is null and w.status not in ('closed', 'declined')
  union all
  -- Open repairs with no update for a while (not waiting on the owner)
  select 'stale', w.id, w.title,
         public.place_name(w.property_id, w.unit_id) || ' · ' || replace(w.status::text, '_', ' '),
         '/work-orders', w.updated_at,
         w.updated_at + case when w.priority::text = 'P1' or w.is_emergency then interval '24 hours' else interval '72 hours' end
  from public.work_orders w
  where w.acknowledged_at is not null and w.status in ('open', 'approved', 'scheduled')
    and w.updated_at < now() - interval '24 hours'
  union all
  -- Bids waiting on the owner
  select 'owner', w.id, w.title,
         public.place_name(w.property_id, w.unit_id) || ' · ' || coalesce((select o.name from public.properties p join public.owners o on o.id = p.owner_id where p.id = w.property_id), '')
           || coalesce(' · ' || to_char(w.bid_amount, 'FM$999,990') || ' bid', ''),
         '/work-orders', w.updated_at, w.updated_at + interval '48 hours'
  from public.work_orders w
  where w.status = 'awaiting_approval'
  union all
  select 'lead', q.id, 'Quote request: ' || q.name,
         coalesce(q.unit_count || ' units · ', '') || q.email, '/requests', q.created_at, q.created_at + interval '24 hours'
  from public.quote_requests q where q.status = 'new'
  union all
  select 'application', a.id, 'Rental application: ' || a.full_name,
         a.email, '/requests', a.created_at, a.created_at + interval '24 hours'
  from public.rental_applications a where a.status = 'submitted'
  union all
  -- Deposit statements due 21 days after move-out
  select 'deposit', m.id, 'Deposit statement',
         public.place_name(u.property_id, u.id) || ' · moved out ' || to_char(m.move_out_date, 'FMMon FMDD'),
         '/move-outs', m.move_out_date::timestamptz,
         (m.move_out_date + 21)::timestamp at time zone 'America/Chicago'
  from public.move_outs m join public.leases l on l.id = m.lease_id join public.units u on u.id = l.unit_id
  where m.deposit_statement_sent_on is null and m.move_out_date <= public.local_today() + 7;
end;
$$;

-- Response times over the last p_days: median minutes to first response and how many met the target.
create or replace function public.response_stats(p_days int default 30)
returns table (kind text, responded int, median_minutes numeric, on_time int, still_waiting int)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'staff only';
  end if;
  return query
  with wo as (
    select extract(epoch from (w.acknowledged_at - w.created_at)) / 60 as mins,
           public.ack_target_hours(w.priority::text, w.is_emergency) * 60 as target,
           w.acknowledged_at
    from public.work_orders w
    where w.submitted_by is not null and w.created_at > now() - make_interval(days => p_days)
  ), leads as (
    select extract(epoch from (x.responded_at - x.created_at)) / 60 as mins, 24 * 60 as target, x.responded_at
    from (select created_at, responded_at from public.quote_requests
          union all select created_at, responded_at from public.rental_applications) x
    where x.created_at > now() - make_interval(days => p_days)
  )
  select 'maintenance'::text, count(wo.acknowledged_at)::int,
         round((percentile_cont(0.5) within group (order by wo.mins))::numeric, 0),
         count(*) filter (where wo.mins <= wo.target)::int, count(*) filter (where wo.acknowledged_at is null)::int
  from wo
  union all
  select 'leads', count(leads.responded_at)::int,
         round((percentile_cont(0.5) within group (order by leads.mins))::numeric, 0),
         count(*) filter (where leads.mins <= leads.target)::int, count(*) filter (where leads.responded_at is null)::int
  from leads;
end;
$$;

revoke execute on function public.track_work_order_response() from public, anon, authenticated;
revoke execute on function public.alert_work_order_acknowledged() from public, anon, authenticated;
revoke execute on function public.track_lead_response() from public, anon, authenticated;
revoke execute on function public.ack_target_hours(text, boolean) from public, anon;
revoke execute on function public.staff_queue() from public, anon;
revoke execute on function public.response_stats(int) from public, anon;
grant execute on function public.staff_queue() to authenticated;
grant execute on function public.response_stats(int) to authenticated;
