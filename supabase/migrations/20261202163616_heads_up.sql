-- Heads-up calendar and vacancy updates.
--
-- Calendar: one list of what's coming (lease ends, renewal conversations, move-outs, deposit
-- deadlines, renters and vendor insurance lapsing, units coming available, owner decisions due,
-- hard freezes at vacant units). Staff see everything; owners see their own.
-- A daily job (8:20am Central) sends the heads-ups:
--   owners ("Everything")             lease ends in 90 days
--   owners ("Everything" or "Weekly") hard freeze forecast while a unit is vacant
--   tenants                           renters insurance expires in 14 days
--   staff                             renters insurance lapsed, vendor insurance in 30 days,
--                                     deposit statement due in 5 days, hard freeze checklist
-- Weather: Open-Meteo (free, no key) for one point covering the portfolio (app_settings
-- weather_lat / weather_lon), fetched daily through pg_net; freeze threshold freeze_alert_f.
--
-- Vacancy updates: staff log inquiries, showings and no-shows on a listed unit; applications
-- count automatically. Owners see days on market and this week's activity on their Overview and in
-- the Monday summary; owners on "Only decisions" get it as its own short Monday email.

insert into public.app_settings (key, value, note) values
  ('weather_lat', '42.87', 'Forecast point for freeze alerts (default: Mukwonago, between the properties).'),
  ('weather_lon', '-88.33', 'Forecast point for freeze alerts.'),
  ('freeze_alert_f', '20', 'Alert owners and staff when a vacant unit faces a forecast low at or below this (°F).')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Weather
-- ---------------------------------------------------------------------------
create table public.weather_daily (
  day date primary key,
  low_f numeric(5, 1) not null,
  high_f numeric(5, 1),
  fetched_at timestamptz not null default now()
);
alter table public.weather_daily enable row level security;
create policy staff_read on public.weather_daily for select to authenticated using ((select public.is_staff()));

create table public.weather_fetches (
  request_id bigint primary key,
  requested_at timestamptz not null default now(),
  done boolean not null default false
);
alter table public.weather_fetches enable row level security;

create or replace function public.fetch_weather()
returns void language plpgsql security definer set search_path = ''
as $$
declare v_id bigint;
begin
  select net.http_get(
    url := 'https://api.open-meteo.com/v1/forecast?latitude=' || coalesce(public.setting('weather_lat'), '42.87')
           || '&longitude=' || coalesce(public.setting('weather_lon'), '-88.33')
           || '&daily=temperature_2m_min,temperature_2m_max&temperature_unit=fahrenheit&timezone=America%2FChicago&forecast_days=7',
    timeout_milliseconds := 10000
  ) into v_id;
  insert into public.weather_fetches (request_id) values (v_id) on conflict do nothing;
  delete from public.weather_fetches where requested_at < now() - interval '7 days';
end;
$$;

-- Read any finished forecast responses into weather_daily.
create or replace function public.read_weather()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  f record;
  j jsonb;
  i int;
begin
  for f in
    select wf.request_id, r.content from public.weather_fetches wf
    join net._http_response r on r.id = wf.request_id
    where not wf.done and r.status_code = 200
    order by wf.requested_at
  loop
    begin
      j := f.content::jsonb -> 'daily';
      for i in 0 .. coalesce(jsonb_array_length(j -> 'time'), 0) - 1 loop
        if jsonb_typeof(j -> 'temperature_2m_min' -> i) = 'number' then
          insert into public.weather_daily (day, low_f, high_f, fetched_at)
          values ((j -> 'time' ->> i)::date, (j -> 'temperature_2m_min' ->> i)::numeric,
                  nullif(j -> 'temperature_2m_max' ->> i, '')::numeric, now())
          on conflict (day) do update set low_f = excluded.low_f, high_f = excluded.high_f, fetched_at = excluded.fetched_at;
        end if;
      end loop;
    exception when others then
      null; -- a bad response is skipped; tomorrow's fetch tries again
    end;
    update public.weather_fetches set done = true where request_id = f.request_id;
  end loop;
  delete from public.weather_daily where day < public.local_today() - 14;
end;
$$;

-- ---------------------------------------------------------------------------
-- Listings: when a unit went on the market, and what's happened since
-- ---------------------------------------------------------------------------
alter table public.units add column listed_on date;
update public.units set listed_on = public.local_today() where status = 'listed';

create or replace function public.track_listing()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.status = 'listed' and (tg_op = 'INSERT' or old.status is distinct from 'listed') then
    new.listed_on := public.local_today();
  end if;
  return new;
end;
$$;
create trigger units_track_listing before insert or update of status on public.units
  for each row execute function public.track_listing();

create table public.leasing_activity (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  kind text not null check (kind in ('inquiry', 'showing', 'no_show')),
  happened_on date not null default public.local_today(),
  note text check (length(note) <= 500),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index on public.leasing_activity (unit_id, happened_on desc);
alter table public.leasing_activity enable row level security;
create policy staff_all on public.leasing_activity for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy owner_read on public.leasing_activity for select to authenticated
  using (coalesce(public.owner_of_property((select u.property_id from public.units u where u.id = unit_id)) = (select public.my_owner_id()), false));
revoke all on public.leasing_activity from anon;
revoke truncate, references, trigger on public.leasing_activity from authenticated;

-- Listed units with days on market and activity (this week and since listing).
create or replace function public.vacancy_stats(p_owner uuid)
returns table (unit_id uuid, owner_id uuid, place text, asking_rent numeric, available_on date, listed_on date, days_listed int,
               inquiries_7 int, showings_7 int, no_shows_7 int, applications_7 int,
               inquiries int, showings int, applications int)
language sql stable security definer set search_path = ''
as $$
  select u.id, p.owner_id, public.place_name(u.property_id, u.id), u.asking_rent, u.available_on, u.listed_on,
         (public.local_today() - coalesce(u.listed_on, public.local_today()))::int,
         count(a.id) filter (where a.kind = 'inquiry' and a.happened_on > public.local_today() - 7)::int,
         count(a.id) filter (where a.kind = 'showing' and a.happened_on > public.local_today() - 7)::int,
         count(a.id) filter (where a.kind = 'no_show' and a.happened_on > public.local_today() - 7)::int,
         (select count(*) from public.rental_applications ra where ra.unit_id = u.id
            and ra.created_at > (public.local_today() - 7)::timestamp at time zone 'America/Chicago')::int,
         count(a.id) filter (where a.kind = 'inquiry')::int,
         count(a.id) filter (where a.kind = 'showing')::int,
         (select count(*) from public.rental_applications ra where ra.unit_id = u.id
            and ra.created_at >= coalesce(u.listed_on, public.local_today())::timestamp at time zone 'America/Chicago')::int
  from public.units u
  join public.properties p on p.id = u.property_id
  left join public.leasing_activity a on a.unit_id = u.id and a.happened_on >= coalesce(u.listed_on, public.local_today())
  where u.status = 'listed' and (p_owner is null or p.owner_id = p_owner)
  group by u.id, p.owner_id
  order by 3
$$;

create or replace function public.vacancy_report(p_owner uuid default null)
returns table (unit_id uuid, owner_id uuid, place text, asking_rent numeric, available_on date, listed_on date, days_listed int,
               inquiries_7 int, showings_7 int, no_shows_7 int, applications_7 int,
               inquiries int, showings int, applications int)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if public.is_staff() then
    return query select * from public.vacancy_stats(p_owner);
  elsif public.my_owner_id() is not null then
    return query select * from public.vacancy_stats(public.my_owner_id());
  else
    raise exception 'not allowed';
  end if;
end;
$$;

-- One plain line per listed unit, for emails and the Monday summary.
create or replace function public.vacancy_lines(p_owner uuid)
returns text[] language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(
    v.place || ': listed ' || case when v.days_listed = 0 then 'today' when v.days_listed = 1 then '1 day' else v.days_listed || ' days' end
      || coalesce(' at ' || to_char(v.asking_rent, 'FM$999,990'), '') || '. This week: '
      || v.inquiries_7 || case when v.inquiries_7 = 1 then ' inquiry, ' else ' inquiries, ' end
      || v.showings_7 || case when v.showings_7 = 1 then ' showing, ' else ' showings, ' end
      || v.applications_7 || case when v.applications_7 = 1 then ' application' else ' applications' end
      || case when v.no_shows_7 > 0 then ' (' || v.no_shows_7 || ' no-show' || case when v.no_shows_7 = 1 then ')' else 's)' end else '' end
      || case when v.days_listed >= 7 then '. Since listing: ' || v.inquiries || case when v.inquiries = 1 then ' inquiry, ' else ' inquiries, ' end
           || v.showings || case when v.showings = 1 then ' showing, ' else ' showings, ' end
           || v.applications || case when v.applications = 1 then ' application' else ' applications' end else '' end
      || '.'
      || case when v.days_listed >= 21 and v.applications = 0
              then ' Three weeks without an application: we''ll send you a recommendation on price or marketing.' else '' end
    order by v.place), '{}')
  from public.vacancy_stats(p_owner) v
$$;

-- ---------------------------------------------------------------------------
-- The calendar
-- ---------------------------------------------------------------------------
create or replace function public.heads_up_items(p_from date, p_to date)
returns table (on_date date, kind text, title text, detail text, owner_id uuid, owner_name text,
               property_id uuid, unit_id uuid, href text, staff_only boolean)
language sql stable security definer set search_path = ''
as $$
  with lease_place as (
    select l.id, l.end_date, l.status, l.rent, u.id as unit_id, u.property_id, o.id as owner_id, o.name as owner_name,
           public.place_name(u.property_id, u.id) as place,
           (select string_agg(t.full_name, ', ') from public.lease_tenants lt join public.tenants t on t.id = lt.tenant_id where lt.lease_id = l.id) as tenants
    from public.leases l join public.units u on u.id = l.unit_id join public.properties p on p.id = u.property_id
    join public.owners o on o.id = p.owner_id
  )
  select lp.end_date, 'lease_end', 'Lease ends', lp.place || coalesce(' · ' || lp.tenants, ''),
         lp.owner_id, lp.owner_name, lp.property_id, lp.unit_id, '/leases', false
  from lease_place lp where lp.status <> 'ended' and lp.end_date between p_from and p_to
  union all
  select lp.end_date - 60, 'renewal', 'Renewal conversation',
         lp.place || coalesce(' · ' || lp.tenants, '') || ' · lease ends ' || to_char(lp.end_date, 'FMMon FMDD'),
         lp.owner_id, lp.owner_name, lp.property_id, lp.unit_id, '/leases', false
  from lease_place lp where lp.status = 'active' and lp.end_date - 60 between p_from and p_to
  union all
  select m.move_out_date, 'move_out', 'Move-out', lp.place || coalesce(' · ' || lp.tenants, ''),
         lp.owner_id, lp.owner_name, lp.property_id, lp.unit_id, '/move-outs', false
  from public.move_outs m join lease_place lp on lp.id = m.lease_id where m.move_out_date between p_from and p_to
  union all
  select m.move_out_date + 21, 'deposit_due', 'Deposit statement due', lp.place || ' · moved out ' || to_char(m.move_out_date, 'FMMon FMDD'),
         lp.owner_id, lp.owner_name, lp.property_id, lp.unit_id, '/move-outs', false
  from public.move_outs m join lease_place lp on lp.id = m.lease_id
  where m.deposit_statement_sent_on is null and m.move_out_date + 21 between p_from and p_to
  union all
  select d.expires_on, 'renters_insurance', 'Renters insurance expires', lp.place || coalesce(' · ' || lp.tenants, ''),
         lp.owner_id, lp.owner_name, lp.property_id, lp.unit_id, '/documents', false
  from (select distinct on (x.lease_id) x.lease_id, x.expires_on from public.documents x
        where x.kind = 'renters_insurance' and x.expires_on is not null order by x.lease_id, x.expires_on desc) d
  join lease_place lp on lp.id = d.lease_id
  where lp.status <> 'ended' and d.expires_on between p_from and p_to
  union all
  select v.insurance_expires, 'vendor_insurance', 'Vendor insurance expires', v.name,
         null, null, null, null, '/vendors', true
  from public.vendors v where v.active and v.insurance_expires between p_from and p_to
  union all
  select u.available_on, 'available', 'Unit available',
         public.place_name(u.property_id, u.id) || coalesce(' · asking ' || to_char(u.asking_rent, 'FM$999,990'), ''),
         p.owner_id, o.name, u.property_id, u.id, '/units/' || u.id, false
  from public.units u join public.properties p on p.id = u.property_id join public.owners o on o.id = p.owner_id
  where u.status = 'listed' and u.available_on between p_from and p_to
  union all
  select a.respond_by, 'decision_due', 'Decision due: ' || a.title,
         coalesce(public.place_name(a.property_id, a.unit_id), 'Owner decision'),
         a.owner_id, o.name, a.property_id, a.unit_id, '/alerts', false
  from public.owner_alerts a join public.owners o on o.id = a.owner_id
  where a.status in ('awaiting', 'question') and a.respond_by between p_from and p_to
  union all
  select w.day, 'freeze', 'Hard freeze: low of ' || round(w.low_f) || '°F',
         'Vacant: ' || public.place_name(u.property_id, u.id),
         p.owner_id, o.name, u.property_id, u.id, '/units/' || u.id, false
  from public.weather_daily w
  cross join public.units u
  join public.properties p on p.id = u.property_id join public.owners o on o.id = p.owner_id
  where w.day between greatest(p_from, public.local_today()) and p_to
    and w.low_f <= coalesce(public.setting('freeze_alert_f')::numeric, 20)
    and u.status in ('vacant', 'turnover', 'listed')
    and not exists (select 1 from public.leases l where l.unit_id = u.id and l.status <> 'ended')
$$;

-- Staff: everything (optionally one owner). Owners: their own. From a week back, p_days ahead.
create or replace function public.heads_up(p_days int default 120, p_owner uuid default null)
returns table (on_date date, kind text, title text, detail text, owner_id uuid, owner_name text,
               property_id uuid, unit_id uuid, href text, staff_only boolean)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_from date := public.local_today() - 7;
  v_to date := public.local_today() + least(greatest(coalesce(p_days, 120), 1), 400);
begin
  if public.is_staff() then
    return query select * from public.heads_up_items(v_from, v_to) h
      where p_owner is null or h.owner_id = p_owner order by 1, 2;
  elsif public.my_owner_id() is not null then
    return query select * from public.heads_up_items(public.local_today(), v_to) h
      where h.owner_id = public.my_owner_id() and not h.staff_only order by 1, 2;
  else
    raise exception 'not allowed';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Daily heads-ups
-- ---------------------------------------------------------------------------
create or replace function public.daily_heads_up()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_today date := public.local_today();
  v_freeze numeric := coalesce(public.setting('freeze_alert_f')::numeric, 20);
  v_cold record;
  r record;
  v_units text;
begin
  perform public.read_weather();

  -- Lease ends in about 90 days (owners on "Everything"; the summary covers the rest).
  for r in
    select l.id, l.end_date, l.rent, o.id as owner_id, o.email, public.place_name(u.property_id, u.id) as place,
           (select string_agg(t.full_name, ', ') from public.lease_tenants lt join public.tenants t on t.id = lt.tenant_id where lt.lease_id = l.id) as tenants
    from public.leases l join public.units u on u.id = l.unit_id join public.properties p on p.id = u.property_id
    join public.owners o on o.id = p.owner_id
    where l.status = 'active' and l.end_date between v_today + 80 and v_today + 90
      and o.email is not null and o.notify_mode = 'all'
  loop
    if public.first_notice('lease90:' || r.id, r.owner_id) then
      perform public.queue_email('owner.heads_up.lease_end', r.email,
        'Heads-up: lease ending ' || to_char(r.end_date, 'FMMonth FMDD') || ' · ' || r.place,
        array[
          'The lease at ' || r.place || coalesce(' (' || r.tenants || ')', '') || ' ends on '
            || to_char(r.end_date, 'FMDay, FMMonth FMDD') || ', ' || (r.end_date - v_today) || ' days from now.',
          'About 60 days out we''ll ask the tenant whether they plan to stay and send you our recommendation on renewal terms and rent (now '
            || to_char(r.rent, 'FM$999,990') || '). If they''re leaving, we''ll start marketing before move-out so the unit sits empty as little as possible.',
          'Nothing needed from you yet.'
        ], '/');
    end if;
  end loop;

  -- Renters insurance: remind tenants 14 days out; tell staff when it lapses with nothing newer on file.
  for r in
    select d.id, d.lease_id, d.expires_on, public.place_name(u.property_id, u.id) as place
    from (select distinct on (x.lease_id) x.id, x.lease_id, x.expires_on from public.documents x
          where x.kind = 'renters_insurance' and x.expires_on is not null order by x.lease_id, x.expires_on desc) d
    join public.leases l on l.id = d.lease_id join public.units u on u.id = l.unit_id
    where l.status <> 'ended' and d.expires_on between v_today - 3 and v_today + 14
  loop
    if r.expires_on >= v_today and public.first_notice('ri14:' || r.id, null) then
      perform public.queue_lease_tenants_email(r.lease_id, 'tenant.renters_insurance',
        'Your renters insurance expires ' || to_char(r.expires_on, 'FMMonth FMDD'),
        array[
          'The renters insurance policy we have on file for ' || r.place || ' expires on ' || to_char(r.expires_on, 'FMDay, FMMonth FMDD') || '.',
          'Your lease requires coverage, so please renew it and upload the new declarations page in the portal (Documents). It only takes a minute.',
          'Already renewed? Just upload the new one and you''re all set.'
        ], '/documents');
    elsif r.expires_on < v_today and public.first_notice('rix:' || r.id, null) then
      perform public.queue_staff_email('staff.renters_insurance_lapsed',
        'Renters insurance lapsed · ' || r.place,
        array['The renters insurance on file for ' || r.place || ' expired on ' || to_char(r.expires_on, 'FMMonth FMDD')
          || ' and no newer policy has been uploaded. The tenant was reminded 14 days before.'],
        '/documents');
    end if;
  end loop;

  -- Vendor insurance: staff, 30 days out.
  for r in
    select v.id, v.name, v.insurance_expires from public.vendors v
    where v.active and v.insurance_expires between v_today and v_today + 30
  loop
    if public.first_notice('vi30:' || r.id || ':' || r.insurance_expires, null) then
      perform public.queue_staff_email('staff.vendor_insurance',
        'Vendor insurance expires ' || to_char(r.insurance_expires, 'FMMon FMDD') || ' · ' || r.name,
        array[r.name || '''s insurance on file expires on ' || to_char(r.insurance_expires, 'FMMonth FMDD')
          || '. Ask for a new certificate before sending them more work.'],
        '/vendors');
    end if;
  end loop;

  -- Deposit statements: staff, 5 days before the 21-day deadline.
  for r in
    select m.id, m.move_out_date, public.place_name(u.property_id, u.id) as place
    from public.move_outs m join public.leases l on l.id = m.lease_id join public.units u on u.id = l.unit_id
    where m.deposit_statement_sent_on is null and m.move_out_date + 21 between v_today and v_today + 5
  loop
    if public.first_notice('dep5:' || r.id, null) then
      perform public.queue_staff_email('staff.deposit_due',
        'Deposit statement due ' || to_char(r.move_out_date + 21, 'FMMon FMDD') || ' · ' || r.place,
        array['The security deposit statement for ' || r.place || ' (moved out ' || to_char(r.move_out_date, 'FMMonth FMDD')
          || ') must go out by ' || to_char(r.move_out_date + 21, 'FMDay, FMMonth FMDD') || ' under Wisconsin law.'],
        '/move-outs');
    end if;
  end loop;

  -- Hard freeze in the next three days while units sit vacant.
  select w.day, w.low_f into v_cold from public.weather_daily w
  where w.day between v_today and v_today + 3 and w.low_f <= v_freeze
  order by w.low_f, w.day limit 1;
  if v_cold.day is not null then
    for r in
      select o.id, o.email, o.notify_mode,
             string_agg(public.place_name(u.property_id, u.id), '; ' order by public.place_name(u.property_id, u.id)) as units, count(*) as n
      from public.units u join public.properties p on p.id = u.property_id join public.owners o on o.id = p.owner_id
      where u.status in ('vacant', 'turnover', 'listed')
        and not exists (select 1 from public.leases l where l.unit_id = u.id and l.status <> 'ended')
      group by o.id
    loop
      if r.email is not null and r.notify_mode in ('all', 'weekly')
         and public.first_notice('freeze:' || r.id || ':' || to_char(v_cold.day, 'IYYY-IW'), r.id) then
        perform public.queue_email('owner.heads_up.freeze', r.email,
          'Hard freeze coming: we''re checking your vacant ' || case when r.n = 1 then 'unit' else 'units' end,
          array[
            'The forecast low is ' || round(v_cold.low_f) || '°F on ' || to_char(v_cold.day, 'FMDay, FMMonth FMDD') || '.',
            'Vacant: ' || r.units || '. Empty units are where pipes freeze.',
            'What we''re doing: confirming the heat is on and set to at least 55°F, opening cabinet doors under sinks on outside walls, and checking on '
              || case when r.n = 1 then 'it' else 'them' end || ' after the cold snap. If anything isn''t working we''ll call you before arranging a repair.',
            'Nothing needed from you.'
          ], '/');
      end if;
    end loop;
    select string_agg(public.place_name(u.property_id, u.id), '; ' order by public.place_name(u.property_id, u.id)) into v_units
    from public.units u
    where u.status in ('vacant', 'turnover', 'listed')
      and not exists (select 1 from public.leases l where l.unit_id = u.id and l.status <> 'ended');
    if v_units is not null and public.first_notice('freeze-staff:' || to_char(v_cold.day, 'IYYY-IW'), null) then
      perform public.queue_staff_email('staff.freeze',
        'Hard freeze ' || to_char(v_cold.day, 'FMDy FMMon FMDD') || ' (' || round(v_cold.low_f) || '°F): check vacant units',
        array[
          'Forecast low ' || round(v_cold.low_f) || '°F on ' || to_char(v_cold.day, 'FMDay, FMMonth FMDD') || '. Owners on "Everything" or "Weekly" were told you''re checking.',
          'Vacant: ' || v_units || '.',
          'Checklist: heat on and at least 55°F; furnace filter and pilot OK; cabinet doors open under sinks on outside walls; outdoor hoses off and spigots shut; a drip on the coldest faucet if pipes run along an outside wall. Check again after the cold snap.'
        ], '/calendar');
    end if;
  end if;
end;
$$;

-- Owners on "Only decisions" don't get the Monday summary; they still hear about their vacancies.
create or replace function public.weekly_vacancy_updates()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_lines text[];
begin
  for r in select o.id, o.email from public.owners o where o.email is not null and o.notify_mode = 'decisions' loop
    v_lines := public.vacancy_lines(r.id);
    if cardinality(v_lines) > 0 and public.first_notice('vacancy:' || r.id || ':' || to_char(public.local_today(), 'IYYY-IW'), r.id) then
      perform public.queue_email('owner.vacancy_update', r.email,
        'Vacancy update · ' || to_char(public.local_today(), 'FMMonth FMDD'),
        array['Here''s how leasing is going this week.'] || v_lines, '/');
    end if;
  end loop;
end;
$$;

revoke execute on function public.fetch_weather() from public, anon, authenticated;
revoke execute on function public.read_weather() from public, anon, authenticated;
revoke execute on function public.track_listing() from public, anon, authenticated;
revoke execute on function public.vacancy_stats(uuid) from public, anon, authenticated;
revoke execute on function public.vacancy_lines(uuid) from public, anon, authenticated;
revoke execute on function public.heads_up_items(date, date) from public, anon, authenticated;
revoke execute on function public.daily_heads_up() from public, anon, authenticated;
revoke execute on function public.weekly_vacancy_updates() from public, anon, authenticated;
revoke execute on function public.vacancy_report(uuid) from public, anon;
revoke execute on function public.heads_up(int, uuid) from public, anon;
grant execute on function public.vacancy_report(uuid) to authenticated;
grant execute on function public.heads_up(int, uuid) to authenticated;
revoke all on public.weather_daily, public.weather_fetches from anon;
revoke insert, update, delete, truncate, references, trigger on public.weather_daily, public.weather_fetches from authenticated;

select cron.schedule('weather-fetch', '5 14 * * *', 'select public.fetch_weather()');
select cron.schedule('heads-up-daily', '20 14 * * *', 'select public.daily_heads_up()');
select cron.schedule('vacancy-updates', '31 13 * * 1', 'select public.weekly_vacancy_updates()');

-- Monday summary: listed units get their activity line; other vacancies as before.

create or replace function public.owner_digest_text(p_owner uuid)
returns text[] language plpgsql stable security definer set search_path = ''
as $$
declare
  o public.owners;
  v_today date := public.local_today();
  v_month date := date_trunc('month', public.local_today())::date;
  v_week date := public.local_today() - 7;
  v_lines text[] := '{}';
  v_expected numeric := 0;
  v_collected numeric := 0;
  v_unpaid text;
  v_text text;
  v_quiet boolean := true;
  v_balance numeric;
  r record;
begin
  select * into o from public.owners where id = p_owner;
  if o.id is null then
    return v_lines;
  end if;

  v_lines := v_lines || ('Hi ' || coalesce(nullif(split_part(trim(o.contact_name), ' ', 1), ''), o.name) || ',');
  v_lines := v_lines || ('Here''s where things stand at your properties as of ' || to_char(v_today, 'FMMonth FMDD') || '.');

  -- Rent this month
  for r in
    select l.id, l.rent, l.grace_days, public.place_name(u.property_id, u.id) as place,
           public.rent_received(l.id, v_month, v_today) as paid
    from public.leases l join public.units u on u.id = l.unit_id join public.properties p on p.id = u.property_id
    where p.owner_id = p_owner and l.status <> 'ended' and l.start_date <= v_month and (l.end_date is null or l.end_date >= v_month)
      and public.rent_tracked(l.id, (v_month - interval '2 months')::date)
  loop
    v_expected := v_expected + r.rent;
    v_collected := v_collected + least(r.paid, r.rent);
    if r.paid < r.rent and extract(day from v_today) > r.grace_days + 1 then
      v_unpaid := coalesce(v_unpaid || '; ', '') || r.place || ' (' || to_char(r.rent - r.paid, 'FM$999,990') || ' owed)';
    end if;
  end loop;
  if v_expected > 0 then
    v_lines := v_lines || ('Rent for ' || to_char(v_month, 'FMMonth') || ': ' || to_char(v_collected, 'FM$999,999,990') || ' of '
      || to_char(v_expected, 'FM$999,999,990') || ' collected.'
      || case when v_unpaid is not null then ' Not yet paid: ' || v_unpaid || '. We''re following up.'
              when v_collected < v_expected then ' The rest isn''t late yet.' else ' Everyone has paid.' end);
  end if;

  -- Waiting on them
  select string_agg(w.title || ' at ' || public.place_name(w.property_id, w.unit_id)
           || coalesce(' (' || to_char(w.bid_amount, 'FM$999,990') || ' bid)', ''), '; ')
    into v_text
  from public.work_orders w join public.properties p on p.id = w.property_id
  where p.owner_id = p_owner and w.status = 'awaiting_approval';
  if v_text is not null then
    v_lines := v_lines || ('Waiting on you: approve or decline ' || v_text || '.');
    v_quiet := false;
  end if;
  select string_agg(a.title || coalesce(' at ' || public.place_name(a.property_id, a.unit_id), '')
           || coalesce(' (' || to_char(a.price, 'FM$999,990') || ')', '')
           || case when a.status = 'question' then ', we''re answering your question' else '' end, '; ' order by a.created_at)
    into v_text
  from public.owner_alerts a
  where a.owner_id = p_owner and a.status in ('awaiting', 'question');
  if v_text is not null then
    v_lines := v_lines || ('Decisions open: ' || v_text || '. Details and buttons are in your portal.');
    v_quiet := false;
  end if;
  select string_agg(a.title, '; ' order by a.created_at) into v_text
  from public.owner_alerts a
  where a.owner_id = p_owner and a.status = 'info' and a.created_at > v_week::timestamptz;
  if v_text is not null then
    v_lines := v_lines || ('Heads-ups this week: ' || v_text || '.');
    v_quiet := false;
  end if;

  -- Repairs this past week
  select string_agg(w.title || ' at ' || public.place_name(w.property_id, w.unit_id), '; ') into v_text
  from public.work_orders w join public.properties p on p.id = w.property_id
  where p.owner_id = p_owner and w.opened_on > v_week;
  if v_text is not null then
    v_lines := v_lines || ('Opened this week: ' || v_text || '.');
    v_quiet := false;
  end if;
  select string_agg(w.title || coalesce(' (' || to_char(w.cost, 'FM$999,990.00') || ')', ''), '; ') into v_text
  from public.work_orders w join public.properties p on p.id = w.property_id
  where p.owner_id = p_owner and w.status = 'closed' and w.closed_on > v_week;
  if v_text is not null then
    v_lines := v_lines || ('Finished this week: ' || v_text || '.');
    v_quiet := false;
  end if;
  select count(*)::text into v_text
  from public.work_orders w join public.properties p on p.id = w.property_id
  where p.owner_id = p_owner and w.status not in ('closed', 'declined');
  if v_text <> '0' then
    v_lines := v_lines || (v_text || ' repair' || case when v_text = '1' then ' is' else 's are' end || ' open in total.');
  end if;

  -- Money sent this past week
  select string_agg(to_char(s.amount, 'FM$999,999,990.00') || ' on ' || to_char(s.txn_date, 'FMMonth FMDD'), '; ') into v_text
  from (select t.txn_date, sum(t.amount) as amount
        from public.transactions t join public.properties p on p.id = t.property_id
        where p.owner_id = p_owner and t.category = 'owner_distribution' and t.txn_date > v_week
        group by t.txn_date) s;
  if v_text is not null then
    v_lines := v_lines || ('We sent you ' || v_text || '.');
    v_quiet := false;
  end if;

  -- Coming up in the next 60 days
  select string_agg(x, '; ' order by d) into v_text from (
    select l.end_date as d, 'lease at ' || public.place_name(u.property_id, u.id) || ' ends ' || to_char(l.end_date, 'FMMonth FMDD') as x
    from public.leases l join public.units u on u.id = l.unit_id join public.properties p on p.id = u.property_id
    where p.owner_id = p_owner and l.status in ('active', 'renewal_out') and l.end_date between v_today and v_today + 60
    union all
    select m.move_out_date, 'move-out at ' || public.place_name(u.property_id, u.id) || ' on ' || to_char(m.move_out_date, 'FMMon FMDD')
    from public.move_outs m join public.leases l on l.id = m.lease_id join public.units u on u.id = l.unit_id
    join public.properties p on p.id = u.property_id
    where p.owner_id = p_owner and m.deposit_statement_sent_on is null and m.move_out_date between v_today - 21 and v_today + 60
  ) c;
  if v_text is not null then
    v_lines := v_lines || ('Coming up: ' || v_text || '.');
    v_quiet := false;
  end if;

  -- Vacancies: listed units with this week's leasing activity, then any not yet listed
  if cardinality(public.vacancy_lines(p_owner)) > 0 then
    v_lines := v_lines || ('Leasing: ' || array_to_string(public.vacancy_lines(p_owner), ' '));
    v_quiet := false;
  end if;
  select string_agg(public.place_name(u.property_id, u.id) || ' (' || u.status::text || ')', '; ')
    into v_text
  from public.units u join public.properties p on p.id = u.property_id
  where p.owner_id = p_owner and u.status in ('vacant', 'turnover')
    and not exists (select 1 from public.leases l where l.unit_id = u.id and l.status <> 'ended');
  if v_text is not null then
    v_lines := v_lines || ('Vacant, not yet listed: ' || v_text || '.');
  end if;

  if v_quiet then
    v_lines := v_lines || 'Quiet week: nothing needs you.'::text;
  end if;

  select coalesce(sum(case when t.kind = 'receipt' then t.amount else -t.amount end), 0) into v_balance
  from public.transactions t join public.properties p on p.id = t.property_id where p.owner_id = p_owner;
  v_lines := v_lines || ('Your trust balance is ' || to_char(v_balance, 'FM$999,999,990.00')
    || ' (reserve target ' || to_char(o.reserve_target, 'FM$999,990') || ').');
  return v_lines;
end;
$$;
