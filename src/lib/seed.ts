import type { Format } from './domain.ts'
import { FORMATS, fitFormat, formatsOf, IDEA_FORMATS, isWebLink, KINDS, STATUSES } from './domain.ts'

const ACCOUNTS = ['threads_personal', 'threads_cluppi', 'instagram_cluppi',
  'tiktok_personal', 'x_personal', 'linkedin_personal', 'snapchat', 'pinterest_cluppi']
/** Taken off the dashboard: their rows in older files are passed over. */
const REMOVED = ['instagram_personal']
const PLAN_KEYS = ['date', 'time', 'account', 'kind', 'format', 'title', 'text', 'link', 'board', 'media_note', 'hint', 'status', 'published_url', 'replies']

/** The seed has no format, only a note about the media: read the format from the note. */
export function formatFromNote(note: string): Format {
  const n = note.trim().toLowerCase()
  if (!n || /^(текст|без ролика|тред|—|-)/.test(n) || n.includes('в первом ответе')) return 'text'
  if (n.startsWith('карусель')) return 'carousel'
  if (n.includes('сторис')) return 'story'
  if (/^(фото|картинка)/.test(n)) return 'photo'
  if (/рилс|ролик|9:16|9x16|4x5|живая иконка|видео/.test(n)) return 'reel'
  return 'text'
}

type Raw = Record<string, unknown>
const str = (v: unknown) => (typeof v === 'string' ? v : '')

function fail(index: number, what: string): never {
  throw new Error(`Запись ${index + 1}: ${what}`)
}

/** A key the file does not have stays undefined: the import leaves that field of the post as it is. */
const given = (r: Raw, key: string) => (key in r ? str(r[key]) : undefined)

export function preparePlan(rows: Raw[]) {
  return rows.flatMap((r, i) => {
    if (REMOVED.includes(str(r.account))) return []
    if (!r.date) fail(i, 'нет даты, нужно поле date или planned')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(str(r.date))) fail(i, `не дата «${r.date}»`)
    if (!ACCOUNTS.includes(str(r.account))) fail(i, `неизвестный аккаунт «${r.account}»`)
    if (!(str(r.kind) in KINDS)) fail(i, `неизвестный тип «${r.kind}»`)
    if (!(str(r.status) in STATUSES)) fail(i, `неизвестный статус «${r.status}»`)
    const isTime = /^([01]?\d|2[0-3]):[0-5]\d$/.test(str(r.time))
    const platform = str(r.account).split('_')[0], format = str(r.format), note = str(r.media_note)
    const known = format in formatsOf(platform)
    if (format && !known) fail(i, `неизвестный формат «${format}»`)
    for (const key of ['link', 'published_url']) if (r[key] && !isWebLink(str(r[key]))) fail(i, `не ссылка «${r[key]}»`)
    return [{
      date: str(r.date),
      time: isTime ? str(r.time).padStart(5, '0') : null,
      time_note: isTime ? '' : str(r.time),
      account_id: str(r.account), kind: str(r.kind),
      format: known ? format : /идея/i.test(note) && platform === 'pinterest' ? 'idea_pin' : fitFormat(platform, formatFromNote(note)),
      format_given: known,
      title: given(r, 'title'), text: given(r, 'text'), link: given(r, 'link'), board: given(r, 'board'),
      media_note: given(r, 'media_note'), hint: given(r, 'hint'), status: str(r.status),
      published_url: str(r.published_url) || null,
      replies: (Array.isArray(r.replies) ? r.replies as Raw[] : []).map((x) => ({ label: str(x.label), text: str(x.text) })),
    }]
  })
}
export type PlanRow = ReturnType<typeof preparePlan>[number]

export function prepareIdeas(rows: Raw[]) {
  return rows.flatMap((r, i) => {
    if (REMOVED.includes(str(r.account))) return []
    if (!str(r.title)) fail(i, 'нет заголовка')
    if (r.account && !ACCOUNTS.includes(str(r.account))) fail(i, `неизвестный аккаунт «${r.account}»`)
    return [{
      title: str(r.title), account_id: str(r.account) || null,
      format: str(r.format) in IDEA_FORMATS ? str(r.format) : 'idea', note: str(r.note),
    }]
  })
}

/** A pin may carry its title, board and link as the last lines of the text, and the format of another network. */
function pinFields(r: Raw) {
  const lines = str(r.text).trimEnd().split('\n')
  for (let m; (m = lines.at(-1)?.match(/^(Title|Board|Link):\s*(.+)$/)) && !(m[1].toLowerCase() in r); lines.pop()) r[m[1].toLowerCase()] = m[2].trim()
  if ('text' in r) r.text = lines.join('\n').trimEnd()
  if (str(r.format) in FORMATS) r.format = fitFormat('pinterest', r.format as Format)
}

/** Some plans keep the day and the time together in `planned`, and the media in `media`. */
function usual({ planned, media, ...r }: Raw): Raw {
  if (planned !== undefined && !('date' in r)) {
    const m = str(planned).trim().match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}:\d{2})(?::\d{2})?)?$/)
    r.date = m ? m[1] : planned
    r.time = m?.[2] ?? ''
  }
  if (r.account === 'pinterest') r.account = 'pinterest_cluppi'
  if (r.account === 'pinterest_cluppi') pinFields(r)
  if (media !== undefined && !('media_note' in r)) r.media_note = Array.isArray(media) ? media.map(str).filter(Boolean).join(', ') : media
  return r
}

/** Which of the two files this is: the plan has dates, the ideas have titles. */
export function readSeed(text: string):
  | { type: 'plan'; rows: PlanRow[]; skipped: number; unknown: string[] }
  | { type: 'ideas'; rows: ReturnType<typeof prepareIdeas> } {
  let data: unknown
  try { data = JSON.parse(text) } catch { throw new Error('Это не JSON') }
  if (!Array.isArray(data) || !data.length) throw new Error('В файле нет списка записей')
  if (data.some((r) => !r || typeof r !== 'object')) throw new Error('В файле не записи, а что-то другое')
  const list: Raw[] = data.map(usual)
  if (list.some((r) => 'date' in r)) {
    const rows = preparePlan(list)
    const unknown = [...new Set(list.flatMap((r) => Object.keys(r)))].filter((k) => !PLAN_KEYS.includes(k))
    return { type: 'plan', rows, skipped: list.length - rows.length, unknown }
  }
  if (!list.some((r) => 'title' in r)) throw new Error('Не похоже ни на план, ни на идеи. Плану нужны поля date и time (или planned), идеям нужно поле title')
  return { type: 'ideas', rows: prepareIdeas(list) }
}
