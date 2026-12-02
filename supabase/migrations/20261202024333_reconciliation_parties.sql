-- Each saved reconciliation keeps the amount held for every party on that date
-- (owners for the rent account, tenants for the deposit account), as REEB 18 requires.
alter table public.trust_reconciliations add column parties jsonb not null default '[]'::jsonb
  check (jsonb_typeof(parties) = 'array' and pg_column_size(parties) < 200000);
