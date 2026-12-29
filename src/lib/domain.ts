export type AccountId = string
export type Status =
  | 'idea' | 'planned' | 'needs_media' | 'ready' | 'scheduled' | 'published' | 'waiting_app_review' | 'failed'
export type Kind = 'about_cluppi' | 'light' | 'topic_only'
export type Format = 'text' | 'photo' | 'carousel' | 'reel' | 'story' | PinFormat
export type PinFormat = 'pin' | 'video_pin' | 'idea_pin'

export interface Account { id: AccountId; platform: string; handle: string; lang: string; sort: number }
export interface Post {
  id: string; account_id: AccountId; date: string; time: string | null; time_note: string
  kind: Kind; format: Format; title: string; text: string; link: string; board: string; media_note: string; hint: string; status: Status
  published_url: string | null; published_at: string | null; topic_seen: string | null
}
export interface Reply { id: string; post_id: string; position: number; label: string; text: string }
export interface Idea {
  id: string; title: string; account_id: AccountId | null; format: string; note: string
  ref_url: string | null; post_id: string | null; created_at: string; trend: string | null
}
export interface FileRow { id: string; path: string; name: string; mime: string; size: number; created_at: string }
export interface Attachment {
  id: string; file_id: string; post_id: string | null; reply_id: string | null; idea_id: string | null; position: number
}
export interface Metrics {
  post_id: string; captured_on: string; source: string
  views: number | null; likes: number | null; comments: number | null
  reposts: number | null; saves: number | null; shares: number | null
  quotes: number | null; reach: number | null
}
export interface Connection {
  account_id: AccountId; username: string; connected_at: string; refreshed_at: string; expires_at: string | null
  synced_at: string | null; error: string | null
  result: { posts: number; missed: number; added: number; marked: number } | null
}
export interface AccountDay { account_id: AccountId; day: string; followers: number }
export interface RadarState { synced_at: string | null; error: string | null }
export interface RadarVideo {
  video_id: string; tags: string[]; title: string; channel: string; published_at: string
  views: number; seen_on: string; before_views: number | null; before_on: string | null
}
export interface AbTest { id: string; post_a: string; post_b: string }

/** The accounts whose numbers come from Meta by themselves. */
export const isMeta = (a: Account) => a.platform === 'threads' || a.platform === 'instagram'

export const STATUSES: Record<Status, string> = {
  idea: 'Идея',
  planned: 'В плане',
  needs_media: 'Нужен файл',
  ready: 'Готов',
  scheduled: 'Запланирован в соцсети',
  waiting_app_review: 'Ждёт App Store',
  published: 'Вышел',
  failed: 'Ошибка',
}
export const KINDS: Record<Kind, string> = { about_cluppi: 'Про Cluppi', light: 'Лёгкий', topic_only: 'Только тема' }
export const FORMATS: Record<Format, string> = {
  text: 'Текст', photo: 'Фото', carousel: 'Карусель', reel: 'Рилс / видео', story: 'Сторис',
  pin: 'Пин', video_pin: 'Видео-пин', idea_pin: 'Идея-пин',
}
const isPin = (format: string) => ['pin', 'video_pin', 'idea_pin'].includes(format)
/** Pinterest has its own three formats, the other networks share the rest. */
export const formatsOf = (platform: string) =>
  Object.fromEntries(Object.entries(FORMATS).filter(([f]) => isPin(f) === (platform === 'pinterest'))) as Record<Format, string>
/** The nearest format the network has: for a post that changes its account. */
export function fitFormat(platform: string, format: Format): Format {
  if (format in formatsOf(platform)) return format
  if (platform === 'pinterest') return format === 'reel' ? 'video_pin' : format === 'carousel' || format === 'story' ? 'idea_pin' : 'pin'
  return format === 'video_pin' ? 'reel' : format === 'idea_pin' ? 'carousel' : 'photo'
}
export const IDEA_FORMATS: Record<string, string> = {
  idea: 'Идея', reel: 'Рилс / видео', photo: 'Фото', photo_series: 'Серия фото', carousel: 'Карусель',
  story: 'Сторис', text: 'Текст', test: 'Тест', media_todo: 'Нужны файлы',
}
export const TRENDS: Record<string, string> = { post: 'Пост', sound: 'Звук', format: 'Формат', topic: 'Тема' }
/** After this many days a trend may have cooled down. */
export const TREND_DAYS = 14
/** The network a link leads to. */
export function networkOf(link: string | null): string | null {
  const host = link?.match(/^https?:\/\/([^/?#:]+)/i)?.[1].toLowerCase() ?? ''
  const is = (...names: string[]) => names.some((n) => host === n || host.endsWith(`.${n}`))
  return is('threads.com', 'threads.net') ? 'Threads' : is('instagram.com') ? 'Instagram' : is('tiktok.com') ? 'TikTok'
    : is('x.com', 'twitter.com') ? 'X' : is('linkedin.com') ? 'LinkedIn' : is('snapchat.com') ? 'Snapchat'
      : is('pinterest.com', 'pin.it') ? 'Pinterest' : is('youtube.com', 'youtu.be') ? 'YouTube' : null
}
export const PLATFORMS: Record<string, string> = {
  threads: 'Threads', instagram: 'Instagram', tiktok: 'TikTok', x: 'X', linkedin: 'LinkedIn', snapchat: 'Snapchat', pinterest: 'Pinterest',
}
/** Characters a post may have, where the network has a hard limit. */
export const TEXT_LIMITS: Record<string, number> = { threads: 500, x: 280, instagram: 2200, pinterest: 500 }
export const PIN_TITLE_LIMIT = 100

export const METRIC_NAMES = {
  views: 'Просмотры', likes: 'Лайки', comments: 'Комментарии', reposts: 'Репосты', saves: 'Сохранения', shares: 'Отправки',
} as const
export type MetricKey = keyof typeof METRIC_NAMES

/** (likes + comments + reposts + saves) / views, as the brief defines it. */
export function engagement(m: Partial<Metrics>): number | null {
  if (!m.views) return null
  return ((m.likes ?? 0) + (m.comments ?? 0) + (m.reposts ?? 0) + (m.saves ?? 0)) / m.views
}

export const accountName = (a: Account) =>
  a.handle === PLATFORMS[a.platform] ? a.handle : `${PLATFORMS[a.platform]} ${a.handle}`

export const byTime = (a: Post, b: Post) =>
  a.date.localeCompare(b.date) || (a.time ?? '99').localeCompare(b.time ?? '99') || a.account_id.localeCompare(b.account_id)

/** The owner's rule: the first reply with the App Store link carries the video of the live icon. */
export const LIVE_ICON = /cluppi[-_ ]icon[-_ ]live/i
export const hasStoreLink = (text: string) => /apps\.apple\.com\//i.test(text)

export const isWebLink = (s: string) => /^https?:\/\/\S+\.\S+/i.test(s)
