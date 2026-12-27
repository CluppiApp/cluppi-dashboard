-- Radar: hashtags the owner watches, and the fresh Shorts found by them on YouTube.
-- YouTube allows public numbers to be kept for 30 days at most, and no numbers of our own made of them.

create table public.radar_tags (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  tag text not null check (tag ~ '^[[:alnum:]_]{2,50}$' and tag = lower(tag)),
  created_at timestamptz not null default now(),
  primary key (user_id, tag)
);
-- A row means that the key of YouTube is in Vault.
create table public.radar (
  user_id uuid primary key references auth.users on delete cascade,
  synced_at timestamptz,
  error text
);
create table public.radar_videos (
  user_id uuid not null references auth.users on delete cascade,
  video_id text not null,
  tags text[] not null,
  title text not null,
  channel text not null,
  published_at timestamptz not null,
  views bigint not null,
  seen_on date not null,
  -- The numbers of the last day before that one.
  before_views bigint,
  before_on date,
  primary key (user_id, video_id)
);

alter table public.radar_tags enable row level security;
alter table public.radar enable row level security;
alter table public.radar_videos enable row level security;
create policy "owner only" on public.radar_tags for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "owner reads" on public.radar for select to authenticated using (user_id = (select auth.uid()));
create policy "owner reads" on public.radar_videos for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.radar_tags, public.radar, public.radar_videos from anon, authenticated;
grant select, insert, delete on public.radar_tags to authenticated;
grant select on public.radar, public.radar_videos to authenticated;

-- For the server function only ----------------------------------------------

create function public.radar_key_save(p_user uuid, p_key text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  secret_name text := 'youtube:' || p_user;
  secret_id uuid;
begin
  select id into secret_id from vault.secrets where name = secret_name;
  if secret_id is null then perform vault.create_secret(p_key, secret_name);
  else perform vault.update_secret(secret_id, p_key); end if;
  insert into public.radar (user_id) values (p_user) on conflict (user_id) do update set error = null;
end $$;

create function public.radar_key_drop(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from vault.secrets where name = 'youtube:' || p_user;
  delete from public.radar where user_id = p_user;
  delete from public.radar_videos where user_id = p_user;
end $$;

create function public.radar_input(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'key', (select decrypted_secret from vault.decrypted_secrets where name = 'youtube:' || p_user),
    'tags', coalesce((select jsonb_agg(tag order by created_at) from public.radar_tags where user_id = p_user), '[]'),
    'known', coalesce((select jsonb_agg(video_id) from public.radar_videos v where user_id = p_user
      and v.tags && array(select tag from public.radar_tags where user_id = p_user)), '[]'))
$$;

create function public.radar_apply(p_user uuid, p_videos jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare today date := (now() at time zone 'Europe/Kyiv')::date;
begin
  insert into public.radar_videos as old (user_id, video_id, tags, title, channel, published_at, views, seen_on)
  select p_user, v->>'id', array(select jsonb_array_elements_text(v->'tags')), v->>'title', v->>'channel',
    (v->>'at')::timestamptz, (v->>'views')::bigint, today
  from jsonb_array_elements(p_videos) v
  on conflict (user_id, video_id) do update set
    tags = array(select distinct unnest(old.tags || excluded.tags)), title = excluded.title, channel = excluded.channel,
    before_views = case when old.seen_on < today then old.views else old.before_views end,
    before_on = case when old.seen_on < today then old.seen_on else old.before_on end,
    views = excluded.views, seen_on = today;
  delete from public.radar_videos where user_id = p_user
    and (published_at < now() - interval '28 days' or seen_on < today - 28);
  update public.radar set synced_at = now(), error = null where user_id = p_user;
end $$;

create function public.radar_failed(p_user uuid, p_error text) returns void
language sql security definer set search_path = '' as $$
  update public.radar set error = p_error where user_id = p_user
$$;

do $$
declare f regprocedure;
begin
  foreach f in array array['public.radar_key_save(uuid,text)', 'public.radar_key_drop(uuid)', 'public.radar_input(uuid)',
    'public.radar_apply(uuid,jsonb)', 'public.radar_failed(uuid,text)']::regprocedure[]
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
