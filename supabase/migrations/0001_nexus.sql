-- NEXUS schema. Run once in the Supabase SQL editor (or `supabase db push`).
-- Every table is a document store: seq (ordering), id, owner, created_at, doc (jsonb).
-- The server and workers use the service-role key, which bypasses RLS. RLS below
-- protects the data if the anon/authenticated keys are ever used against the REST API.

do $$
declare t text;
begin
  foreach t in array array['tasks','runs','events','audits','jobs','usage','workers','sessions','exports'] loop
    execute format('create table if not exists public.%I (
      seq bigint generated always as identity primary key,
      id text not null unique,
      owner text not null,
      created_at timestamptz not null default now(),
      doc jsonb not null default ''{}''::jsonb)', t);
    execute format('create index if not exists %I on public.%I (owner)', t || '_owner', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_own_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (owner = auth.uid()::text)', t || '_own_read', t);
    execute format('drop policy if exists %I on public.%I', t || '_own_write', t);
    execute format('create policy %I on public.%I for all to authenticated using (owner = auth.uid()::text) with check (owner = auth.uid()::text)', t || '_own_write', t);
  end loop;
end $$;

create index if not exists jobs_status on public.jobs ((doc->>'status'));
create index if not exists runs_task on public.runs ((doc->>'task_id'));
create index if not exists events_run on public.events ((doc->>'run_id'));
create index if not exists usage_key on public.usage ((doc->>'day'), (doc->>'provider'));
create index if not exists usage_cache on public.usage ((doc->>'key'));

-- Merge a patch into a document (shallow merge, like the SQLite backend).
create or replace function public.nx_patch(tbl text, rid text, patch jsonb) returns jsonb
language plpgsql security invoker as $$
declare r jsonb;
begin
  if tbl not in ('tasks','runs','events','audits','jobs','usage','workers','sessions','exports') then
    raise exception 'unknown table %', tbl;
  end if;
  execute format('update public.%I set doc = doc || $1 where id = $2 returning to_jsonb(%I.*)', tbl, tbl)
    into r using patch, rid;
  return r;
end $$;

-- Atomically claim the oldest queued job. Safe with several workers.
create or replace function public.nx_claim_job(worker text) returns jsonb
language plpgsql security invoker as $$
declare r jsonb;
begin
  update public.jobs j set doc = j.doc || jsonb_build_object('status','running','worker',worker,'started_at',to_char(now() at time zone 'utc','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
  where j.id = (select id from public.jobs where doc->>'status' = 'queued' order by seq limit 1 for update skip locked)
  returning to_jsonb(j.*) into r;
  return r;
end $$;

-- Only the service role may call these.
revoke all on function public.nx_patch(text,text,jsonb) from public, anon, authenticated;
revoke all on function public.nx_claim_job(text) from public, anon, authenticated;
grant execute on function public.nx_patch(text,text,jsonb) to service_role;
grant execute on function public.nx_claim_job(text) to service_role;
