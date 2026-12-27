-- Once a day, ten minutes after the statistics. Old numbers go even when the search itself fails.
select cron.schedule('radar-daily', '40 4 * * *', $$
  delete from public.radar_videos where seen_on < current_date - 28 or published_at < now() - interval '28 days';
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/stats',
    headers := jsonb_build_object('content-type', 'application/json',
      'x-cron-key', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_key')),
    body := jsonb_build_object('action', 'radar', 'user_id', user_id),
    timeout_milliseconds := 150000)
  from public.radar
$$);
