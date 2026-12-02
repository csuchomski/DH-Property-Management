-- Owner updates: event emails with a per-owner setting, a daily check (late rent, statement ready)
-- and a Monday summary. All mail goes through public.queue_email and the existing sender.
--
-- notify_mode
--   all        every update as it happens, plus the Monday summary
--   weekly     decisions, payouts and statements right away; everything else in the Monday summary
--   decisions  decisions, payouts and statements only; no Monday summary
-- Bid approvals and tenant move-out notices (email_alerts migration) go to every owner regardless.

alter table public.owners add column notify_mode text not null default 'all'
  check (notify_mode in ('all', 'weekly', 'decisions'));

-- One row per one-off notice already sent (late rent for a lease and month, a statement, a digest),
-- so the daily and weekly jobs never send the same thing twice.
create table public.owner_notices (
  key text primary key,
  owner_id uuid references public.owners(id) on delete cascade,
  sent_at timestamptz not null default now()
);
create index on public.owner_notices (owner_id);
alter table public.owner_notices enable row level security;
create policy staff_read on public.owner_notices for select to authenticated using ((select public.is_staff()));

-- Today in Wisconsin.
create or replace function public.local_today()
returns date language sql stable set search_path = ''
as $$ select (now() at time zone 'America/Chicago')::date $$;

-- Record a one-off notice; true only the first time for that key.
create or replace function public.first_notice(p_key text, p_owner uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.owner_notices (key, owner_id) values (p_key, p_owner) on conflict (key) do nothing;
  return found;
end;
$$;

-- ---------------------------------------------------------------------------
-- Repairs: opened, scheduled, finished (owners on "all")
-- ---------------------------------------------------------------------------
create or replace function public.alert_owner_work_order()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  o public.owners;
  v_place text;
  v_photos int;
  v_when text := case new.priority::text
    when 'P1' then 'Urgent: a vendor is being dispatched tonight.'
    when 'P2' then 'Timing: within the next business day or two.'
    when 'P3' then 'Timing: batched with the next visit to the building.' end;
begin
  select o2.* into o from public.owners o2 join public.properties p on p.owner_id = o2.id where p.id = new.property_id;
  if o.id is null or o.email is null or o.notify_mode <> 'all' then
    return new;
  end if;
  v_place := public.place_name(new.property_id, new.unit_id);

  if tg_op = 'INSERT' then
    perform public.queue_email('owner.work_order.opened', o.email,
      case when new.is_emergency or new.priority::text = 'P1' then 'Urgent repair at ' else 'New repair at ' end
        || v_place || ' · ' || new.title,
      array_remove(array[
        'A repair was opened at ' || v_place || ': ' || new.title || '.',
        nullif(left(trim(coalesce(new.description, '')), 400), ''),
        v_when,
        'We''ll email you when it''s scheduled and again when it''s done, with the cost. Anything above your '
          || to_char(o.approval_threshold, 'FM$999,990') || ' approval limit comes to you for a decision first.'
      ], null),
      '/work-orders');
  elsif new.status is distinct from old.status and new.status = 'scheduled' then
    perform public.queue_email('owner.work_order.scheduled', o.email,
      'Scheduled: ' || new.title || ' · ' || v_place,
      array_remove(array[
        new.title || ' at ' || v_place || ' is scheduled' || coalesce(' with ' || nullif(trim(new.vendor), ''), '') || '.',
        case when new.bid_amount is not null then 'Quoted at ' || to_char(new.bid_amount, 'FM$999,990.00') || '.' end,
        'We''ll let you know when it''s done.'
      ], null),
      '/work-orders');
  elsif new.status is distinct from old.status and new.status = 'closed' then
    select count(*) into v_photos from public.documents d where d.work_order_id = new.id and d.kind = 'maintenance_photo';
    perform public.queue_email('owner.work_order.closed', o.email,
      'Done: ' || new.title || ' · ' || v_place,
      array_remove(array[
        new.title || ' at ' || v_place || ' is finished' || coalesce(' (' || nullif(trim(new.vendor), '') || ')', '') || '.',
        case when new.cost is not null
          then 'Final cost: ' || to_char(new.cost, 'FM$999,990.00') || ', billed to you at cost with no markup. It will show on your statement.' end,
        case when v_photos > 0 then v_photos || ' photo' || case when v_photos = 1 then ' is' else 's are' end || ' in your portal.' end
      ], null),
      '/work-orders');
  end if;
  return new;
end;
$$;
create trigger work_orders_owner_alert after insert or update of status on public.work_orders
  for each row execute function public.alert_owner_work_order();

-- ---------------------------------------------------------------------------
-- Payouts (every owner)
-- ---------------------------------------------------------------------------
create or replace function public.notify_owner_payout(p_owner uuid, p_date date, p_amount numeric, p_fees numeric)
returns void language plpgsql security definer set search_path = ''
as $$
declare o public.owners;
begin
  select * into o from public.owners where id = p_owner;
  if o.email is null or p_amount <= 0 then
    return;
  end if;
  perform public.queue_email('owner.payout', o.email,
    'We sent you ' || to_char(p_amount, 'FM$999,999,990.00'),
    array_remove(array[
      'We sent you ' || to_char(p_amount, 'FM$999,999,990.00') || ' on ' || to_char(p_date, 'FMMonth FMDD')
        || coalesce(' to your account ending ' || o.ach_last4, '') || '.',
      case when p_fees > 0 then 'Our management fee of ' || to_char(p_fees, 'FM$999,990.00') || ' was taken out first, as it is each month.' end,
      'Bank transfers usually arrive in one to two business days. Every dollar in and out is on your statement.'
    ], null),
    '/statements');
end;
$$;

-- A payout typed into the Ledger by hand also tells the owner (record_owner_payout sends one email itself).
create or replace function public.alert_owner_distribution()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.category = 'owner_distribution' and coalesce(current_setting('dh.bulk_payout', true), '') <> 'on' then
    perform public.notify_owner_payout((select owner_id from public.properties where id = new.property_id), new.txn_date, new.amount, 0);
  end if;
  return null;
end;
$$;
create trigger transactions_owner_payout_alert after insert on public.transactions
  for each row execute function public.alert_owner_distribution();

create or replace function public.record_owner_payout(p_owner uuid, p_date date, p_amount numeric, p_reference text default null)
returns table (fees_moved numeric, paid_out numeric)
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_fees numeric := 0;
  v_pos numeric;
  v_n int;
  v_i int := 0;
  v_left numeric;
  v_share numeric;
  v_ref text := left(nullif(trim(p_reference), ''), 120);
begin
  if not public.is_staff() then
    raise exception 'staff only';
  end if;
  if p_amount is null or p_amount < 0 then
    raise exception 'enter a payout amount of zero or more';
  end if;
  perform set_config('dh.bulk_payout', 'on', true);

  for r in select * from public.owner_trust_position(p_owner, p_date) loop
    if r.fee_due > 0 then
      insert into public.transactions (property_id, txn_date, kind, category, description, payee_payer, reference, amount)
      values (r.property_id, p_date, 'disbursement', 'management_fee',
              'Management fee moved to operating account', 'DH Property Management', v_ref, r.fee_due);
      v_fees := v_fees + r.fee_due;
    end if;
  end loop;

  if p_amount > 0 then
    select coalesce(sum(balance) filter (where balance > 0), 0), count(*) filter (where balance > 0)
      into v_pos, v_n
    from public.owner_trust_position(p_owner, p_date);
    if p_amount > v_pos then
      raise exception 'only $% is in trust for this owner after fees', to_char(v_pos, 'FM999,999,990.00');
    end if;
    v_left := p_amount;
    for r in select * from public.owner_trust_position(p_owner, p_date) where balance > 0 order by balance desc loop
      v_i := v_i + 1;
      v_share := case when v_i = v_n then v_left else least(round(p_amount * r.balance / v_pos, 2), v_left) end;
      if v_share > 0 then
        insert into public.transactions (property_id, txn_date, kind, category, description, payee_payer, reference, amount)
        values (r.property_id, p_date, 'disbursement', 'owner_distribution',
                'Owner distribution', (select name from public.owners where id = p_owner), v_ref, v_share);
        v_left := v_left - v_share;
      end if;
    end loop;
  end if;

  perform set_config('dh.bulk_payout', 'off', true);
  perform public.notify_owner_payout(p_owner, p_date, p_amount, v_fees);
  return query select v_fees, p_amount;
end;
$$;

-- ---------------------------------------------------------------------------
-- Rent status for a lease this month
-- ---------------------------------------------------------------------------
-- Whether rent for a lease is being recorded in the ledger (any rent entry in the last two months).
-- Late-rent emails and the summary's rent line only count leases where it is, so an owner whose
-- rent isn't kept in the portal never gets a false "rent not received".
create or replace function public.rent_tracked(p_lease uuid, p_since date)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.transactions t join public.leases l on l.id = p_lease
    where t.kind = 'receipt' and t.category = 'rent' and t.txn_date >= p_since
      and (t.lease_id = l.id or (t.lease_id is null and t.unit_id = l.unit_id)))
$$;

-- Rent received for a lease in a month (entries tagged with the lease, or untagged rent for its unit).
create or replace function public.rent_received(p_lease uuid, p_from date, p_to date)
returns numeric language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(t.amount), 0)
  from public.transactions t join public.leases l on l.id = p_lease
  where t.kind = 'receipt' and t.category = 'rent' and t.txn_date between p_from and p_to
    and (t.lease_id = l.id or (t.lease_id is null and t.unit_id = l.unit_id))
$$;

-- ---------------------------------------------------------------------------
-- Daily: late rent (owners on "all") and statement ready on the 12th (every owner)
-- ---------------------------------------------------------------------------
create or replace function public.daily_owner_notices()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_today date := public.local_today();
  v_month date := date_trunc('month', public.local_today())::date;
  v_last date := (date_trunc('month', public.local_today()) - interval '1 month')::date;
  r record;
  v_paid numeric;
begin
  -- Late rent: past the lease's grace period with less than the rent received this month.
  for r in
    select l.id, l.rent, l.grace_days, l.unit_id, o.id as owner_id, o.email, o.name,
           public.place_name(u.property_id, u.id) as place,
           (select string_agg(t.full_name, ', ') from public.lease_tenants lt join public.tenants t on t.id = lt.tenant_id where lt.lease_id = l.id) as tenants
    from public.leases l
    join public.units u on u.id = l.unit_id
    join public.properties p on p.id = u.property_id
    join public.owners o on o.id = p.owner_id
    where l.status <> 'ended' and l.start_date <= v_month and (l.end_date is null or l.end_date >= v_month)
      and extract(day from v_today) > l.grace_days + 1
      and o.notify_mode = 'all' and o.email is not null
      and public.rent_tracked(l.id, (v_month - interval '2 months')::date)
  loop
    v_paid := public.rent_received(r.id, v_month, v_today);
    if v_paid < r.rent and public.first_notice('late:' || r.id || ':' || to_char(v_month, 'YYYY-MM'), r.owner_id) then
      perform public.queue_email('owner.rent_late', r.email,
        'Rent not received yet · ' || r.place,
        array_remove(array[
          coalesce(r.tenants, 'The tenant') || ' at ' || r.place || ' hadn''t paid ' || to_char(v_month, 'FMMonth')
            || ' rent as of ' || to_char(v_today, 'FMMonth FMDD') || '.',
          case when v_paid > 0 then to_char(v_paid, 'FM$999,990.00') || ' of ' || to_char(r.rent, 'FM$999,990.00') || ' has come in.'
               else 'Rent of ' || to_char(r.rent, 'FM$999,990.00') || ' was due on the 1st.' end,
          'The ' || r.grace_days || '-day grace period has passed. We''re following up with the tenant and will let you know when it''s paid, or before any formal notice goes out.'
        ], null),
        '/');
    end if;
  end loop;

  -- Statement ready, on the 12th, for owners with activity last month.
  if extract(day from v_today) = 12 then
    for r in
      select distinct o.id, o.email
      from public.owners o join public.properties p on p.owner_id = o.id
      join public.transactions t on t.property_id = p.id
      where o.email is not null and t.txn_date >= v_last and t.txn_date < v_month
    loop
      if public.first_notice('statement:' || r.id || ':' || to_char(v_last, 'YYYY-MM'), r.id) then
        perform public.queue_email('owner.statement', r.email,
          'Your ' || to_char(v_last, 'FMMonth') || ' statement is ready',
          array[
            'Your statement for ' || to_char(v_last, 'FMMonth YYYY') || ' is in the portal: rent collected, every bill paid on your behalf with the invoice, our fee, and what we sent you.',
            'Questions about any line? Reply to this email.'
          ],
          '/statements?month=' || to_char(v_last, 'YYYY-MM'));
      end if;
    end loop;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Monday summary
-- ---------------------------------------------------------------------------
-- The summary's paragraphs for one owner (internal: the jobs call it; people use owner_digest_lines).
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
    select m.move_out_date, 'move-out at ' || public.place_name(u.property_id, u.id) || ' on ' || to_char(m.move_out_date, 'FMMonth FMDD')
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

-- The same, for staff or that owner (the owner page previews it).
create or replace function public.owner_digest_lines(p_owner uuid)
returns text[] language plpgsql stable security definer set search_path = ''
as $$
begin
  if not (public.is_staff() or coalesce(p_owner = public.my_owner_id(), false)) then
    raise exception 'not allowed';
  end if;
  return public.owner_digest_text(p_owner);
end;
$$;

create or replace function public.send_owner_digest(p_owner uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare o public.owners;
begin
  select * into o from public.owners where id = p_owner;
  if o.email is null then
    return false;
  end if;
  perform public.queue_email('owner.weekly', o.email,
    'Your week at a glance · ' || to_char(public.local_today(), 'FMMon FMDD'),
    public.owner_digest_text(p_owner), '/');
  return true;
end;
$$;

-- Monday job: every owner on "all" or "weekly", once per week.
create or replace function public.weekly_owner_digest()
returns void language plpgsql security definer set search_path = ''
as $$
declare r record;
begin
  for r in select id from public.owners where email is not null and notify_mode in ('all', 'weekly') loop
    if public.first_notice('digest:' || r.id || ':' || to_char(public.local_today(), 'IYYY-IW'), r.id) then
      perform public.send_owner_digest(r.id);
    end if;
  end loop;
end;
$$;

-- Staff: send one owner's summary now (e.g. after previewing it).
create or replace function public.send_owner_digest_now(p_owner uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'staff only';
  end if;
  return public.send_owner_digest(p_owner);
end;
$$;

-- Owners choose their own setting.
create or replace function public.set_my_notify_mode(p_mode text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if p_mode not in ('all', 'weekly', 'decisions') then
    raise exception 'unknown setting';
  end if;
  update public.owners set notify_mode = p_mode where id = public.my_owner_id();
  if not found then
    raise exception 'not an owner account';
  end if;
end;
$$;

select cron.schedule('owner-daily-notices', '15 14 * * *', 'select public.daily_owner_notices()');
select cron.schedule('owner-weekly-digest', '30 13 * * 1', 'select public.weekly_owner_digest()');

revoke execute on function public.local_today() from public, anon;
revoke execute on function public.first_notice(text, uuid) from public, anon, authenticated;
revoke execute on function public.alert_owner_work_order() from public, anon, authenticated;
revoke execute on function public.notify_owner_payout(uuid, date, numeric, numeric) from public, anon, authenticated;
revoke execute on function public.alert_owner_distribution() from public, anon, authenticated;
revoke execute on function public.rent_received(uuid, date, date) from public, anon, authenticated;
revoke execute on function public.rent_tracked(uuid, date) from public, anon, authenticated;
revoke execute on function public.daily_owner_notices() from public, anon, authenticated;
revoke execute on function public.send_owner_digest(uuid) from public, anon, authenticated;
revoke execute on function public.weekly_owner_digest() from public, anon, authenticated;
revoke execute on function public.owner_digest_text(uuid) from public, anon, authenticated;
revoke execute on function public.owner_digest_lines(uuid) from public, anon;
revoke execute on function public.send_owner_digest_now(uuid) from public, anon;
revoke execute on function public.set_my_notify_mode(text) from public, anon;
revoke execute on function public.record_owner_payout(uuid, date, numeric, text) from public, anon;
grant execute on function public.owner_digest_lines(uuid) to authenticated;
grant execute on function public.send_owner_digest_now(uuid) to authenticated;
grant execute on function public.set_my_notify_mode(text) to authenticated;
grant execute on function public.record_owner_payout(uuid, date, numeric, text) to authenticated;
