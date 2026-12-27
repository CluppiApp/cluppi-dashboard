-- Once a day, at 04:30 UTC (06:30 or 07:30 in Kyiv), every connected account is synced by its own call.
-- The key below opens nothing but this one function. The address is set once by hand, see README:
--   select vault.create_secret('https://PROJECT_REF.supabase.co', 'project_url');
create extension if not exists pg_cron;
create extension if not exists pg_net;

select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'cron_key');

select cron.schedule('stats-daily', '30 4 * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/stats',
    headers := jsonb_build_object('content-type', 'application/json',
      'x-cron-key', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_key')),
    body := jsonb_build_object('action', 'sync', 'user_id', user_id, 'account_id', account_id),
    timeout_milliseconds := 150000)
  from public.connections
$$);
