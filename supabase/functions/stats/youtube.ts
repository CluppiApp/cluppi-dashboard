// Fresh Shorts by a hashtag. The API has no filter for either: short videos are asked for, the rest is checked here.
import { MetaError as ShownError } from './meta.ts'

const ROOT = 'https://www.googleapis.com/youtube/v3'
export const RADAR_DAYS = 14
export const MAX_TAGS = 10 // YouTube gives 100 searches a day

export interface Video { id: string; tags: string[]; title: string; channel: string; at: string; views: number }

export function youtube(key: string, fetcher: typeof fetch) {
  async function get(path: string, params: Record<string, string>): Promise<any> {
    let response: Response, body: any
    try {
      response = await fetcher(`${ROOT}/${path}?${new URLSearchParams(params)}`, { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(20_000) })
      body = await response.json()
    } catch { throw new ShownError('YouTube не отвечает, попробуй позже') }
    if (response.ok && !body.error) return body
    const text = String(body.error?.message ?? `ответ ${response.status}`), reason = JSON.stringify(body.error ?? '')
    if (/quota|rateLimit/i.test(reason)) throw new ShownError('Поиски YouTube на сегодня закончились, завтра продолжатся сами')
    if (/accessNotConfigured|SERVICE_DISABLED|API_KEY_SERVICE_BLOCKED/.test(reason)) throw new ShownError('Для этого ключа не включён YouTube Data API v3')
    if (/keyInvalid|API_KEY_INVALID|API key not valid/i.test(reason)) throw new ShownError('Ключ YouTube не подходит')
    throw new ShownError(`YouTube: ${text.replaceAll(key, '…').replace(/<[^>]*>/g, '').slice(0, 200)}`)
  }

  return {
    check: () => get('videos', { part: 'id', chart: 'mostPopular', maxResults: '1' }),

    /** The most watched ids for a hashtag; what they really are is seen in `videos`. */
    async search(tag: string): Promise<string[]> {
      const body = await get('search', {
        part: 'snippet', q: `#${tag}`, type: 'video', videoDuration: 'short', order: 'viewCount', maxResults: '50',
        publishedAfter: new Date(Date.now() - RADAR_DAYS * 86_400_000).toISOString().replace(/\.\d+Z/, 'Z'),
      })
      return (body.items ?? []).map((i: any) => i.id?.videoId).filter(Boolean)
    },

    async videos(ids: string[], tags: string[]): Promise<Video[]> {
      const found: Video[] = []
      for (let i = 0; i < ids.length; i += 50) {
        const body = await get('videos', { part: 'snippet,statistics,contentDetails', id: ids.slice(i, i + 50).join(','), maxResults: '50' })
        for (const v of body.items ?? []) {
          const words = plain([v.snippet.title, v.snippet.description, ...(v.snippet.tags ?? [])].join(' '))
          const mine = tags.filter((t) => words.includes(plain(t)))
          const views = Number(v.statistics?.viewCount)
          if (mine.length && Number.isFinite(views) && seconds(v.contentDetails?.duration) <= 180)
            found.push({ id: v.id, tags: mine, title: v.snippet.title, channel: v.snippet.channelTitle, at: v.snippet.publishedAt, views })
        }
      }
      return found
    },
  }
}

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
export function seconds(duration = ''): number {
  const m = duration.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/)
  return m && m[0] !== 'PT' ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : Infinity // a live stream has none
}
