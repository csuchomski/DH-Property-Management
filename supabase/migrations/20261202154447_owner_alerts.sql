-- "Problem, plan, price" owner alerts. For anything non-routine (a failing furnace, a tenant falling
-- behind, a city notice), staff fill in three parts and the owner gets one consistent email:
-- what happened, what we recommend, what it costs. When a decision is needed the owner approves,
-- declines or asks a question in the portal; staff get an email either way.
--
-- status
--   awaiting   needs the owner's decision
--   question   the owner asked something; staff answer (staff_reply) and it goes back to awaiting
--   approved / declined
--   info       a heads-up, no decision needed
--   withdrawn  staff took it back (no longer needed)

create table public.owner_alerts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  owner_id uuid not null references public.owners(id) on delete cascade,
  property_id uuid references public.properties(id) on delete set null,
  unit_id uuid references public.units(id) on delete set null,
  work_order_id uuid references public.work_orders(id) on delete set null,
  topic text not null default 'repair' check (topic in ('repair', 'tenant', 'notice', 'insurance', 'other')),
  title text not null check (length(trim(title)) between 1 and 140),
  problem text not null check (length(trim(problem)) between 1 and 4000),
  plan text not null check (length(trim(plan)) between 1 and 4000),
  price numeric(12, 2) check (price >= 0),
  price_note text check (length(price_note) <= 300),
  needs_decision boolean not null default true,
  respond_by date,
  status text not null default 'awaiting'
    check (status in ('awaiting', 'question', 'approved', 'declined', 'info', 'withdrawn')),
  response_note text check (length(response_note) <= 2000),
  responded_at timestamptz,
  responded_by uuid,
  staff_reply text check (length(staff_reply) <= 4000),
  replied_at timestamptz
);
create index on public.owner_alerts (owner_id, created_at desc);
create index on public.owner_alerts (property_id);
create index on public.owner_alerts (work_order_id);
create index on public.owner_alerts (status);

alter table public.owner_alerts enable row level security;
create policy staff_all on public.owner_alerts for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy owner_read on public.owner_alerts for select to authenticated
  using (owner_id = (select public.my_owner_id()));

create trigger audit_owner_alerts after insert or update or delete on public.owner_alerts
  for each row execute function public.audit_row();

-- Keep the record consistent: the place belongs to the owner, status follows the decision flag,
-- answering a question puts it back to the owner.
create or replace function public.prepare_owner_alert()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  new.title := trim(new.title);
  new.problem := trim(new.problem);
  new.plan := trim(new.plan);
  new.price_note := nullif(trim(coalesce(new.price_note, '')), '');
  new.staff_reply := nullif(trim(coalesce(new.staff_reply, '')), '');
  if new.unit_id is not null then
    new.property_id := coalesce(new.property_id, (select u.property_id from public.units u where u.id = new.unit_id));
    if not exists (select 1 from public.units u where u.id = new.unit_id and u.property_id = new.property_id) then
      raise exception 'that unit isn''t at that property';
    end if;
  end if;
  if new.work_order_id is not null then
    new.property_id := coalesce(new.property_id, (select w.property_id from public.work_orders w where w.id = new.work_order_id));
    if not exists (select 1 from public.work_orders w where w.id = new.work_order_id and w.property_id = new.property_id) then
      raise exception 'that work order isn''t at that property';
    end if;
  end if;
  if new.property_id is not null
     and not coalesce(public.owner_of_property(new.property_id) = new.owner_id, false) then
    raise exception 'that property belongs to a different owner';
  end if;

  if tg_op = 'INSERT' then
    new.status := case when new.needs_decision then 'awaiting' else 'info' end;
    new.response_note := null;
    new.responded_at := null;
    new.responded_by := null;
    new.staff_reply := null;
    new.replied_at := null;
    new.updated_at := now();
    return new;
  end if;

  if row(new.*) is distinct from row(old.*) then
    new.updated_at := now();
  end if;
  -- An answer to the owner's question goes back to them for a decision.
  if new.staff_reply is distinct from old.staff_reply and new.staff_reply is not null then
    new.replied_at := now();
    if old.status = 'question' then
      new.status := 'awaiting';
    end if;
  end if;
  -- Turning "needs a decision" on or off on an open alert.
  if new.needs_decision is distinct from old.needs_decision and old.status in ('awaiting', 'info', 'question') then
    new.status := case when new.needs_decision then 'awaiting' else 'info' end;
  end if;
  return new;
end;
$$;
create trigger owner_alerts_prepare before insert or update on public.owner_alerts
  for each row execute function public.prepare_owner_alert();

-- The three-part body, shared by the first email and any re-send.
create or replace function public.owner_alert_lines(a public.owner_alerts)
returns text[] language sql stable security definer set search_path = ''
as $$
  select array_remove(array[
    case when a.property_id is not null then 'Property: ' || public.place_name(a.property_id, a.unit_id) end,
    'The problem: ' || a.problem,
    'Our plan: ' || a.plan,
    'The price: ' || case
      when a.price is not null then to_char(a.price, 'FM$999,999,990.00') || coalesce(' (' || a.price_note || ')', '')
        || case when a.topic = 'repair' then ', billed to you at cost with no markup.' else '.' end
      else coalesce(a.price_note, 'no cost expected.') end,
    case when a.needs_decision
      then 'We need your decision' || coalesce(' by ' || to_char(a.respond_by, 'FMDay, FMMonth FMDD'), '')
        || '. Approve, decline or ask us a question in your portal. One click is all it takes.'
      else 'No decision needed. We''re telling you so nothing is a surprise.' end
  ], null)
$$;

create or replace function public.alert_owner_alert()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  o public.owners;
  v_place text := case when new.property_id is not null then ' · ' || public.place_name(new.property_id, new.unit_id) else '' end;
  v_who text;
begin
  select * into o from public.owners where id = new.owner_id;

  if tg_op = 'INSERT' then
    -- Non-routine news goes to every owner, whatever their update setting.
    perform public.queue_email('owner.alert', o.email,
      case when new.needs_decision then 'Needs your decision: ' else 'Heads-up: ' end || new.title || v_place,
      public.owner_alert_lines(new), '/alerts');
    return null;
  end if;

  -- Staff answered the owner's question.
  if new.replied_at is distinct from old.replied_at and new.staff_reply is not null and new.status <> 'withdrawn' then
    perform public.queue_email('owner.alert.reply', o.email,
      'Re: ' || new.title || v_place,
      array_remove(array[
        'You asked: ' || coalesce(new.response_note, '(no note)'),
        'Our answer: ' || new.staff_reply
      ] || public.owner_alert_lines(new), null),
      '/alerts');
  end if;

  if new.status is distinct from old.status then
    if new.status in ('approved', 'declined', 'question') then
      v_who := case when public.is_staff() then 'Recorded by staff for ' || o.name else o.name end;
      perform public.queue_staff_email('owner.alert.response',
        case new.status when 'approved' then 'Approved: ' when 'declined' then 'Declined: ' else 'Question: ' end
          || new.title || ' · ' || o.name,
        array_remove(array[
          v_who || case new.status when 'approved' then ' approved ' when 'declined' then ' declined ' else ' asked a question about ' end
            || new.title || v_place || '.',
          case when new.response_note is not null then 'Their note: ' || new.response_note end,
          case when new.status = 'question' then 'Answer it from the Owner alerts page; it goes back to them for a decision.' end
        ], null),
        '/alerts');
    elsif new.status = 'withdrawn' and old.status in ('awaiting', 'question') then
      perform public.queue_email('owner.alert.withdrawn', o.email,
        'No longer needed: ' || new.title || v_place,
        array['You don''t need to decide on ' || new.title || ' any more. We''ve withdrawn the request.']
          || coalesce(array['Why: ' || new.staff_reply], '{}'::text[]),
        '/alerts');
    end if;
  end if;
  return null;
end;
$$;
create trigger owner_alerts_email after insert or update on public.owner_alerts
  for each row execute function public.alert_owner_alert();

-- The owner's answer (or staff recording one the owner gave by phone).
create or replace function public.respond_owner_alert(p_id uuid, p_response text, p_note text default null)
returns public.owner_alerts language plpgsql security definer set search_path = ''
as $$
declare
  a public.owner_alerts;
  v_note text := nullif(left(trim(coalesce(p_note, '')), 2000), '');
begin
  select * into a from public.owner_alerts where id = p_id for update;
  if a.id is null then
    raise exception 'alert not found';
  end if;
  if not (public.is_staff() or coalesce(a.owner_id = public.my_owner_id(), false)) then
    raise exception 'not allowed';
  end if;
  if a.status not in ('awaiting', 'question') then
    raise exception 'this alert isn''t waiting on a decision';
  end if;
  if p_response not in ('approve', 'decline', 'question') then
    raise exception 'unknown response';
  end if;
  if p_response = 'question' and v_note is null then
    raise exception 'type your question';
  end if;

  update public.owner_alerts
     set status = case p_response when 'approve' then 'approved' when 'decline' then 'declined' else 'question' end,
         response_note = v_note,
         responded_at = now(),
         responded_by = auth.uid()
   where id = p_id
  returning * into a;

  -- The same decision settles a linked bid that's waiting on the owner.
  if p_response in ('approve', 'decline') and a.work_order_id is not null then
    update public.work_orders
       set status = case when p_response = 'approve' then 'approved'::public.work_order_status
                         else 'declined'::public.work_order_status end,
           decided_by = auth.uid(), decided_at = now(), decision_note = v_note
     where id = a.work_order_id and status = 'awaiting_approval';
  end if;
  return a;
end;
$$;

revoke execute on function public.prepare_owner_alert() from public, anon, authenticated;
revoke execute on function public.alert_owner_alert() from public, anon, authenticated;
revoke execute on function public.owner_alert_lines(public.owner_alerts) from public, anon, authenticated;
revoke execute on function public.respond_owner_alert(uuid, text, text) from public, anon;
grant execute on function public.respond_owner_alert(uuid, text, text) to authenticated;
revoke truncate, references, trigger on public.owner_alerts from authenticated;
revoke all on public.owner_alerts from anon;

-- Weekly summary: open decisions sit under "Waiting on you". (Body otherwise unchanged.)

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

  -- Vacancies
  select string_agg(public.place_name(u.property_id, u.id)
           || case when u.status = 'listed' then ' (listed' || coalesce(' at ' || to_char(u.asking_rent, 'FM$999,990'), '') || ')' else ' (' || u.status::text || ')' end, '; ')
    into v_text
  from public.units u join public.properties p on p.id = u.property_id
  where p.owner_id = p_owner and u.status in ('vacant', 'turnover', 'listed')
    and not exists (select 1 from public.leases l where l.unit_id = u.id and l.status <> 'ended');
  if v_text is not null then
    v_lines := v_lines || ('Vacant: ' || v_text || '.');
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


-- Staff queue: owner questions and decisions waiting on owners.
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
  from public.owner_alerts a where a.status = 'awaiting';
end;
$$;
