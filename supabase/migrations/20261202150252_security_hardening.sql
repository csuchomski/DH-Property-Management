-- Security hardening after the December review.
--  1. An audit log of every change to money and ownership records, readable by staff, editable by no one.
--  2. Narrower table permissions: signed-out visitors can only submit the two public forms; nobody can
--     TRUNCATE or alter tables through the API; future tables and functions start closed to the public.
--  3. Blank checklist templates are visible only to linked accounts (tenant, owner, staff).
--  4. The Supabase helper rls_auto_enable() can't be called through the API.
--  5. Rate limits on the public quote and rental application forms.

-- 1. Audit log ---------------------------------------------------------------
create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor uuid,
  actor_email text,
  table_name text not null,
  row_id text,
  action text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  old_row jsonb,
  new_row jsonb
);
create index on public.audit_log (table_name, at desc);
create index on public.audit_log (row_id);
alter table public.audit_log enable row level security;
create policy staff_read on public.audit_log for select to authenticated using ((select public.is_staff()));
revoke all on public.audit_log from anon, authenticated;
grant select on public.audit_log to authenticated;

create or replace function public.audit_row()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_old jsonb;
  v_new jsonb;
begin
  if tg_op <> 'INSERT' then v_old := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then v_new := to_jsonb(new); end if;
  if tg_op = 'UPDATE' and v_old = v_new then
    return null;
  end if;
  insert into public.audit_log (actor, actor_email, table_name, row_id, action, old_row, new_row)
  values (auth.uid(), (select p.email from public.profiles p where p.id = auth.uid()), tg_table_name,
          coalesce(v_new ->> 'id', v_old ->> 'id', v_new ->> 'key', v_old ->> 'key'), tg_op, v_old, v_new);
  return null;
end;
$$;
revoke execute on function public.audit_row() from public, anon, authenticated;

create trigger audit_transactions after insert or update or delete on public.transactions
  for each row execute function public.audit_row();
create trigger audit_trust_reconciliations after insert or update or delete on public.trust_reconciliations
  for each row execute function public.audit_row();
create trigger audit_owners after insert or update or delete on public.owners
  for each row execute function public.audit_row();
create trigger audit_properties after insert or update or delete on public.properties
  for each row execute function public.audit_row();
create trigger audit_leases after insert or update or delete on public.leases
  for each row execute function public.audit_row();
create trigger audit_profiles after insert or update or delete on public.profiles
  for each row execute function public.audit_row();
create trigger audit_app_settings after insert or update or delete on public.app_settings
  for each row execute function public.audit_row();

-- 2. Narrower permissions ------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
grant insert on public.quote_requests, public.rental_applications to anon;
revoke truncate, references, trigger on all tables in schema public from authenticated;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke truncate, references, trigger on tables from authenticated;
alter default privileges in schema public revoke execute on functions from public, anon;

-- 3. Templates only for linked accounts -----------------------------------------
drop policy templates_read on public.documents;
create policy templates_read on public.documents for select to authenticated using (
  kind in ('move_in_template', 'move_out_template')
  and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role is not null)
);

-- 4. Supabase's rls_auto_enable() helper: not callable through the API -----------
do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    execute 'revoke execute on function public.rls_auto_enable() from public, anon, authenticated';
  end if;
end;
$$;

-- 5. Rate limits on the public forms ----------------------------------------------
-- Each submission records a one-way hash of the sender's connection (never the address itself).
-- More than 5 in an hour from one connection, or 40 in an hour from everyone, is refused.
alter table public.quote_requests add column client_hash text;
alter table public.rental_applications add column client_hash text;

create or replace function public.limit_public_submissions()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_headers json := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json;
  v_ip text := trim(split_part(coalesce(v_headers ->> 'x-forwarded-for', v_headers ->> 'x-real-ip', ''), ',', 1));
  v_hash text := md5('dh-forms:' || v_ip);
  v_mine int;
  v_all int;
begin
  if public.is_staff() then
    return new;
  end if;
  new.client_hash := v_hash;
  execute format('select count(*) filter (where client_hash = $1), count(*) from public.%I where created_at > now() - interval ''1 hour''', tg_table_name)
    into v_mine, v_all using v_hash;
  if v_mine >= 5 then
    raise exception 'Too many submissions from this connection in the last hour. Please call us instead.'
      using errcode = 'check_violation';
  end if;
  if v_all >= 40 then
    raise exception 'We''re getting an unusual number of requests right now. Please call us instead.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke execute on function public.limit_public_submissions() from public, anon, authenticated;
create trigger quote_requests_rate_limit before insert on public.quote_requests
  for each row execute function public.limit_public_submissions();
create trigger rental_applications_rate_limit before insert on public.rental_applications
  for each row execute function public.limit_public_submissions();
