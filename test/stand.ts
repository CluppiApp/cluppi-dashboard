// A local stand-in for the Supabase cloud: the real database of test/db.ts behind the few
// addresses the site calls. Login and Storage are imitations: they prove the site, not Supabase.
// `npm run stand`, then `npm run dev` with VITE_SUPABASE_URL=http://localhost:54400.
import { createServer } from 'node:http'
import { handle } from '../supabase/functions/stats/handle.ts'
import { OWNER, startDb } from './db.ts'
import { fakeMeta } from './fake-meta.ts'

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
const user = { id: OWNER, aud: 'authenticated', role: 'authenticated', email: 'owner@example.com', app_metadata: {}, user_metadata: {}, created_at: '2026-12-27T00:00:00Z' }
const token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: OWNER, role: 'authenticated', exp: 4102444800 })}.stand`
export const loginHash = `#access_token=${token}&refresh_token=r&expires_in=360000&expires_at=4102444800&token_type=bearer&type=magiclink`

const ident = (s: string) => { if (!/^[a-z_]+$/.test(s)) throw new Error(`bad name ${s}`); return `"${s}"` }
const cell = (v: unknown) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v)

export async function startStand(port = 54400) {
  const db = await startDb(port + 1)
  await db.client.query(`set datestyle = 'ISO'`)
  const objects = new Map<string, { data: Buffer; type: string }>()
  const parts = new Map<string, { name: string; type: string; size: number; data: Buffer }>()
  const state = { failWrites: false, letters: [] as unknown[], meta: fakeMeta() }
  let queue: Promise<unknown> = Promise.resolve() // one connection, one request at a time

  const rest = (url: URL, method: string, headers: Record<string, unknown>, body: any) => async (c: any) => {
    const [, , , first, fn] = url.pathname.split('/')
    if (first === 'rpc') {
      const names = Object.keys(body)
      const { rows } = await c.query(`select to_jsonb(${ident(fn)}(${names.map((n, i) => `${ident(n)} => $${i + 1}`)})) r`, Object.values(body).map(cell))
      return rows[0].r
    }
    const table = ident(first)
    const values: unknown[] = []
    const where = [...url.searchParams].filter(([, v]) => v.startsWith('eq.')).map(([k, v]) => `t.${ident(k)} = $${values.push(v.slice(3))}`)
    const cond = where.length ? `where ${where.join(' and ')}` : ''
    let sql: string
    if (method === 'GET') {
      const order = (url.searchParams.get('order') ?? '').split(',').filter(Boolean).map((o) => `t.${ident(o.split('.')[0])}`)
      return (await c.query(`select to_jsonb(t) r from ${table} t ${cond} ${order.length ? `order by ${order}` : ''}
        limit ${Number(url.searchParams.get('limit') ?? 1000)} offset ${Number(url.searchParams.get('offset') ?? 0)}`, values)).rows.map((x: any) => x.r)
    }
    if (method === 'DELETE') sql = `delete from ${table} t ${cond}`
    else if (method === 'PATCH') sql = `update ${table} t set ${Object.entries(body).map(([k, v]) => `${ident(k)} = $${values.push(cell(v))}`)} ${cond}`
    else {
      const columns = Object.keys(body)
      sql = `insert into ${table} as t (${columns.map(ident)}) values (${Object.values(body).map((v) => `$${values.push(cell(v))}`)})`
      if (String(headers.prefer).includes('merge-duplicates')) sql += ` on conflict (${url.searchParams.get('on_conflict')!.split(',').map(ident)}) do update set ${columns.map((k) => `${ident(k)} = excluded.${ident(k)}`)}`
    }
    const rows = (await c.query(`${sql} returning to_jsonb(t) r`, values)).rows.map((x: any) => x.r)
    return String(headers.accept).includes('vnd.pgrst.object') ? rows[0] : rows
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, `http://localhost:${port}`)
    res.setHeader('access-control-allow-origin', '*')
    res.setHeader('access-control-allow-headers', req.headers['access-control-request-headers'] ?? '*')
    res.setHeader('access-control-allow-methods', '*')
    res.setHeader('access-control-expose-headers', '*')
    const send = (status: number, data?: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' }); res.end(data === undefined ? '' : JSON.stringify(data))
    }
    if (req.method === 'OPTIONS') return send(204)
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const raw = Buffer.concat(chunks)
    const json = () => (raw.length ? JSON.parse(raw.toString()) : {})
    const who = req.headers.authorization === `Bearer ${token}` ? OWNER : null
    const run = <T>(work: (c: any) => Promise<T>) => {
      const mine = queue.then(() => db.as(who, work))
      queue = mine.catch(() => {})
      return mine
    }
    try {
      const path = url.pathname
      if (path === '/auth/v1/user') return who ? send(200, user) : send(401, { message: 'no user' })
      if (path === '/auth/v1/otp') { state.letters.push({ ...json(), to: url.searchParams.get('redirect_to') }); return send(200, {}) }
      if (path === '/auth/v1/logout') return send(204)
      if (path.startsWith('/rest/v1/')) {
        if (state.failWrites && req.method === 'PATCH') return send(500, { message: 'stand: writes are off' })
        return send(200, await run(rest(url, req.method!, req.headers, json())))
      }
      if (path === '/functions/v1/stats') {
        const answer = await handle(new Request(url, { method: 'POST', headers: { authorization: req.headers.authorization ?? '' }, body: raw }), {
          fetch: state.meta.fetch, userOf: async (jwt) => (jwt === token ? OWNER : null),
          rpc: (name, args) => { const mine = queue.then(() => db.rpc(name, args)); queue = mine.catch(() => {}); return mine },
        })
        return send(answer.status, await answer.json())
      }
      if (path === '/storage/v1/upload/resumable') {
        const meta = Object.fromEntries(String(req.headers['upload-metadata']).split(',').map((p) => {
          const [k, v] = p.split(' '); return [k, Buffer.from(v ?? '', 'base64').toString()]
        }))
        const id = crypto.randomUUID()
        parts.set(id, { name: meta.objectName, type: meta.contentType, size: Number(req.headers['upload-length']), data: Buffer.alloc(0) })
        res.setHeader('location', `http://localhost:${port}${path}/${id}`)
        return take(id, 201)
      }
      if (path.startsWith('/storage/v1/upload/resumable/')) return take(path.split('/').pop()!, 204)
      if (path === '/storage/v1/object/sign/media') return send(200, json().paths.map((p: string) => ({ path: p, error: null, signedURL: `/object/file/${p}?token=t` })))
      if (path.startsWith('/storage/v1/object/sign/media/')) return send(200, { signedURL: `/object/file/${path.split('/media/')[1]}?token=t` })
      if (path === '/storage/v1/object/media' && req.method === 'DELETE') {
        for (const p of json().prefixes) { objects.delete(p); await run((c) => c.query('delete from storage.objects where name = $1', [p])) }
        return send(200, [])
      }
      if (path.startsWith('/storage/v1/object/file/')) {
        const file = objects.get(path.split('/file/')[1])
        if (!file) return send(404, {})
        res.writeHead(200, { 'content-type': file.type, 'content-length': file.data.length })
        return res.end(file.data)
      }
      send(404, { message: `stand: ${req.method} ${path}` })

      async function take(id: string, status: number) {
        const part = parts.get(id)!
        part.data = Buffer.concat([part.data, raw])
        if (part.data.length === part.size) {
          await run((c) => c.query(`insert into storage.objects (bucket_id, name) values ('media', $1)`, [part.name]))
          objects.set(part.name, part)
        }
        res.setHeader('upload-offset', part.data.length); res.setHeader('tus-resumable', '1.0.0')
        send(status)
      }
    } catch (e: any) {
      send(e.code === '42501' ? 403 : 400, { message: e.message, code: e.code })
    }
  })
  await new Promise<void>((done) => server.listen(port, done))
  return { db, state, objects, async stop() { server.closeAllConnections(); server.close(); await db.stop() } }
}

if (import.meta.main) {
  await startStand()
  console.log(`Stand is on. Open the dev site with:\nhttp://localhost:5173/${loginHash}`)
}
