// Answers as the documentation of Threads and Instagram describes them.
export const TOKEN = { threads_cluppi: 'THtokenTHtokenTHtoken01', instagram_cluppi: 'IGtokenIGtokenIGtoken01', unified: 'EAAtokenEAAtokenEAAtoken01' }

export const YOUTUBE_KEY = 'AIzaFakeFakeFakeFakeFake'
export interface FakePost { id: string; permalink: string; text: string; timestamp: string; media_type: string; numbers: Record<string, number> | null }

export function fakeMeta() {
  const state = { threads: [] as FakePost[], instagram: [] as FakePost[], followers: 120, dead: false, noCaption: false, calls: [] as string[], youtube: [] as any[], quota: false }
  const fail = (code: number, message: string) => Response.json({ error: { code, message } }, { status: 400 })
  const youtube = (url: URL, key: string | null) => {
    const bad = (status: number, reason: string) => Response.json({ error: { code: status, message: `No: ${key}`, errors: [{ reason }] } }, { status })
    state.calls.push(`${url.pathname}?${url.searchParams.get('q') ?? url.searchParams.get('id') ?? ''}`)
    if (key !== YOUTUBE_KEY) return bad(400, 'keyInvalid')
    if (state.quota) return bad(403, 'quotaExceeded')
    if (url.pathname.endsWith('/search')) return Response.json({ items: state.youtube.map((v) => ({ id: { videoId: v.id } })) })
    const ids = url.searchParams.get('id')?.split(',') ?? []
    return Response.json({ items: state.youtube.filter((v) => ids.includes(v.id)).map((v) => ({ id: v.id,
      snippet: { title: v.title, description: v.description ?? '', channelTitle: 'Someone', publishedAt: v.at }, statistics: { viewCount: String(v.views) }, contentDetails: { duration: v.duration ?? 'PT25S' } })) })
  }
  const fetch = (async (input: string, init?: RequestInit) => {
    if (input.includes('googleapis')) return youtube(new URL(input), new Headers(init?.headers).get('x-goog-api-key'))
    const url = new URL(input), [, version, a, b] = url.pathname.split('/')
    const kind = url.host.includes('threads') ? 'threads' : 'instagram'
    const token = url.searchParams.get('access_token')!
    state.calls.push(url.pathname)
    const unified = url.host === 'graph.facebook.com'
    if (state.dead || !token.startsWith(unified ? 'EAA' : kind === 'threads' ? 'TH' : 'IG')) return fail(190, `Error validating ${token}`)
    if (version === 'refresh_access_token') return Response.json({ access_token: `${token}-new`, token_type: 'bearer', expires_in: 5183944 })
    if (unified && a === 'me') return b === 'assigned_instagram_accounts'
      ? Response.json({ data: [{ id: '16', username: 'someone.else' }, { id: '17', username: 'cluppi.app' }] }) : fail(100, 'the system user, not the account')
    if (unified && a === '17' && !b) return Response.json({ id: '17', username: 'cluppi.app', followers_count: state.followers })
    if (a === 'me' && !b) return Response.json(kind === 'threads' ? { id: '1', username: 'cluppi.app' } : { data: [{ user_id: '1', username: 'cluppi.app', followers_count: state.followers }] })
    if (b === 'threads_insights') return Response.json({ data: [{ name: 'followers_count', total_value: { value: state.followers } }] })
    const list = state[kind]
    if (b === 'threads' || b === 'media') {
      if (state.noCaption && url.searchParams.get('fields')!.includes('caption')) return fail(100, 'nonexisting field (caption)')
      const from = Number(url.searchParams.get('after') ?? 0), size = 2 // small pages, to test the paging
      const data = list.slice(from, from + size).map(({ numbers: _n, text, ...p }) => ({ ...p, ...(state.noCaption ? {} : { [kind === 'threads' ? 'text' : 'caption']: text }) }))
      return Response.json({ data, paging: from + size < list.length ? { cursors: { after: String(from + size) } } : {} })
    }
    const post = list.find((p) => p.id === a)
    if (b !== 'insights' || !post) return fail(100, 'Unsupported get request')
    if (!post.numbers) return fail(10, '(#10) Not enough viewers for the media to show insights')
    return Response.json({ data: url.searchParams.get('metric')!.split(',').filter((n) => n in post.numbers!).map((name) => ({ name, period: 'lifetime', values: [{ value: post.numbers![name] }] })) })
  }) as unknown as typeof globalThis.fetch
  return Object.assign(state, { fetch })
}
