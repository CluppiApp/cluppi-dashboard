import { MAX_TAGS, youtube } from './youtube.ts'
import { inParallel, match, metaClient, MetaError, type Numbers, type Platform } from './meta.ts'

export interface Deps {
  /** Calls a database function with the rights of the server. */
  rpc(name: string, args: Record<string, unknown>): Promise<any>
  /** The user of a valid session, or null. */
  userOf(jwt: string): Promise<string | null>
  fetch: typeof fetch
}

const ACCOUNTS: Record<string, { platform: Platform; username: string }> = {
  threads_personal: { platform: 'threads', username: 'blind_designer_' },
  threads_cluppi: { platform: 'threads', username: 'cluppi.app' },
  instagram_cluppi: { platform: 'instagram', username: 'cluppi.app' },
}
const DAYS = 60 // posts older than this keep their last numbers

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
}
const reply = (status: number, body: unknown) => Response.json(body, { status, headers: CORS })

export async function handle(req: Request, deps: Deps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return reply(405, { error: 'POST only' })
  const body = await req.json().catch(() => ({}))

  // Either the owner's session or the key of the daily job; the job may only read the networks.
  const cronKey = req.headers.get('x-cron-key')
  let user: string | null
  if (cronKey) user = ['sync', 'radar'].includes(body.action) && (await deps.rpc('is_cron', { p_key: cronKey })) === true ? String(body.user_id) : null
  else user = await deps.userOf(req.headers.get('authorization')?.replace(/^Bearer /i, '') ?? '')
  if (!user) return reply(401, { error: 'Нужно войти' })

  if (String(body.action).startsWith('radar')) return radar(body, user, deps)

  const id = String(body.account_id)
  const account = Object.hasOwn(ACCOUNTS, id) ? ACCOUNTS[id] : undefined
  if (!account) return reply(400, { error: 'Этот аккаунт не подключается' })
  const who = { p_user: user, p_account: id }

  try {
    if (body.action === 'connect') {
      const token = String(body.token ?? '').trim()
      if (!/^[\w-]{20,}$/.test(token)) return reply(400, { error: 'Это не похоже на токен' })
      const { username } = await metaClient(account.platform, token, deps.fetch, account.username).me()
      if (username !== account.username) return reply(400, { error: `Это токен аккаунта @${username}, а нужен @${account.username}` })
      await deps.rpc('connection_save', { ...who, p_token: token, p_username: username })
      return reply(200, { ok: true })
    }
    if (body.action === 'disconnect') {
      await deps.rpc('connection_drop', who)
      return reply(200, { ok: true })
    }
    if (body.action === 'sync') {
      try { return reply(200, await sync(body.numbers !== false)) } catch (e) {
        await deps.rpc('sync_failed', { ...who, p_error: e instanceof MetaError ? e.message : 'Сбой при обновлении' })
        throw e
      }
    }
    return reply(400, { error: 'Неизвестное действие' })
  } catch (e) {
    if (e instanceof MetaError) return reply(502, { error: e.message })
    console.error('stats', body.action, id, (e as Error).message)
    return reply(500, { error: 'Сбой на сервере' })
  }

  /** `numbers: false` (the frequent job): only the match of the posts, no numbers, so it costs no calls per post. */
  async function sync(withNumbers = true) {
    const since = new Date(Date.now() - DAYS * 86_400_000).toISOString().slice(0, 10)
    const input = await deps.rpc('sync_input', { ...who, p_since: since })
    if (!input?.token) throw new MetaError('Аккаунт не подключён')
    let meta = metaClient(account!.platform, input.token, deps.fetch, account!.username)

    // Weekly, long before the 60 days end. A failure here must not stop the numbers.
    if (Date.now() - Date.parse(input.refreshed_at) > 7 * 86_400_000) {
      try {
        const fresh = await meta.refresh()
        if (fresh) {
          await deps.rpc('token_refreshed', { ...who, p_token: fresh.token, p_seconds: fresh.seconds })
          meta = metaClient(account!.platform, fresh.token, deps.fetch, account!.username)
        }
      } catch (e) { console.error('refresh', id, (e as Error).message) }
    }

    const [followers, media] = await Promise.all([meta.followers(), meta.posts(since)])
    const known = match(media, input.posts)
    const numbers = new Map<string, Numbers>()
    let missed = 0
    if (withNumbers) await inParallel(media, 6, async (m) => {
      try { numbers.set(m.id, await meta.numbers(m.id)) } catch (e) {
        // A post without numbers is skipped; a dead token or a limit stops everything.
        if ([190, 4, 17, 32, 613].includes((e as MetaError).code ?? 0)) throw e
        missed++
      }
    })
    const items = media.map((m) => ({
      media_id: m.id, post_id: known.get(m.id) ?? null, permalink: m.permalink, at: m.at, text: m.text, format: m.format,
      kind: /cluppi/i.test(m.text) ? 'about_cluppi' : 'light', metrics: numbers.get(m.id) ?? null, topic: m.topic ?? '',
    }))
    const before = new Map<string, string>(input.posts.map((p: { id: string; status: string }) => [p.id, p.status]))
    const result = {
      posts: media.length, missed, added: items.filter((i) => !i.post_id).length,
      marked: items.filter((i) => i.post_id && before.get(i.post_id) !== 'published').length,
    }
    await deps.rpc('sync_apply', { ...who, p_followers: followers, p_items: items, p_result: result })
    return result
  }
}

async function radar(body: any, user: string, deps: Deps): Promise<Response> {
  const who = { p_user: user }
  try {
    if (body.action === 'radar_key') {
      const key = String(body.key ?? '').trim()
      if (!/^[\w.-]{20,200}$/.test(key)) return reply(400, { error: 'Это не похоже на ключ' })
      await youtube(key, deps.fetch).check()
      await deps.rpc('radar_key_save', { ...who, p_key: key })
      return reply(200, { ok: true })
    }
    if (body.action === 'radar_key_drop') {
      await deps.rpc('radar_key_drop', who)
      return reply(200, { ok: true })
    }
    if (body.action !== 'radar') return reply(400, { error: 'Неизвестное действие' })
    const input = await deps.rpc('radar_input', who)
    if (!input.key) return reply(400, { error: 'Сначала добавь ключ YouTube' })
    const tags: string[] = input.tags.slice(0, MAX_TAGS)
    try {
      const api = youtube(input.key, deps.fetch)
      const ids = new Set<string>(input.known)
      // A new hashtag alone costs one search, not all of them.
      await inParallel(body.tag ? tags.filter((t) => t === body.tag) : tags, 4, async (t) => { for (const id of await api.search(t)) ids.add(id) })
      const videos = await api.videos([...ids], tags)
      await deps.rpc('radar_apply', { ...who, p_videos: videos })
      return reply(200, { videos: videos.length })
    } catch (e) {
      await deps.rpc('radar_failed', { ...who, p_error: e instanceof MetaError ? e.message : 'Сбой при поиске' })
      throw e
    }
  } catch (e) {
    if (e instanceof MetaError) return reply(502, { error: e.message })
    console.error('radar', body.action, (e as Error).message)
    return reply(500, { error: 'Сбой на сервере' })
  }
}
