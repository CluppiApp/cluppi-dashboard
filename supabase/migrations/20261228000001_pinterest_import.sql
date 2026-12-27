-- Pinterest in, Instagram @blind_designer_ out (owner, 27 Dec), and an import that updates.

-- Its posts go with it (chains, numbers and attachments too); files and ideas stay.
update public.ideas set account_id = null where account_id = 'instagram_personal';
delete from public.posts where account_id = 'instagram_personal';
delete from public.accounts where id = 'instagram_personal';

alter table public.accounts drop constraint accounts_platform_check;
alter table public.accounts add constraint accounts_platform_check
  check (platform in ('threads', 'instagram', 'tiktok', 'x', 'linkedin', 'snapchat', 'pinterest'));
insert into public.accounts (id, platform, handle, lang, sort) values ('pinterest_cluppi', 'pinterest', 'Cluppi', 'EN', 9);

-- The description of a pin is the text of the post.
alter table public.posts
  add column title text not null default '',
  add column link text not null default '',
  add column board text not null default '';
alter table public.posts drop constraint posts_format_check;
alter table public.posts add constraint posts_format_check
  check (format in ('text', 'photo', 'carousel', 'reel', 'story', 'pin', 'video_pin', 'idea_pin'));

-- One row of the answer for each item, in the order of the file:
--   add     no such post yet
--   update  the post of the same day, time and account differs; `changes` names the columns
--   same    nothing to change
--   out     the post has gone out, the file does not know it: left alone
--   moved   this very item was imported before and its post stands at another time now: left alone
--   repeat  the same item twice in the file
-- A key missing in an item leaves the column as it is. Nothing is ever deleted.
-- dry: only says what would happen.
drop function public.import_plan(jsonb);
create function public.import_plan(items jsonb, dry boolean) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  n int := jsonb_array_length(items);
  item jsonb;
  keys text[] := '{}';
  ids uuid[] := array_fill(null::uuid, array[greatest(n, 1)]);
  old public.posts;
  new public.posts;
  target uuid;
  action text;
  changes text[];
  answer jsonb := '[]';
begin
  -- The post of an item: first the one this item made, then the same text in the same slot,
  -- then whatever stands in the slot. Every post is taken once.
  for i in 1..n loop
    item := items->(i - 1);
    -- Without a title this is the key of the posts imported before.
    keys := keys || md5((jsonb_build_array(item->>'account_id', item->>'date', item->>'time',
      item->>'time_note', item->>'kind', item->>'text', item->>'media_note')
      || case when item->>'title' <> '' then jsonb_build_array(item->>'title') else '[]' end)::text);
    if not keys[i] = any(keys[1:i - 1]) then
      select id into target from public.posts where seed_key = keys[i];
      ids[i] := target;
    end if;
  end loop;
  for same_text in reverse 1..0 loop
    for i in 1..n loop
      item := items->(i - 1);
      continue when ids[i] is not null or keys[i] = any(keys[1:i - 1]);
      select id into target from public.posts p
      where p.account_id = item->>'account_id' and p.date = (item->>'date')::date
        and p.time is not distinct from (item->>'time')::time
        and (p.time is not null or p.time_note = coalesce(item->>'time_note', ''))
        and (same_text = 0 or p.text = item->>'text')
        and p.id <> all(array_remove(ids, null))
      order by p.created_at, p.id limit 1;
      ids[i] := target;
    end loop;
  end loop;

  for i in 1..n loop
    item := items->(i - 1);
    changes := '{}';
    target := ids[i];
    select * into old from public.posts where id = target;

    if keys[i] = any(keys[1:i - 1]) then action := 'repeat';
    elsif target is null then
      action := 'add';
      if not dry then
        insert into public.posts (account_id, date, time, time_note, kind, format, title, text, link, board,
          media_note, hint, status, published_url, published_at, seed_key)
        values (
          item->>'account_id', (item->>'date')::date, (item->>'time')::time,
          coalesce(item->>'time_note', ''), item->>'kind', item->>'format', coalesce(item->>'title', ''),
          coalesce(item->>'text', ''), coalesce(item->>'link', ''), coalesce(item->>'board', ''),
          coalesce(item->>'media_note', ''), coalesce(item->>'hint', ''), item->>'status', item->>'published_url',
          case when item->>'status' = 'published'
            then ((item->>'date')::date + (item->>'time')::time) at time zone 'Europe/Kyiv' end,
          keys[i])
        returning id into target;
      end if;
    elsif old.account_id <> item->>'account_id' or old.date <> (item->>'date')::date
      or old.time is distinct from (item->>'time')::time
      or (old.time is null and old.time_note <> coalesce(item->>'time_note', '')) then action := 'moved';
    elsif old.status = 'published' and item->>'status' <> 'published' then action := 'out';
    else
      new := old;
      new.kind := item->>'kind';
      new.status := item->>'status';
      new.title := coalesce(item->>'title', old.title);
      new.text := coalesce(item->>'text', old.text);
      new.link := coalesce(item->>'link', old.link);
      new.board := coalesce(item->>'board', old.board);
      new.media_note := coalesce(item->>'media_note', old.media_note);
      new.hint := coalesce(item->>'hint', old.hint);
      new.published_url := coalesce(item->>'published_url', old.published_url);
      -- A format guessed from the note must not undo the one set by hand.
      if (item->>'format_given')::boolean or new.media_note <> old.media_note then new.format := item->>'format'; end if;
      if new.status = 'published' then
        new.published_at := coalesce(old.published_at, (old.date + old.time) at time zone 'Europe/Kyiv');
      end if;
      select coalesce(array_agg(a.key order by a.key), '{}') into changes
      from jsonb_each(to_jsonb(new)) a join jsonb_each(to_jsonb(old)) b using (key)
      where a.value <> b.value and a.key <> 'published_at';
      if exists (
        select 1 from jsonb_array_elements(coalesce(item->'replies', '[]')) with ordinality f
        left join (select r.label, r.text, row_number() over (order by r.position, r.id) n
          from public.replies r where r.post_id = target) r on r.n = f.ordinality
        where r.n is null or r.label <> f.value->>'label' or r.text <> f.value->>'text'
      ) then changes := changes || 'replies'::text; end if;

      action := case when changes = '{}' then 'same' else 'update' end;
      if action = 'update' and not dry then
        update public.posts set kind = new.kind, status = new.status, title = new.title, text = new.text,
          link = new.link, board = new.board, media_note = new.media_note, hint = new.hint, format = new.format,
          published_url = new.published_url, published_at = new.published_at,
          seed_key = case when exists (select 1 from public.posts p where p.seed_key = keys[i]) then seed_key else keys[i] end
        where id = target;
        -- In place: the files attached to a reply stay with it.
        update public.replies r set label = f.value->>'label', text = f.value->>'text'
        from jsonb_array_elements(coalesce(item->'replies', '[]')) with ordinality f,
          (select x.id, row_number() over (order by x.position, x.id) n from public.replies x where x.post_id = target) o
        where o.n = f.ordinality and r.id = o.id;
      end if;
    end if;

    if not dry and action in ('add', 'update') then
      insert into public.replies (post_id, position, label, text)
      select target, h.last + f.ordinality - h.n, f.value->>'label', f.value->>'text'
      from jsonb_array_elements(coalesce(item->'replies', '[]')) with ordinality f,
        (select count(*) n, coalesce(max(position), -1) last from public.replies where post_id = target) h
      where f.ordinality > h.n;
    end if;
    answer := answer || jsonb_build_object('action', action, 'id', target, 'changes', changes);
  end loop;
  return answer;
end $$;
revoke execute on function public.import_plan(jsonb, boolean) from public, anon;
grant execute on function public.import_plan(jsonb, boolean) to authenticated;
