-- Documents beyond leases and repairs, invoices on ledger entries, and unit inspections.
--
-- A document can now belong to (one of) a lease, a work order, a ledger entry (its invoice) or an
-- inspection, which set its property and unit; or directly to a property (optionally a unit), an
-- owner (agreements, W-9s, tax forms) or a vendor (insurance certificates, W-9s; staff only).
--
-- Owners see: files on their properties (inspection files only once that inspection is shared) and
-- files filed to them directly. Owners may upload their own W-9, insurance, rental licenses, lead
-- disclosures, warranties and other files, through owner_can_upload_to() and register_owner_document().
--
-- Storage paths:
--   properties/<property id>/...   owners/<owner id>/...   vendors/<vendor id>/...
--   transactions/<transaction id>/...   inspections/<inspection id>/...

-- ---------------------------------------------------------------------------
-- Inspections
-- ---------------------------------------------------------------------------
create table public.inspections (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  property_id uuid references public.properties(id) on delete cascade,
  kind text not null default 'periodic' check (kind in ('move_in', 'move_out', 'periodic', 'drive_by')),
  inspected_on date not null default public.local_today(),
  inspector text check (length(inspector) <= 120),
  overall text check (overall in ('good', 'fair', 'needs_attention')),
  summary text check (length(summary) <= 4000),
  status text not null default 'draft' check (status in ('draft', 'shared')),
  shared_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index on public.inspections (unit_id, inspected_on desc);
create index on public.inspections (property_id);

create table public.inspection_items (
  id uuid primary key default gen_random_uuid(),
  inspection_id uuid not null references public.inspections(id) on delete cascade,
  sort int not null default 0,
  area text not null check (length(area) between 1 and 80),
  item text not null check (length(item) between 1 and 120),
  condition text check (condition in ('good', 'fair', 'poor', 'na')),
  note text check (length(note) <= 1000)
);
create index on public.inspection_items (inspection_id, sort);

create or replace function public.prepare_inspection()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  new.property_id := (select u.property_id from public.units u where u.id = new.unit_id);
  if new.status = 'shared' and (tg_op = 'INSERT' or old.status is distinct from 'shared') then
    new.shared_at := now();
  elsif new.status = 'draft' then
    new.shared_at := null;
  end if;
  return new;
end;
$$;
create trigger inspections_prepare before insert or update on public.inspections
  for each row execute function public.prepare_inspection();

-- Shared inspection: tell the owner.
create or replace function public.alert_inspection_shared()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  o public.owners;
  v_place text := public.place_name(new.property_id, new.unit_id);
  v_poor int;
begin
  if new.status = 'shared' and old.status is distinct from 'shared' then
    select o2.* into o from public.owners o2 join public.properties p on p.owner_id = o2.id where p.id = new.property_id;
    select count(*) into v_poor from public.inspection_items i where i.inspection_id = new.id and i.condition = 'poor';
    perform public.queue_email('owner.inspection', o.email,
      'Inspection report: ' || v_place || ' · ' || to_char(new.inspected_on, 'FMMon FMDD'),
      array_remove(array[
        'We inspected ' || v_place || ' on ' || to_char(new.inspected_on, 'FMMonth FMDD') || ' ('
          || case new.kind when 'move_in' then 'move-in' when 'move_out' then 'move-out' when 'drive_by' then 'drive-by' else 'routine' end || ' inspection).',
        case new.overall when 'good' then 'Overall: good condition.' when 'fair' then 'Overall: fair, with a few things to watch.'
          when 'needs_attention' then 'Overall: needs attention.' end,
        case when v_poor > 0 then v_poor || ' item' || case when v_poor = 1 then ' needs' else 's need' end || ' work. We''ll send a plan and price for anything above your approval limit.' end,
        nullif(left(trim(coalesce(new.summary, '')), 600), ''),
        'The full report with photos is in your portal.'
      ], null),
      '/inspections/' || new.id);
  end if;
  return null;
end;
$$;
create trigger inspections_shared_alert after update of status on public.inspections
  for each row execute function public.alert_inspection_shared();

create or replace function public.inspection_visible(p_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select public.is_staff() or exists (
    select 1 from public.inspections i
    where i.id = p_id and i.status = 'shared'
      and coalesce(public.owner_of_property(i.property_id) = public.my_owner_id(), false))
$$;

alter table public.inspections enable row level security;
alter table public.inspection_items enable row level security;
create policy staff_all on public.inspections for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy owner_read on public.inspections for select to authenticated
  using (status = 'shared' and coalesce(public.owner_of_property(property_id) = (select public.my_owner_id()), false));
create policy staff_all on public.inspection_items for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy owner_read on public.inspection_items for select to authenticated
  using ((select public.inspection_visible(inspection_id)));
revoke all on public.inspections, public.inspection_items from anon;
revoke truncate, references, trigger on public.inspections, public.inspection_items from authenticated;
create trigger audit_inspections after insert or update or delete on public.inspections
  for each row execute function public.audit_row();

-- ---------------------------------------------------------------------------
-- Documents: new links
-- ---------------------------------------------------------------------------
alter table public.documents
  add column owner_id uuid references public.owners(id) on delete cascade,
  add column transaction_id uuid references public.transactions(id) on delete set null,
  add column vendor_id uuid references public.vendors(id) on delete cascade,
  add column inspection_id uuid references public.inspections(id) on delete cascade;
create index on public.documents (owner_id);
create index on public.documents (transaction_id);
create index on public.documents (vendor_id);
create index on public.documents (inspection_id);

-- Replace the lease-or-work-order-only rules.
do $$
declare r record;
begin
  for r in select conname from pg_constraint
           where conrelid = 'public.documents'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%work_order_id%'
  loop
    execute format('alter table public.documents drop constraint %I', r.conname);
  end loop;
end $$;
alter table public.documents
  add constraint documents_templates_unlinked check (
    kind not in ('move_in_template', 'move_out_template')
    or num_nonnulls(lease_id, work_order_id, transaction_id, inspection_id, property_id, owner_id, vendor_id) = 0),
  add constraint documents_linked check (
    kind in ('move_in_template', 'move_out_template')
    or num_nonnulls(lease_id, work_order_id, transaction_id, inspection_id, property_id, owner_id, vendor_id) > 0),
  add constraint documents_one_parent check (num_nonnulls(lease_id, work_order_id, transaction_id, inspection_id) <= 1),
  add constraint documents_photo_on_request check (kind <> 'maintenance_photo' or work_order_id is not null),
  add constraint documents_photo_on_inspection check (kind <> 'inspection_photo' or inspection_id is not null),
  add constraint documents_invoice_on_entry check (kind <> 'invoice' or transaction_id is not null or work_order_id is not null),
  add constraint documents_vendor_files check ((kind in ('vendor_coi', 'vendor_w9')) = (vendor_id is not null));

-- Property and unit follow whatever the file belongs to; a file filed straight to a property keeps it.
create or replace function public.set_document_location()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.lease_id is not null then
    select u.property_id, u.id into new.property_id, new.unit_id
    from public.leases l join public.units u on u.id = l.unit_id where l.id = new.lease_id;
  elsif new.work_order_id is not null then
    select w.property_id, w.unit_id into new.property_id, new.unit_id from public.work_orders w where w.id = new.work_order_id;
  elsif new.transaction_id is not null then
    select t.property_id, t.unit_id into new.property_id, new.unit_id from public.transactions t where t.id = new.transaction_id;
  elsif new.inspection_id is not null then
    select i.property_id, i.unit_id into new.property_id, new.unit_id from public.inspections i where i.id = new.inspection_id;
  elsif new.unit_id is not null then
    new.property_id := coalesce(new.property_id, (select u.property_id from public.units u where u.id = new.unit_id));
    if not exists (select 1 from public.units u where u.id = new.unit_id and u.property_id = new.property_id) then
      raise exception 'that unit isn''t at that property';
    end if;
  end if;
  if new.vendor_id is not null then
    new.property_id := null;
    new.unit_id := null;
    new.owner_id := null;
  end if;
  return new;
end;
$$;
drop trigger documents_location on public.documents;
create trigger documents_location
  before insert or update of lease_id, work_order_id, transaction_id, inspection_id, property_id, unit_id, vendor_id
  on public.documents for each row execute function public.set_document_location();

-- Owners: their properties' files (inspection files once shared) and files filed to them.
drop policy owner_read on public.documents;
create policy owner_read on public.documents for select to authenticated using (
  kind not in ('vendor_coi', 'vendor_w9')
  and (
    (property_id is not null and coalesce(public.owner_of_property(property_id) = (select public.my_owner_id()), false)
      and (inspection_id is null or (select public.inspection_visible(inspection_id))))
    or (property_id is null and coalesce(owner_id = (select public.my_owner_id()), false))
  )
);

-- ---------------------------------------------------------------------------
-- Owner uploads
-- ---------------------------------------------------------------------------
create or replace function public.owner_can_upload_to(p_path text)
returns boolean language plpgsql stable security definer set search_path = ''
as $$
declare
  v_root text := split_part(p_path, '/', 1);
  v_id text := split_part(p_path, '/', 2);
  v_owner uuid := public.my_owner_id();
begin
  if v_owner is null or split_part(p_path, '/', 3) = '' then
    return false;
  end if;
  if v_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  if v_root = 'owners' then
    return v_id::uuid = v_owner;
  elsif v_root = 'properties' then
    return coalesce(public.owner_of_property(v_id::uuid) = v_owner, false);
  end if;
  return false;
end;
$$;

create or replace function public.register_owner_document(
  p_path text, p_kind public.document_kind, p_title text,
  p_mime text default null, p_size bigint default null, p_expires_on date default null)
returns public.documents language plpgsql security definer set search_path = ''
as $$
declare
  v_doc public.documents;
  v_root text := split_part(p_path, '/', 1);
begin
  if not public.owner_can_upload_to(p_path) then
    raise exception 'you can only add files to your own account or properties';
  end if;
  if p_kind not in ('owner_w9', 'owner_insurance', 'rental_license', 'lead_disclosure', 'warranty', 'other') then
    raise exception 'owners cannot add that kind of document';
  end if;
  if not exists (select 1 from storage.objects o
                 where o.bucket_id = 'documents' and o.name = p_path and o.owner_id = auth.uid()::text) then
    raise exception 'upload the file before registering it';
  end if;
  insert into public.documents (kind, title, storage_path, mime_type, size_bytes, owner_id, property_id, expires_on, uploaded_by, uploaded_by_role)
  values (
    p_kind, left(coalesce(nullif(trim(p_title), ''), 'Untitled'), 200), p_path, left(p_mime, 120), p_size,
    case when v_root = 'owners' then split_part(p_path, '/', 2)::uuid end,
    case when v_root = 'properties' then split_part(p_path, '/', 2)::uuid end,
    case when p_kind in ('owner_insurance', 'rental_license', 'warranty') then p_expires_on end,
    auth.uid(), 'owner'
  ) returning * into v_doc;
  return v_doc;
end;
$$;

drop policy documents_read on storage.objects;
create policy documents_read on storage.objects for select to authenticated
  using (bucket_id = 'documents' and (
    exists (select 1 from public.documents d where d.storage_path = objects.name)
    or (owner_id = (select auth.uid())::text and (public.tenant_can_upload_to(name) or public.owner_can_upload_to(name)))
  ));
create policy documents_owner_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and public.owner_can_upload_to(name));

-- Emails: owner uploads tell staff; agreements, tax forms and notices tell the owner.
create or replace function public.alert_document()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_place text := public.place_name(new.property_id, new.unit_id);
  v_label text := case new.kind
    when 'lease' then 'signed lease' when 'addendum' then 'lease addendum'
    when 'move_in_checklist' then 'move-in checklist' when 'move_out_checklist' then 'move-out checklist'
    when 'renters_insurance' then 'renters insurance' when 'deposit_statement' then 'deposit statement'
    when 'management_agreement' then 'management agreement' when 'owner_w9' then 'W-9'
    when 'owner_insurance' then 'insurance policy' when 'rental_license' then 'rental license'
    when 'lead_disclosure' then 'lead paint disclosure' when 'warranty' then 'warranty'
    when 'tax_form' then 'tax form' when 'notice' then 'notice'
    else 'file' end;
  o public.owners;
begin
  if new.uploaded_by_role = 'tenant' and new.kind <> 'maintenance_photo' then
    perform public.queue_staff_email(
      'document.tenant_upload', 'Tenant upload: ' || v_label || ' · ' || coalesce(v_place, ''),
      array_remove(array[
        'A tenant at ' || coalesce(v_place, 'a property') || ' uploaded their ' || v_label || ': "' || new.title || '".',
        case when new.expires_on is not null then 'Policy ends ' || to_char(new.expires_on, 'FMMonth FMDD, YYYY') || '.' end
      ], null),
      '/documents');
  elsif new.uploaded_by_role = 'owner' then
    select * into o from public.owners where id = coalesce(new.owner_id, public.owner_of_property(new.property_id));
    perform public.queue_staff_email(
      'document.owner_upload', 'Owner upload: ' || v_label || ' · ' || coalesce(o.name, ''),
      array_remove(array[
        coalesce(o.name, 'An owner') || ' uploaded their ' || v_label || coalesce(' for ' || v_place, '') || ': "' || new.title || '".',
        case when new.expires_on is not null then 'Expires ' || to_char(new.expires_on, 'FMMonth FMDD, YYYY') || '.' end
      ], null),
      case when new.owner_id is not null then '/owners/' || new.owner_id else '/properties/' || new.property_id end);
  elsif new.lease_id is not null and new.kind in ('lease', 'addendum', 'deposit_statement') and coalesce(new.uploaded_by_role, 'staff') = 'staff' then
    perform public.queue_lease_tenants_email(
      new.lease_id, 'document.posted', 'Your ' || v_label || ' is in the portal',
      array['We posted your ' || v_label || ' ("' || new.title || '") for ' || coalesce(v_place, 'your home') || '. You can view and download it any time.'],
      '/documents');
  elsif new.kind in ('management_agreement', 'tax_form', 'notice') and coalesce(new.uploaded_by_role, 'staff') = 'staff' then
    select * into o from public.owners where id = coalesce(new.owner_id, public.owner_of_property(new.property_id));
    perform public.queue_email('document.owner_posted', o.email,
      'Your ' || v_label || ' is in the portal',
      array['We posted your ' || v_label || ' ("' || new.title || '")' || coalesce(' for ' || v_place, '') || '. You can view and download it any time.'],
      '/documents');
  end if;
  return new;
end;
$$;

revoke execute on function public.prepare_inspection() from public, anon, authenticated;
revoke execute on function public.alert_inspection_shared() from public, anon, authenticated;
revoke execute on function public.set_document_location() from public, anon, authenticated;
revoke execute on function public.inspection_visible(uuid) from public, anon;
revoke execute on function public.owner_can_upload_to(text) from public, anon;
revoke execute on function public.register_owner_document(text, public.document_kind, text, text, bigint, date) from public, anon;
grant execute on function public.inspection_visible(uuid) to authenticated;
grant execute on function public.owner_can_upload_to(text) to authenticated;
grant execute on function public.register_owner_document(text, public.document_kind, text, text, bigint, date) to authenticated;
