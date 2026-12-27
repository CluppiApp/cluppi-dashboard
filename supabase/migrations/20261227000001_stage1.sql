-- Stage 1: accounts, posts, replies, ideas, files, attachments, manual metrics.
-- Every row belongs to a user and is visible to that user only.

create table public.accounts (
  id text primary key,
  platform text not null check (platform in ('threads', 'instagram', 'tiktok', 'x', 'linkedin', 'snapchat')),
  handle text not null,
  lang text not null,
  sort int not null
);

insert into public.accounts (id, platform, handle, lang, sort) values
  ('threads_personal', 'threads', '@blind_designer_', 'UA', 1),
  ('threads_cluppi', 'threads', '@cluppi.app', 'EN', 2),
  ('instagram_cluppi', 'instagram', 'cluppi.app', 'EN', 3),
  ('instagram_personal', 'instagram', '@blind_designer_', 'EN', 4),
  ('tiktok_personal', 'tiktok', '@blind_designer_', 'EN', 5),
  ('x_personal', 'x', '@EvgeniyZub57189', 'EN', 6),
  ('linkedin_personal', 'linkedin', 'LinkedIn', 'EN', 7),
  ('snapchat', 'snapchat', 'Snapchat', 'EN', 8);

create table public.posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  account_id text not null references public.accounts,
  -- Day and time as on a clock in Kyiv. No time: time_note says why ("раньше", "актуальное").
  date date not null,
  time time,
  time_note text not null default '',
  kind text not null default 'light' check (kind in ('about_cluppi', 'light', 'topic_only')),
  format text not null default 'text' check (format in ('text', 'photo', 'carousel', 'reel', 'story')),
  text text not null default '',
  media_note text not null default '',
  hint text not null default '',
  -- 'scheduled' alone must never make anything go out: an imported or hand-set
  -- 'scheduled' means "scheduled in the social network itself". Stage 3 needs its own
  -- column, filled only by the owner's press on «Запланировать».
  status text not null default 'planned' check (status in
    ('idea', 'planned', 'needs_media', 'ready', 'scheduled', 'published', 'waiting_app_review', 'failed')),
  published_url text check (published_url ~* '^https?://'),
  published_at timestamptz,
  seed_key text,
  created_at timestamptz not null default now(),
  unique (user_id, id),
  unique (user_id, seed_key)
);
create index posts_by_day on public.posts (user_id, date, time);

create table public.replies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  post_id uuid not null,
  position int not null default 0,
  label text not null default '',
  text text not null default '',
  unique (user_id, id),
  foreign key (user_id, post_id) references public.posts (user_id, id) on delete cascade
);
create index replies_by_post on public.replies (user_id, post_id, position);

create table public.ideas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  title text not null default '',
  account_id text references public.accounts,
  format text not null default 'idea',
  note text not null default '',
  ref_url text check (ref_url ~* '^https?://'),
  -- The post this idea became.
  post_id uuid references public.posts on delete set null,
  seed_key text,
  created_at timestamptz not null default now(),
  unique (user_id, id),
  unique (user_id, seed_key)
);

create table public.files (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  path text not null unique,
  name text not null,
  mime text not null default '',
  size bigint not null default 0,
  created_at timestamptz not null default now(),
  unique (user_id, id)
);

-- A file sits on a post, on one reply of its chain, or on an idea.
create table public.attachments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  file_id uuid not null,
  post_id uuid,
  reply_id uuid,
  idea_id uuid,
  position int not null default 0,
  check (num_nonnulls(post_id, reply_id, idea_id) = 1),
  unique (post_id, file_id),
  unique (reply_id, file_id),
  unique (idea_id, file_id),
  foreign key (user_id, file_id) references public.files (user_id, id) on delete cascade,
  foreign key (user_id, post_id) references public.posts (user_id, id) on delete cascade,
  foreign key (user_id, reply_id) references public.replies (user_id, id) on delete cascade,
  foreign key (user_id, idea_id) references public.ideas (user_id, id) on delete cascade
);
create index attachments_by_file on public.attachments (user_id, file_id);

-- One row a day for a post, so growth stays visible. Stage 2 writes here with source 'api'.
create table public.post_metrics (
  post_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  captured_on date not null,
  source text not null default 'manual' check (source in ('manual', 'api')),
  views int check (views >= 0),
  likes int check (likes >= 0),
  comments int check (comments >= 0),
  reposts int check (reposts >= 0),
  saves int check (saves >= 0),
  shares int check (shares >= 0),
  primary key (post_id, captured_on),
  foreign key (user_id, post_id) references public.posts (user_id, id) on delete cascade
);

-- Access -------------------------------------------------------------------

alter table public.accounts enable row level security;
create policy "signed in reads accounts" on public.accounts for select to authenticated using (true);
revoke all on public.accounts from anon, authenticated;
grant select on public.accounts to authenticated;

do $$
declare t text;
begin
  foreach t in array array['posts', 'replies', 'ideas', 'files', 'attachments', 'post_metrics'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "owner only" on public.%I for all to authenticated
      using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- Storage ------------------------------------------------------------------

-- 300 MB. The project-wide limit wins when it is lower (50 MB on the Free plan).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', false, 314572800, array['image/*', 'video/*']);

create policy "media: owner reads" on storage.objects for select to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "media: owner uploads" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "media: owner deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Functions (run with the rights of the caller, RLS applies) ----------------

-- One transaction; a second import adds nothing and never touches edited posts.
create function public.import_plan(items jsonb) returns int
language plpgsql security invoker set search_path = '' as $$
declare
  item jsonb;
  new_id uuid;
  added int := 0;
begin
  for item in select value from jsonb_array_elements(items) loop
    insert into public.posts (account_id, date, time, time_note, kind, format, text,
      media_note, hint, status, published_url, published_at, seed_key)
    values (
      item->>'account_id', (item->>'date')::date, (item->>'time')::time,
      coalesce(item->>'time_note', ''), item->>'kind', item->>'format', item->>'text',
      coalesce(item->>'media_note', ''), coalesce(item->>'hint', ''), item->>'status',
      item->>'published_url',
      case when item->>'status' = 'published'
        then ((item->>'date')::date + (item->>'time')::time) at time zone 'Europe/Kyiv' end,
      md5(jsonb_build_array(item->>'account_id', item->>'date', item->>'time',
        item->>'time_note', item->>'kind', item->>'text', item->>'media_note')::text))
    on conflict (user_id, seed_key) do nothing
    returning id into new_id;

    if new_id is not null then
      added := added + 1;
      insert into public.replies (post_id, position, label, text)
      select new_id, r.ordinality - 1, coalesce(r.value->>'label', ''), coalesce(r.value->>'text', '')
      from jsonb_array_elements(coalesce(item->'replies', '[]'::jsonb)) with ordinality r;
    end if;
  end loop;
  return added;
end $$;

create function public.import_ideas(items jsonb) returns int
language plpgsql security invoker set search_path = '' as $$
declare added int;
begin
  insert into public.ideas (title, account_id, format, note, seed_key)
  select value->>'title', value->>'account_id', value->>'format', coalesce(value->>'note', ''),
    md5(jsonb_build_array(value->>'title', value->>'account_id')::text)
  from jsonb_array_elements(items)
  on conflict (user_id, seed_key) do nothing;
  get diagnostics added = row_count;
  return added;
end $$;

-- «В план»: the idea becomes a post of the chosen day, its files come along.
create function public.idea_to_post(idea uuid, account text, on_date date, at_time time, post_format text)
returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  i public.ideas;
  new_id uuid;
begin
  select * into i from public.ideas where id = idea for update;
  if not found then raise exception 'idea not found'; end if;
  if i.post_id is not null then raise exception 'idea is already in the plan'; end if;

  insert into public.posts (account_id, date, time, format, hint, status)
  values (account, on_date, at_time, post_format,
    concat_ws(E'\n', nullif(i.title, ''), nullif(i.note, ''), i.ref_url), 'planned')
  returning id into new_id;
  insert into public.attachments (file_id, post_id, position)
  select file_id, new_id, position from public.attachments where idea_id = idea;
  update public.ideas set post_id = new_id where id = idea;
  return new_id;
end $$;

revoke execute on function public.import_plan(jsonb), public.import_ideas(jsonb),
  public.idea_to_post(uuid, text, date, time, text) from public, anon;
grant execute on function public.import_plan(jsonb), public.import_ideas(jsonb),
  public.idea_to_post(uuid, text, date, time, text) to authenticated;
