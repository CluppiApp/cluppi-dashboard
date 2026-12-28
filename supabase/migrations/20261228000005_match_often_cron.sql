-- Every 30 minutes: the posts that went out are marked and get their link, without the numbers (they stay at 04:30 UTC).
select cron.schedule('match-often', '*/30 * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/stats',
    headers := jsonb_build_object('content-type', 'application/json',
      'x-cron-key', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_key')),
    body := jsonb_build_object('action', 'sync', 'numbers', false, 'user_id', user_id, 'account_id', account_id),
    timeout_milliseconds := 150000)
  from public.connections
$$);
