-- Portal messages. Owners and tenants write to staff (and staff to them) in threads kept with the
-- property, unit or work order they're about. Every new message emails the other side. Owners and
-- tenants only write through start_thread() / post_message(); staff see everything.

create table public.message_threads (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  subject text not null check (length(trim(subject)) between 1 and 140),
  -- Who the conversation is with: exactly one owner or one tenant.
  owner_id uuid references public.owners(id) on delete cascade,
  tenant_id uuid references public.tenants(id) on delete cascade,
  party_name text not null default '',
  property_id uuid references public.properties(id) on delete set null,
  unit_id uuid references public.units(id) on delete set null,
  work_order_id uuid references public.work_orders(id) on delete set null,
  place text,
  status text not null default 'open' check (status in ('open', 'closed')),
  last_message_at timestamptz not null default now(),
  last_preview text not null default '',
  last_from_staff boolean not null default false,
  last_read_staff_at timestamptz,
  last_read_party_at timestamptz,
  check ((owner_id is null) <> (tenant_id is null))
);
create index on public.message_threads (owner_id, last_message_at desc);
create index on public.message_threads (tenant_id, last_message_at desc);
create index on public.message_threads (property_id);
create index on public.message_threads (unit_id);
create index on public.message_threads (work_order_id);
create index on public.message_threads (last_message_at desc);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.message_threads(id) on delete cascade,
  created_at timestamptz not null default now(),
  author uuid default auth.uid(),
  author_name text not null default '',
  from_staff boolean not null default false,
  body text not null check (length(trim(body)) between 1 and 5000)
);
create index on public.messages (thread_id, created_at);

-- Is this thread the signed-in owner's or tenant's?
create or replace function public.my_thread(p_thread uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.message_threads t
    where t.id = p_thread
      and (coalesce(t.owner_id = public.my_owner_id(), false) or coalesce(t.tenant_id = public.my_tenant_id(), false))
  )
$$;

alter table public.message_threads enable row level security;
alter table public.messages enable row level security;
create policy staff_all on public.message_threads for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy party_read on public.message_threads for select to authenticated
  using (owner_id = (select public.my_owner_id()) or tenant_id = (select public.my_tenant_id()));
create policy staff_all on public.messages for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy party_read on public.messages for select to authenticated
  using ((select public.my_thread(thread_id)));
revoke all on public.message_threads, public.messages from anon;
revoke truncate, references, trigger on public.message_threads, public.messages from authenticated;

-- Thread: who it's with and where, filled in from the ids.
create or replace function public.prepare_message_thread()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  new.subject := trim(new.subject);
  if new.work_order_id is not null then
    select coalesce(new.property_id, w.property_id), coalesce(new.unit_id, w.unit_id)
      into new.property_id, new.unit_id from public.work_orders w where w.id = new.work_order_id;
  end if;
  if new.unit_id is not null then
    new.property_id := coalesce(new.property_id, (select u.property_id from public.units u where u.id = new.unit_id));
  end if;
  if new.owner_id is not null then
    new.party_name := coalesce((select o.name from public.owners o where o.id = new.owner_id), '');
    if new.property_id is not null and not coalesce(public.owner_of_property(new.property_id) = new.owner_id, false) then
      raise exception 'that property belongs to a different owner';
    end if;
  else
    new.party_name := coalesce((select t.full_name from public.tenants t where t.id = new.tenant_id), '');
  end if;
  new.place := case when new.property_id is not null then public.place_name(new.property_id, new.unit_id) end
    || coalesce(' · WO ' || (select w.number from public.work_orders w where w.id = new.work_order_id), '');
  return new;
end;
$$;
create trigger message_threads_prepare before insert or update of owner_id, tenant_id, property_id, unit_id, work_order_id, subject
  on public.message_threads for each row execute function public.prepare_message_thread();

-- Message: who wrote it, then bump the thread and email the other side.
create or replace function public.prepare_message()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare t public.message_threads;
begin
  select * into t from public.message_threads where id = new.thread_id;
  new.body := trim(new.body);
  new.author := auth.uid();
  new.from_staff := public.is_staff();
  new.created_at := now();
  new.author_name := case
    when new.from_staff then coalesce(nullif(split_part(trim((select p.full_name from public.profiles p where p.id = auth.uid())), ' ', 1), ''), 'DH Property Management')
    else t.party_name end;
  return new;
end;
$$;
create trigger messages_prepare before insert on public.messages
  for each row execute function public.prepare_message();

create or replace function public.after_message()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  t public.message_threads;
  v_to text;
  v_paras text[];
begin
  update public.message_threads
     set last_message_at = new.created_at,
         last_preview = left(regexp_replace(new.body, '\s+', ' ', 'g'), 160),
         last_from_staff = new.from_staff,
         status = 'open',
         last_read_staff_at = case when new.from_staff then new.created_at else last_read_staff_at end,
         last_read_party_at = case when new.from_staff then last_read_party_at else new.created_at end
   where id = new.thread_id
  returning * into t;

  select array_agg(p) into v_paras
  from unnest(regexp_split_to_array(new.body, E'\\n\\s*\\n')) p where trim(p) <> '';

  if new.from_staff then
    v_to := case when t.owner_id is not null then (select o.email from public.owners o where o.id = t.owner_id)
                 else (select te.email from public.tenants te where te.id = t.tenant_id) end;
    perform public.queue_email('message.to_party', v_to,
      'New message: ' || t.subject,
      array[new.author_name || ' at DH Property Management wrote' || coalesce(' about ' || t.place, '') || ':']
        || v_paras
        || 'Reply in your portal so the conversation stays with your records.'::text,
      '/messages?t=' || t.id);
  else
    perform public.queue_staff_email('message.to_staff',
      'Message from ' || t.party_name || ': ' || t.subject,
      array[t.party_name || case when t.owner_id is not null then ' (owner)' else ' (tenant)' end
              || coalesce(' about ' || t.place, '') || ' wrote:']
        || v_paras,
      '/messages?t=' || t.id);
  end if;
  return null;
end;
$$;
create trigger messages_after after insert on public.messages
  for each row execute function public.after_message();

-- Start a conversation. Owners and tenants write to staff; staff name the owner or tenant.
create or replace function public.start_thread(
  p_subject text, p_body text,
  p_property uuid default null, p_unit uuid default null, p_work_order uuid default null,
  p_owner uuid default null, p_tenant uuid default null)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid;
  v_tenant uuid;
  v_unit uuid := p_unit;
  v_id uuid;
begin
  if public.is_staff() then
    if (p_owner is null) = (p_tenant is null) then
      raise exception 'choose an owner or a tenant';
    end if;
    v_owner := p_owner;
    v_tenant := p_tenant;
  elsif public.my_owner_id() is not null then
    v_owner := public.my_owner_id();
    if p_work_order is not null and not exists (select 1 from public.work_orders w
        where w.id = p_work_order and coalesce(public.owner_of_property(w.property_id) = v_owner, false)) then
      raise exception 'not allowed';
    end if;
    if p_unit is not null and not exists (select 1 from public.units u
        where u.id = p_unit and coalesce(public.owner_of_property(u.property_id) = v_owner, false)) then
      raise exception 'not allowed';
    end if;
  elsif public.my_tenant_id() is not null then
    v_tenant := public.my_tenant_id();
    if p_work_order is not null and p_work_order not in (select public.my_work_order_ids()) then
      raise exception 'not allowed';
    end if;
    if v_unit is not null and v_unit not in (select public.my_unit_ids()) then
      raise exception 'not allowed';
    end if;
    -- Tenants write about their home unless they say otherwise.
    if v_unit is null and p_work_order is null then
      select l.unit_id into v_unit from public.leases l where l.id in (select public.my_current_lease_ids())
        order by l.start_date desc limit 1;
    end if;
  else
    raise exception 'not allowed';
  end if;
  if not public.is_staff() then
    perform public.message_rate_check();
  end if;

  insert into public.message_threads (subject, owner_id, tenant_id, property_id, unit_id, work_order_id)
  values (left(trim(p_subject), 140), v_owner, v_tenant,
          case when v_tenant is null then p_property end, v_unit, p_work_order)
  returning id into v_id;
  insert into public.messages (thread_id, body) values (v_id, left(trim(coalesce(p_body, '')), 5000));
  return v_id;
end;
$$;

-- Owners and tenants: at most 20 messages an hour.
create or replace function public.message_rate_check()
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if (select count(*) from public.messages m where m.author = auth.uid() and m.created_at > now() - interval '1 hour') >= 20 then
    raise exception 'That''s a lot of messages in an hour. Please call us if it''s urgent.';
  end if;
end;
$$;

create or replace function public.post_message(p_thread uuid, p_body text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  if not (public.is_staff() or public.my_thread(p_thread)) then
    raise exception 'not allowed';
  end if;
  if not public.is_staff() then
    perform public.message_rate_check();
  end if;
  insert into public.messages (thread_id, body) values (p_thread, left(trim(coalesce(p_body, '')), 5000))
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.mark_thread_read(p_thread uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if public.is_staff() then
    update public.message_threads set last_read_staff_at = now() where id = p_thread;
  elsif public.my_thread(p_thread) then
    update public.message_threads set last_read_party_at = now() where id = p_thread;
  else
    raise exception 'not allowed';
  end if;
end;
$$;

-- Unread conversations for the signed-in user (the menu badge).
create or replace function public.unread_threads()
returns int language sql stable security definer set search_path = ''
as $$
  select count(*)::int from public.message_threads t
  where case
    when public.is_staff() then not t.last_from_staff and t.status = 'open'
      and t.last_message_at > coalesce(t.last_read_staff_at, '-infinity'::timestamptz)
    else (coalesce(t.owner_id = public.my_owner_id(), false) or coalesce(t.tenant_id = public.my_tenant_id(), false))
      and t.last_from_staff and t.last_message_at > coalesce(t.last_read_party_at, '-infinity'::timestamptz)
  end
$$;

revoke execute on function public.prepare_message_thread() from public, anon, authenticated;
revoke execute on function public.prepare_message() from public, anon, authenticated;
revoke execute on function public.after_message() from public, anon, authenticated;
revoke execute on function public.message_rate_check() from public, anon, authenticated;
revoke execute on function public.my_thread(uuid) from public, anon;
revoke execute on function public.start_thread(text, text, uuid, uuid, uuid, uuid, uuid) from public, anon;
revoke execute on function public.post_message(uuid, text) from public, anon;
revoke execute on function public.mark_thread_read(uuid) from public, anon;
revoke execute on function public.unread_threads() from public, anon;
grant execute on function public.my_thread(uuid) to authenticated;
grant execute on function public.start_thread(text, text, uuid, uuid, uuid, uuid, uuid) to authenticated;
grant execute on function public.post_message(uuid, text) to authenticated;
grant execute on function public.mark_thread_read(uuid) to authenticated;
grant execute on function public.unread_threads() to authenticated;

-- When an owner's or tenant's message first went unanswered (null if the last word is ours).
create or replace function public.thread_waiting_since(p_thread uuid)
returns timestamptz language sql stable security definer set search_path = ''
as $$
  select min(m.created_at) from public.messages m
  where m.thread_id = p_thread and not m.from_staff
    and m.created_at > coalesce((select max(s.created_at) from public.messages s where s.thread_id = p_thread and s.from_staff), '-infinity'::timestamptz)
$$;
revoke execute on function public.thread_waiting_since(uuid) from public, anon, authenticated;

-- Today: unanswered messages.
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
  where m.deposit_statement_sent_on is null and m.move_out_date <= public.local_today() + 7
  union all
  -- Owner asked a question about an alert: answer within a day
  select 'alert_question', a.id, a.title,
         (select o.name from public.owners o where o.id = a.owner_id) || coalesce(' · ' || public.place_name(a.property_id, a.unit_id), ''),
         '/alerts', a.responded_at, a.responded_at + interval '24 hours'
  from public.owner_alerts a where a.status = 'question'
  union all
  -- Alert waiting on the owner's decision: nudge after 2 days, or by their respond-by date
  select 'alert_decision', a.id, a.title,
         (select o.name from public.owners o where o.id = a.owner_id) || coalesce(' · ' || public.place_name(a.property_id, a.unit_id), '')
           || coalesce(' · ' || to_char(a.price, 'FM$999,990'), ''),
         '/alerts', a.updated_at,
         least(a.updated_at + interval '48 hours',
               coalesce((a.respond_by + 1)::timestamp at time zone 'America/Chicago', 'infinity'::timestamptz))
  from public.owner_alerts a where a.status = 'awaiting'
  union all
  -- Messages from owners and tenants we haven't answered: reply the same business day (8 hours)
  select 'message', t.id, t.subject,
         t.party_name || case when t.owner_id is not null then ' (owner)' else ' (tenant)' end || coalesce(' · ' || t.place, ''),
         '/messages?t=' || t.id, w.since, w.since + interval '8 hours'
  from public.message_threads t
  cross join lateral (select public.thread_waiting_since(t.id) as since) w
  where t.status = 'open' and not t.last_from_staff and w.since is not null;
end;
$$;


-- Response numbers now include messages (first reply target: 8 hours).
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
  ), msg as (
    -- Each owner or tenant message that opened an unanswered stretch, and our first reply after it.
    select s.created_at, t.status,
           (select min(x.created_at) from public.messages x where x.thread_id = s.thread_id and x.from_staff and x.created_at > s.created_at) as answered
    from (select m.thread_id, m.created_at, m.from_staff,
                 lag(m.from_staff) over (partition by m.thread_id order by m.created_at) as prev_staff
          from public.messages m) s
    join public.message_threads t on t.id = s.thread_id
    where not s.from_staff and coalesce(s.prev_staff, true) and s.created_at > now() - make_interval(days => p_days)
  ), msgs as (
    -- A conversation closed without a reply ("no reply needed") doesn't count either way.
    select extract(epoch from (msg.answered - msg.created_at)) / 60 as mins, 8 * 60 as target, msg.answered
    from msg where msg.answered is not null or msg.status = 'open'
  )
  select 'maintenance'::text, count(wo.acknowledged_at)::int,
         round((percentile_cont(0.5) within group (order by wo.mins))::numeric, 0),
         count(*) filter (where wo.mins <= wo.target)::int, count(*) filter (where wo.acknowledged_at is null)::int
  from wo
  union all
  select 'leads', count(leads.responded_at)::int,
         round((percentile_cont(0.5) within group (order by leads.mins))::numeric, 0),
         count(*) filter (where leads.mins <= leads.target)::int, count(*) filter (where leads.responded_at is null)::int
  from leads
  union all
  select 'messages', count(msgs.answered)::int,
         round((percentile_cont(0.5) within group (order by msgs.mins))::numeric, 0),
         count(*) filter (where msgs.mins <= msgs.target)::int, count(*) filter (where msgs.answered is null)::int
  from msgs;
end;
$$;
