-- A trend is an idea seen elsewhere: a post, a sound, a format or a topic worth repeating.
alter table public.ideas add column trend text check (trend in ('post', 'sound', 'format', 'topic'));
