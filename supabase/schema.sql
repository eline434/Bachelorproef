-- Run this once in the Supabase dashboard: SQL Editor → New query → paste → Run.

-- One row per confirmed sticker. The other project listens to INSERTs on this table.
create table if not exists public.dots (
    id          bigint generated always as identity primary key,
    created_at  timestamptz not null default now(),
    session_id  uuid        not null,          -- one id per page load of tunnel.html
    sticker_id  int         not null,          -- the sticker's id inside that session
    color       text        not null check (color in ('blue', 'pink', 'yellow')),
    x           real        not null,          -- wall coordinates, 0..1
    y           real        not null
);

-- Row Level Security: the browser uses the public anon key, so only allow what it needs.
alter table public.dots enable row level security;

drop policy if exists "anon can insert dots" on public.dots;
create policy "anon can insert dots" on public.dots
    for insert to anon with check (true);

drop policy if exists "anon can read dots" on public.dots;
create policy "anon can read dots" on public.dots
    for select to anon using (true);

-- Needed for "Clear stickers and lines", which empties the table.
-- Note: anyone with the page (anon key) can then clear the table. Fine for a prototype.
drop policy if exists "anon can delete dots" on public.dots;
create policy "anon can delete dots" on public.dots
    for delete to anon using (true);

-- Totals per colour, calculated from the rows (no separate counter to keep in sync).
create or replace view public.dot_counts with (security_invoker = on) as
    select color, count(*)::int as count
    from public.dots
    group by color;

-- Send an event to subscribers (the other project) for every new dot (and every delete).
-- Wrapped in a check so this whole file can be run again without errors.
do $$
begin
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'dots') then
        alter publication supabase_realtime add table public.dots;
    end if;
end $$;
