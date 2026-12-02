-- Run this in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- It is safe to run again: it replaces old rules instead of adding duplicates.
--
-- BEFORE RUNNING: create your own user (Authentication → Users → Add user)
-- and replace YOUR-EMAIL below (one place) with that user's email address.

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

-- Totals per colour, calculated from the rows (no separate counter to keep in sync).
create or replace view public.dot_counts with (security_invoker = on) as
    select color, count(*)::int as count
    from public.dots
    group by color;

-- Let the Data API reach the table and the view.
grant select on public.dots, public.dot_counts to anon, authenticated;
grant insert, delete on public.dots to authenticated;

-- Row Level Security: the rules below decide who may do what.
alter table public.dots enable row level security;

-- Remove all older versions of the rules.
drop policy if exists "anon can insert dots"   on public.dots;
drop policy if exists "anon can read dots"     on public.dots;
drop policy if exists "anon can delete dots"   on public.dots;
drop policy if exists "everyone can read dots" on public.dots;
drop policy if exists "owner can insert dots"  on public.dots;
drop policy if exists "owner can delete dots"  on public.dots;

-- Reading: everyone (the website) and the logged-in tunnel app.
create policy "everyone can read dots" on public.dots
    for select to anon, authenticated using (true);

-- Writing: only your own user. The email is looked up once, here, and its id is put in the rule.
do $$
declare
    owner_email text := 'YOUR-EMAIL';
    owner_id uuid := (select id from auth.users where email = owner_email);
begin
    if owner_id is null then
        raise exception 'No user with email "%". Create it under Authentication → Users first, and fill in the email above.', owner_email;
    end if;
    execute format('create policy "owner can insert dots" on public.dots for insert to authenticated with check (auth.uid() = %L::uuid)', owner_id);
    execute format('create policy "owner can delete dots" on public.dots for delete to authenticated using (auth.uid() = %L::uuid)', owner_id);
end $$;

-- Send an event to subscribers (the other project) for every new dot (and every delete).
do $$
begin
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'dots') then
        alter publication supabase_realtime add table public.dots;
    end if;
end $$;
