-- dot_counts: one row per colour the tunnel app recognises, with its hex, category and number of dots.
-- Run this in the Supabase dashboard: SQL Editor → New query → paste → Run (after schema.sql).
-- It is safe to run again.
--
-- After that, manage the colours in Table Editor → dot_counts:
--   add a row   → new colour (fill in color + hex + category), the app picks it up within about 10 seconds
--   change hex  → the app detects the new colour
-- The app never changes these rows itself: count goes up automatically (trigger below) for every new dot.

-- The old dot_counts was a view (calculated); it becomes a real table.
do $$
begin
    if exists (select 1 from pg_views where schemaname = 'public' and viewname = 'dot_counts') then
        drop view public.dot_counts;
    end if;
end $$;

create table if not exists public.dot_counts (
    id        bigint generated always as identity primary key,
    color     text not null unique,                              -- e.g. 'blue'; stored in dots.color
    hex       text not null check (hex ~ '^#[0-9A-Fa-f]{6}$'),   -- e.g. '#0040FF'
    category  text,                                              -- free text, for the other project
    count     int  not null default 0
);

-- The three colours the app used until now (only added if they don't exist yet).
-- Fill in the category in the Table Editor.
insert into public.dot_counts (color, hex) values
    ('blue',   '#0040FF'),
    ('pink',   '#FF008A'),
    ('yellow', '#D9B900')
on conflict (color) do nothing;

-- Everyone may read (the tunnel app and the website). Nobody may write via the API:
-- the counts are changed only by the trigger, the colours only in the dashboard.
grant select on public.dot_counts to anon, authenticated;
alter table public.dot_counts enable row level security;
drop policy if exists "everyone can read dot_counts" on public.dot_counts;
create policy "everyone can read dot_counts" on public.dot_counts
    for select to anon, authenticated using (true);

-- dots.color must be one of these colours (replaces the old fixed blue/pink/yellow check).
alter table public.dots drop constraint if exists dots_color_check;
alter table public.dots drop constraint if exists dots_color_fkey;
alter table public.dots add constraint dots_color_fkey
    foreign key (color) references public.dot_counts (color) on update cascade on delete restrict;

-- Count +1 for every new dot, -1 for every deleted dot ("Clear stickers and lines" removes the dots of that session).
-- Runs inside the database, so two dots at the same moment can never overwrite each other's count.
create or replace function public.dots_update_count() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    if tg_op = 'INSERT' then
        update public.dot_counts set count = count + 1 where color = new.color;
    elsif tg_op = 'DELETE' then
        update public.dot_counts set count = greatest(count - 1, 0) where color = old.color;
    end if;
    return null;
end $$;

drop trigger if exists dots_count on public.dots;
create trigger dots_count after insert or delete on public.dots
    for each row execute function public.dots_update_count();

-- Start from the dots that are already in the database.
update public.dot_counts c
    set count = (select count(*) from public.dots d where d.color = c.color)
    where c.id > 0;

-- Realtime: the other project gets an UPDATE event with the colour and its new count for every new dot.
do $$
begin
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'dot_counts') then
        alter publication supabase_realtime add table public.dot_counts;
    end if;
end $$;
