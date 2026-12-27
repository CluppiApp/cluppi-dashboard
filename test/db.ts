// A real Postgres with the parts of Supabase the migration leans on.
import EmbeddedPostgres from 'embedded-postgres'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type pg from 'pg'

export const OWNER = '00000000-0000-4000-8000-000000000001'
export const STRANGER = '00000000-0000-4000-8000-000000000002'

const SUPABASE = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; create schema storage;
  grant usage on schema public, auth, storage to anon, authenticated, service_role;
  -- As in a Supabase project: new tables are open to the API roles until the migration closes them.
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant execute on functions to anon, authenticated;
  create table auth.users (id uuid primary key);
  insert into auth.users values ('${OWNER}'), ('${STRANGER}');
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  -- Vault without the encryption: the names and the rights are what is tested.
  create schema vault;
  create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, secret text);
  create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
  create function vault.create_secret(s text, n text) returns uuid language sql as $$ insert into vault.secrets (secret, name) values (s, n) returning id $$;
  create function vault.update_secret(i uuid, s text) returns void language sql as $$ update vault.secrets set secret = s where id = i $$;
  insert into vault.secrets (name, secret) values ('cron_key', 'the-cron-key');
  create table storage.buckets (id text primary key, name text, public bool, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, unique (bucket_id, name));
  alter table storage.objects enable row level security;
  grant all on storage.objects to anon, authenticated;
  create function storage.foldername(name text) returns text[] language sql immutable as
    $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;`

export async function startDb(port: number) {
  const dir = mkdtempSync(join(tmpdir(), 'cluppi-db-'))
  const server = new EmbeddedPostgres({
    databaseDir: dir, port, user: 'postgres', password: 'postgres', persistent: false,
    initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {},
  })
  await server.initialise()
  await server.start()
  const client = server.getPgClient()
  await client.connect()
  await client.query(SUPABASE)
  const migrations = new URL('../supabase/migrations/', import.meta.url)
  for (const file of readdirSync(migrations).filter((f) => !f.endsWith('_cron.sql')).sort()) await client.query(readFileSync(new URL(file, migrations), 'utf8'))
  return {
    client,
    /** Calls a function as the server function does. */
    async rpc(name: string, args: Record<string, unknown>) {
      const names = Object.keys(args)
      await client.query('begin')
      try {
        await client.query('set local role service_role')
        const values = Object.values(args).map((v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v))
        const { rows } = await client.query(`select to_jsonb(public.${name}(${names.map((n, i) => `${n} => $${i + 1}`)})) r`, values)
        await client.query('commit')
        return rows[0].r
      } catch (e) { await client.query('rollback'); throw e }
    },
    /** Runs the work as the API does: with the role and the user of the request. */
    async as<T>(user: string | null, work: (c: pg.Client) => Promise<T>): Promise<T> {
      await client.query('begin')
      try {
        await client.query(`set local role ${user ? 'authenticated' : 'anon'}`)
        await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user ?? ''])
        const result = await work(client)
        await client.query('commit')
        return result
      } catch (e) {
        await client.query('rollback')
        throw e
      }
    },
    async stop() {
      await client.end()
      await server.stop()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
