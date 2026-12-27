-- Stage 2: connections to Meta, daily numbers, followers, A/B pairs.
-- Tokens live in Vault. Only the functions below touch them, and only the server role may call those.

alter table public.posts add column external_id text;
create unique index posts_external on public.posts (user_id, account_id, external_id);
alter table public.post_metrics
  add column quotes int check (quotes >= 0),
  add column reach int check (reach >= 0);

create table public.connections (
  user_id uuid not null references auth.users on delete cascade,
  account_id text not null references public.accounts,
  username text not null,
  connected_at timestamptz not null default now(),
  refreshed_at timestamptz not null default now(),
  -- Unknown until the first refresh: Meta does not tell the term of a pasted token.
  expires_at timestamptz,
  synced_at timestamptz,
  result jsonb,
  error text,
  primary key (user_id, account_id)
);

create table public.account_days (
  user_id uuid not null references auth.users on delete cascade,
  account_id text not null references public.accounts,
  day date not null,
  followers int not null check (followers >= 0),
  primary key (user_id, account_id, day)
);

-- Two posts with one meaning and two hooks.
create table public.ab_tests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  post_a uuid not null,
  post_b uuid not null,
  created_at timestamptz not null default now(),
  check (post_a < post_b),
  unique (post_a, post_b),
  foreign key (user_id, post_a) references public.posts (user_id, id) on delete cascade,
  foreign key (user_id, post_b) references public.posts (user_id, id) on delete cascade
);

alter table public.connections enable row level security;
alter table public.account_days enable row level security;
alter table public.ab_tests enable row level security;
create policy "owner reads" on public.connections for select to authenticated using (user_id = (select auth.uid()));
create policy "owner reads" on public.account_days for select to authenticated using (user_id = (select auth.uid()));
create policy "owner only" on public.ab_tests for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.connections, public.account_days, public.ab_tests from anon, authenticated;
grant select on public.connections, public.account_days to authenticated;
grant select, insert, delete on public.ab_tests to authenticated;

-- For the server function only ----------------------------------------------

create function public.connection_save(p_user uuid, p_account text, p_token text, p_username text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  secret_name text := 'meta:' || p_user || ':' || p_account;
  secret_id uuid;
begin
  select id into secret_id from vault.secrets where name = secret_name;
  if secret_id is null then perform vault.create_secret(p_token, secret_name);
  else perform vault.update_secret(secret_id, p_token); end if;
  insert into public.connections (user_id, account_id, username) values (p_user, p_account, p_username)
  on conflict (user_id, account_id) do update
    set username = excluded.username, connected_at = now(), refreshed_at = now(), expires_at = null, error = null;
end $$;

create function public.connection_drop(p_user uuid, p_account text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from vault.secrets where name = 'meta:' || p_user || ':' || p_account;
  delete from public.connections where user_id = p_user and account_id = p_account;
end $$;

create function public.token_refreshed(p_user uuid, p_account text, p_token text, p_seconds int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform vault.update_secret((select id from vault.secrets where name = 'meta:' || p_user || ':' || p_account), p_token);
  update public.connections set refreshed_at = now(), expires_at = now() + make_interval(secs => p_seconds)
  where user_id = p_user and account_id = p_account;
end $$;

-- What a sync starts from: the token and the posts it may meet.
create function public.sync_input(p_user uuid, p_account text, p_since date) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'token', (select decrypted_secret from vault.decrypted_secrets where name = 'meta:' || p_user || ':' || p_account),
    'refreshed_at', c.refreshed_at,
    'posts', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'text', p.text, 'date', p.date, 'status', p.status,
        'published_url', p.published_url, 'external_id', p.external_id))
      from public.posts p where p.user_id = p_user and p.account_id = p_account and p.date >= p_since), '[]'::jsonb))
  from public.connections c where c.user_id = p_user and c.account_id = p_account
$$;

-- One transaction: the posts that went out, their numbers of the day, the followers.
create function public.sync_apply(p_user uuid, p_account text, p_followers int, p_items jsonb, p_result jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  item jsonb;
  m jsonb;
  target uuid;
  went_out timestamptz;
  today date := (now() at time zone 'Europe/Kyiv')::date;
begin
  for item in select value from jsonb_array_elements(p_items) loop
    target := (item->>'post_id')::uuid;
    went_out := (item->>'at')::timestamptz;
    if target is not null then
      update public.posts set status = 'published', external_id = item->>'media_id', published_at = went_out,
        published_url = coalesce(item->>'permalink', published_url)
      where id = target and user_id = p_user and account_id = p_account;
      if not found then continue; end if; -- deleted meanwhile
    else
      insert into public.posts (user_id, account_id, date, time, kind, format, text, hint, status, published_url, published_at, external_id)
      values (p_user, p_account, (went_out at time zone 'Europe/Kyiv')::date, date_trunc('minute', went_out at time zone 'Europe/Kyiv')::time,
        item->>'kind', item->>'format', coalesce(item->>'text', ''), 'Вышел мимо плана, найден при обновлении статистики',
        'published', item->>'permalink', went_out, item->>'media_id')
      on conflict (user_id, account_id, external_id) do update set published_url = excluded.published_url
      returning id into target;
    end if;

    m := item->'metrics';
    if m is not null and m <> 'null'::jsonb then
      insert into public.post_metrics (post_id, user_id, captured_on, source, views, likes, comments, reposts, saves, shares, quotes, reach)
      values (target, p_user, today, 'api', (m->>'views')::int, (m->>'likes')::int, (m->>'comments')::int, (m->>'reposts')::int,
        (m->>'saves')::int, (m->>'shares')::int, (m->>'quotes')::int, (m->>'reach')::int)
      on conflict (post_id, captured_on) do update set source = 'api', views = excluded.views, likes = excluded.likes,
        comments = excluded.comments, reposts = excluded.reposts, saves = excluded.saves, shares = excluded.shares,
        quotes = excluded.quotes, reach = excluded.reach;
    end if;
  end loop;

  if p_followers is not null then
    insert into public.account_days values (p_user, p_account, today, p_followers)
    on conflict (user_id, account_id, day) do update set followers = excluded.followers;
  end if;
  update public.connections set synced_at = now(), error = null, result = p_result
  where user_id = p_user and account_id = p_account;
end $$;

create function public.sync_failed(p_user uuid, p_account text, p_error text) returns void
language sql security definer set search_path = '' as $$
  update public.connections set error = p_error where user_id = p_user and account_id = p_account
$$;

create function public.is_cron(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'cron_key' and decrypted_secret = p_key)
$$;

do $$
declare f regprocedure;
begin
  foreach f in array array[
    'public.connection_save(uuid,text,text,text)', 'public.connection_drop(uuid,text)',
    'public.token_refreshed(uuid,text,text,int)', 'public.sync_input(uuid,text,date)',
    'public.sync_apply(uuid,text,int,jsonb,jsonb)', 'public.sync_failed(uuid,text,text)', 'public.is_cron(text)']::regprocedure[]
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
