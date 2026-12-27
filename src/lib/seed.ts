import type { Format } from './domain.ts'
import { FORMATS, IDEA_FORMATS, KINDS, STATUSES } from './domain.ts'

const ACCOUNTS = ['threads_personal', 'threads_cluppi', 'instagram_cluppi', 'instagram_personal',
  'tiktok_personal', 'x_personal', 'linkedin_personal', 'snapchat']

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

export function preparePlan(rows: Raw[]) {
  return rows.map((r, i) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(str(r.date))) fail(i, `не дата «${r.date}»`)
    if (!ACCOUNTS.includes(str(r.account))) fail(i, `неизвестный аккаунт «${r.account}»`)
    if (!(str(r.kind) in KINDS)) fail(i, `неизвестный тип «${r.kind}»`)
    if (!(str(r.status) in STATUSES)) fail(i, `неизвестный статус «${r.status}»`)
    const isTime = /^\d{1,2}:\d{2}$/.test(str(r.time))
    const format = str(r.format)
    return {
      date: str(r.date),
      time: isTime ? str(r.time).padStart(5, '0') : null,
      time_note: isTime ? '' : str(r.time),
      account_id: str(r.account), kind: str(r.kind),
      format: format in FORMATS ? format : formatFromNote(str(r.media_note)),
      text: str(r.text), media_note: str(r.media_note), hint: str(r.hint), status: str(r.status),
      published_url: str(r.published_url) || null,
      replies: (Array.isArray(r.replies) ? r.replies as Raw[] : []).map((x) => ({ label: str(x.label), text: str(x.text) })),
    }
  })
}

export function prepareIdeas(rows: Raw[]) {
  return rows.map((r, i) => {
    if (!str(r.title)) fail(i, 'нет заголовка')
    if (r.account && !ACCOUNTS.includes(str(r.account))) fail(i, `неизвестный аккаунт «${r.account}»`)
    return {
      title: str(r.title), account_id: str(r.account) || null,
      format: str(r.format) in IDEA_FORMATS ? str(r.format) : 'idea', note: str(r.note),
    }
  })
}

/** Which of the two files this is: the plan has dates, the ideas have titles. */
export function readSeed(text: string):
  | { type: 'plan'; rows: ReturnType<typeof preparePlan> }
  | { type: 'ideas'; rows: ReturnType<typeof prepareIdeas> } {
  let data: unknown
  try { data = JSON.parse(text) } catch { throw new Error('Это не JSON') }
  if (!Array.isArray(data) || !data.length) throw new Error('В файле нет списка записей')
  return 'date' in data[0] ? { type: 'plan', rows: preparePlan(data) } : { type: 'ideas', rows: prepareIdeas(data) }
}
