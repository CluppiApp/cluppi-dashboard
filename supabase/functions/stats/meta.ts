// Reading Threads and Instagram. No database here, so it can be tested with a made-up fetch.

export type Platform = 'threads' | 'instagram'
export interface Media {
  id: string; permalink: string | null; text: string; at: string; topic: string | null; format: 'text' | 'photo' | 'carousel' | 'reel'
}
export type Numbers = Partial<Record<'views' | 'likes' | 'comments' | 'reposts' | 'saves' | 'shares' | 'quotes' | 'reach', number>>
export interface PlanPost {
  id: string; text: string; date: string; status: string; published_url: string | null; external_id: string | null
}

const HOST = { threads: 'https://graph.threads.com', instagram: 'https://graph.instagram.com' }
const ROOT = { threads: `${HOST.threads}/v1.0`, instagram: `${HOST.instagram}/v27.0` }
/** Instagram with Unified login: the token of a system user, who sees the accounts given to the app. */
const UNIFIED = 'https://graph.facebook.com/v27.0'

/** An error whose text may be shown to the owner: it never holds an address, for the token is in it. */
export class MetaError extends Error {
  code?: number
  constructor(message: string, code?: number) { super(message); this.code = code }
}

export function metaClient(platform: Platform, token: string, fetcher: typeof fetch, wanted = '') {
  const unified = platform === 'instagram' && token.startsWith('EAA')
  const root = unified ? UNIFIED : ROOT[platform]
  let own: Promise<{ id: string; username: string }> | undefined
  /** With Unified login /me is not the account: it is found among the given ones. */
  const account = () => (own ??= get(`${root}/me/assigned_instagram_accounts`, { fields: 'id,username' }).then(({ data }) => {
    const found = data?.find((a: { username: string }) => a.username === wanted) ?? data?.[0]
    if (!found) throw new MetaError('Токену не открыт ни один аккаунт Instagram')
    return found
  }))
  const me = async () => (unified ? (await account()).id : 'me')

  async function get(url: string, params: Record<string, string>): Promise<any> {
    const query = new URLSearchParams({ ...params, access_token: token })
    let response: Response, body: any
    try {
      response = await fetcher(`${url}?${query}`, { signal: AbortSignal.timeout(20_000) })
      body = await response.json()
    } catch {
      throw new MetaError('Meta не отвечает, попробуй позже')
    }
    if (!response.ok || body.error) {
      const code = body.error?.code
      if (code === 190) throw new MetaError('Токен не подходит или истёк: создай новый в Meta и вставь его ещё раз', code)
      if ([4, 17, 32, 613].includes(code)) throw new MetaError('Meta просит подождать: слишком много запросов', code)
      const text = String(body.error?.message ?? `ответ ${response.status}`).replaceAll(token, '…').slice(0, 200)
      throw new MetaError(`Meta: ${text}`, code)
    }
    return body
  }

  return {
    async me(): Promise<{ username: string; followers: number | null }> {
      if (platform === 'threads') return { username: (await get(`${ROOT.threads}/me`, { fields: 'id,username' })).username, followers: null }
      const body = await get(`${root}/${await me()}`, { fields: 'username,followers_count' })
      const profile = Array.isArray(body.data) ? body.data[0] : body
      return { username: profile.username, followers: profile.followers_count ?? null }
    },

    async followers(): Promise<number | null> {
      if (platform === 'instagram') return (await this.me()).followers
      const body = await get(`${ROOT.threads}/me/threads_insights`, { metric: 'followers_count' })
      return body.data?.[0]?.total_value?.value ?? null
    },

    /** Own posts, the newest first, back to the day `since`. */
    async posts(since: string): Promise<Media[]> {
      const edge = platform === 'threads' ? 'threads' : 'media'
      let fields = platform === 'threads' ? 'id,permalink,text,timestamp,media_type,topic_tag' : 'id,permalink,caption,timestamp,media_type'
      const owner = await me()
      const found: Media[] = []
      let after = ''
      for (let page = 0; page < 20; page++) {
        const ask = () => get(`${root}/${owner}/${edge}`, { fields, limit: '50', ...(after && { after }) })
        let body: any
        try { body = await ask() } catch (e) {
          // The reference is unclear on captions for this kind of login: the numbers matter more.
          if (platform !== 'instagram' || (e as MetaError).code !== 100 || !fields.includes('caption')) throw e
          fields = fields.replace('caption,', '')
          body = await ask()
        }
        const rows: any[] = body.data ?? []
        for (const r of rows) {
          if (r.media_type === 'REPOST_FACADE' || !r.timestamp) continue
          const at = new Date(r.timestamp.replace(/([+-]\d\d)(\d\d)$/, '$1:$2')).toISOString()
          if (at.slice(0, 10) >= since) found.push({
            id: r.id, permalink: r.permalink ?? null, text: r.text ?? r.caption ?? '', at, topic: r.topic_tag ?? null,
            format: ({ IMAGE: 'photo', VIDEO: 'reel', CAROUSEL_ALBUM: 'carousel' } as const)[r.media_type as 'IMAGE'] ?? 'text',
          })
        }
        const last = rows.at(-1)?.timestamp
        after = body.paging?.cursors?.after ?? ''
        if (!after || !rows.length || (last && last.slice(0, 10) < since)) break
      }
      return found
    },

    async numbers(id: string): Promise<Numbers> {
      const names: Record<string, keyof Numbers> = platform === 'threads'
        ? { views: 'views', likes: 'likes', replies: 'comments', reposts: 'reposts', quotes: 'quotes', shares: 'shares' }
        : { views: 'views', reach: 'reach', likes: 'likes', comments: 'comments', saved: 'saves', shares: 'shares' }
      const body = await get(`${root}/${id}/insights`, { metric: Object.keys(names).join(',') })
      const numbers: Numbers = {}
      for (const row of body.data ?? []) {
        const value = row.values?.[0]?.value ?? row.total_value?.value
        if (names[row.name] && Number.isFinite(value)) numbers[names[row.name]] = Math.max(0, value)
      }
      return numbers
    },

    /** Works for a token that is at least a day old; gives it 60 more days. Null: this kind is not renewed. */
    async refresh(): Promise<{ token: string; seconds: number } | null> {
      if (unified) return null
      const body = await get(`${HOST[platform]}/refresh_access_token`, { grant_type: platform === 'threads' ? 'th_refresh_token' : 'ig_refresh_token' })
      return { token: body.access_token, seconds: body.expires_in }
    },
  }
}

const code = (url: string | null) => url?.match(/\/(?:post|p|reel|reels|tv|t)\/([\w-]+)/)?.[1] ?? null
const words = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const daysApart = (a: string, b: string) => Math.abs(Date.parse(a.slice(0, 10)) - Date.parse(b)) / 86_400_000

/** Finds the post of the plan for every post of the network: by id, by link, then by the very same text within 3 days
 * (a link like /share/… names no post, so it does not stand in the way). */
export function match(media: Media[], plan: PlanPost[]): Map<string, string> {
  const found = new Map<string, string>()
  const taken = new Set<string>()
  const take = (m: Media, p: PlanPost | undefined) => { if (p) { found.set(m.id, p.id); taken.add(p.id) } }
  for (const m of media) take(m, plan.find((p) => p.external_id === m.id))
  for (const m of media) if (!found.has(m.id)) {
    const c = code(m.permalink)
    take(m, c ? plan.find((p) => !taken.has(p.id) && !p.external_id && code(p.published_url) === c) : undefined)
  }
  for (const m of media) if (!found.has(m.id)) {
    const text = words(m.text)
    if (text.length < 8) continue
    take(m, plan.filter((p) => !taken.has(p.id) && !p.external_id && !code(p.published_url) && words(p.text) === text && daysApart(m.at, p.date) <= 3)
      .sort((a, b) => daysApart(m.at, a.date) - daysApart(m.at, b.date))[0])
  }
  return found
}

export async function inParallel<T>(items: T[], width: number, work: (item: T) => Promise<void>) {
  const queue = [...items]
  await Promise.all(Array.from({ length: width }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item)
  }))
}
