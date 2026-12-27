// A real Postgres with the parts of Supabase the migration leans on.
import EmbeddedPostgres from 'embedded-postgres'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type pg from 'pg'

export const OWNER = '00000000-0000-4000-8000-000000000001'
export const STRANGER = '00000000-0000-4000-8000-000000000002'

const SUPABASE = `
  create role anon nologin; create role authenticated nologin;
  create schema auth; create schema storage;
  grant usage on schema public, auth, storage to anon, authenticated;
  -- As in a Supabase project: new tables are open to the API roles until the migration closes them.
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant execute on functions to anon, authenticated;
  create table auth.users (id uuid primary key);
  insert into auth.users values ('${OWNER}'), ('${STRANGER}');
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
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
  for (const file of readdirSync(migrations).sort()) await client.query(readFileSync(new URL(file, migrations), 'utf8'))
  return {
    client,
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
