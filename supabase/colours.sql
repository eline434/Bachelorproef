-- Colours that the tunnel app recognises.
-- Run this in the Supabase dashboard: SQL Editor → New query → paste → Run (after schema.sql).
-- It is safe to run again.
--
-- After that, manage the colours in Table Editor → colours:
--   add a row      → new colour, the app picks it up within about 10 seconds
--   change hex     → the app detects the new colour
--   active = false → the app stops detecting it (use this instead of deleting a colour that has dots)

create table if not exists public.colours (
    id          bigint generated always as identity primary key,
    name        text not null unique,                                      -- e.g. 'blue'; stored in dots.color
    hex         text not null check (hex ~ '^#[0-9A-Fa-f]{6}$'),           -- e.g. '#0040FF'
    category    text,                                                      -- free text, for the other project
    tolerance   real not null default 25   check (tolerance > 0 and tolerance <= 180),  -- hue deviation in degrees
    min_bright  real not null default 0.35 check (min_bright >= 0 and min_bright <= 1), -- ignore darker pixels
    active      boolean not null default true,
    sort_order  int not null default 0,                                    -- order in the app and in dot_counts
    created_at  timestamptz not null default now()
);

-- The three colours the app used until now (only added if they don't exist yet).
insert into public.colours (name, hex, tolerance, min_bright, sort_order) values
    ('blue',   '#0040FF', 30, 0.25, 1),
    ('pink',   '#FF008A', 23, 0.45, 2),
    ('yellow', '#D9B900', 23, 0.45, 3)
on conflict (name) do nothing;

-- Everyone may read the colours (the tunnel app and the website).
-- There are no write rules on purpose: change colours in the dashboard, which is not limited by these rules.
grant select on public.colours to anon, authenticated;
alter table public.colours enable row level security;
drop policy if exists "everyone can read colours" on public.colours;
create policy "everyone can read colours" on public.colours
    for select to anon, authenticated using (true);

-- dots.color must be one of the colours (replaces the old fixed blue/pink/yellow check).
-- Renaming a colour also renames it in all its dots.
alter table public.dots drop constraint if exists dots_color_check;
alter table public.dots drop constraint if exists dots_color_fkey;
alter table public.dots add constraint dots_color_fkey
    foreign key (color) references public.colours (name) on update cascade on delete restrict;

-- dot_counts: every active colour with its name, hex and category, also when it has 0 dots.
drop view if exists public.dot_counts;
create view public.dot_counts with (security_invoker = on) as
    select c.name, c.hex, c.category, count(d.id)::int as count
    from public.colours c
    left join public.dots d on d.color = c.name
    where c.active
    group by c.id, c.name, c.hex, c.category, c.sort_order
    order by c.sort_order, c.name;
grant select on public.dot_counts to anon, authenticated;

-- Realtime events for colour changes (for the other project, if it wants to listen).
do $$
begin
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'colours') then
        alter publication supabase_realtime add table public.colours;
    end if;
end $$;
