-- The Threads topic tag (the community) the post was published with, read from Meta.
alter table public.posts add column topic_seen text;

create or replace function public.sync_apply(p_user uuid, p_account text, p_followers int, p_items jsonb, p_result jsonb) returns void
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
        published_url = coalesce(item->>'permalink', published_url), topic_seen = coalesce(item->>'topic', topic_seen)
      where id = target and user_id = p_user and account_id = p_account;
      if not found then continue; end if; -- deleted meanwhile
    else
      insert into public.posts (user_id, account_id, date, time, kind, format, text, hint, status, published_url, published_at, external_id, topic_seen)
      values (p_user, p_account, (went_out at time zone 'Europe/Kyiv')::date, date_trunc('minute', went_out at time zone 'Europe/Kyiv')::time,
        item->>'kind', item->>'format', coalesce(item->>'text', ''), 'Вышел мимо плана, найден при обновлении статистики',
        'published', item->>'permalink', went_out, item->>'media_id', item->>'topic')
      on conflict (user_id, account_id, external_id) do update set published_url = excluded.published_url, topic_seen = excluded.topic_seen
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

