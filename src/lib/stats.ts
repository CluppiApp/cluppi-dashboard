import { daysBetween, kyivFromISO, weekStart } from './dates.ts'
import { engagement, FORMATS, KINDS, TREND_DAYS, TRENDS, type Idea, type Metrics, type Post, type Reply } from './domain.ts'

export interface Row { post: Post; m: Metrics | undefined; day: string; hour: number | null; week: string; media: boolean }

/** Posts that went out, with the newest numbers. The day is the real one, not the planned. */
export function outRows(posts: Post[], numbers: Map<string, Metrics>, hasFile: (id: string) => boolean): Row[] {
  return posts.filter((p) => p.status === 'published').map((post) => {
    const at = post.published_at ? kyivFromISO(post.published_at) : null
    const day = at?.day ?? post.date
    return { post, m: numbers.get(post.id), day, hour: at ? Number(at.time.slice(0, 2)) : null, week: weekStart(day), media: post.format !== 'text' || hasFile(post.id) }
  })
}

export function median(values: number[]): number | null {
  if (!values.length) return null
  const s = [...values].sort((a, b) => a - b), mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

export type Measure = 'views' | 'engagement'
export const measureOf = (r: Row, by: Measure) => (by === 'views' ? r.m?.views ?? null : r.m ? engagement(r.m) : null)

export function summary(rows: Row[]) {
  const seen = rows.filter((r) => r.m?.views != null).sort((a, b) => b.m!.views! - a.m!.views!)
  return {
    count: rows.length, counted: seen.length, views: seen.reduce((n, r) => n + r.m!.views!, 0),
    median: median(seen.map((r) => r.m!.views!)), best: seen[0], worst: seen.length > 1 ? seen.at(-1) : undefined,
  }
}

export const LONG = 150
export const FEW = 5 // fewer posts than this prove nothing

export interface Rising { row: Row; times: number }
/** Fresh posts with at least twice the median views of their own account: three of each, the best first. */
export function rising(rows: Row[], today: string): Rising[] {
  const byAccount = new Map<string, Row[]>()
  for (const r of rows) if (r.m?.views != null) byAccount.set(r.post.account_id, [...(byAccount.get(r.post.account_id) ?? []), r])
  return [...byAccount.values()].filter((own) => own.length >= FEW).flatMap((own) => {
    const usual = Math.max(1, median(own.map((r) => r.m!.views!))!)
    return own.map((row) => ({ row, times: row.m!.views! / usual }))
      .filter(({ row, times }) => times >= 2 && daysBetween(row.day, today) <= TREND_DAYS).sort((a, b) => b.times - a.times).slice(0, 3)
  }).sort((a, b) => b.times - a.times)
}

const SPLITS: { name: string; of: (r: Row) => string | null; order?: string[] }[] = [
  { name: 'Длина текста', of: (r) => ([...r.post.text].length <= LONG ? `До ${LONG} символов` : `Длиннее ${LONG}`) },
  { name: 'Медиа', of: (r) => (r.media ? 'С медиа' : 'Без медиа') },
  { name: 'Тип', of: (r) => KINDS[r.post.kind] },
  { name: 'Формат', of: (r) => FORMATS[r.post.format] },
  { name: 'Час публикации, Киев', of: (r) => (r.hour === null ? null : `${String(r.hour).padStart(2, '0')}:00`) },
]

export function comparisons(rows: Row[], by: Measure) {
  return SPLITS.map(({ name, of }) => {
    const groups = new Map<string, number[]>()
    for (const r of rows) {
      const key = of(r), value = measureOf(r, by)
      if (key !== null && value !== null) groups.set(key, [...(groups.get(key) ?? []), value])
    }
    const bars = [...groups].map(([label, values]) => ({ label, count: values.length, value: median(values)! }))
    // Hours keep the order of the clock, the rest goes from the best down.
    return { name, bars: bars.sort((a, b) => (name.startsWith('Час') ? a.label.localeCompare(b.label) : b.value - a.value)) }
  })
}

/** The file for writing the next plan: every post of the week with its texts and numbers. */
export function weekExport(week: string, posts: Post[], rows: Row[], replies: Map<string, Reply[]>, pairs: { post_a: string; post_b: string }[], followers: unknown, ideas: Idea[]) {
  const byId = new Map(rows.map((r) => [r.post.id, r]))
  const inWeek = posts.filter((p) => (byId.get(p.id)?.week ?? weekStart(p.date)) === week)
  return {
    week_from: week,
    time_zone: 'Europe/Kyiv',
    about: 'engagement = (likes + comments + reposts + saves) / views. Threads replies are in comments. null: no number, not zero.',
    followers,
    trends: ideas.filter((i) => i.trend && !i.post_id).map((i) => ({ what: TRENDS[i.trend!], title: i.title, note: i.note, url: i.ref_url, saved: kyivFromISO(i.created_at).day })),
    posts: inWeek.map((p) => {
      const r = byId.get(p.id), at = p.published_at ? kyivFromISO(p.published_at) : null
      const { views, reach, likes, comments, reposts, saves, shares, quotes } = r?.m ?? {} as Partial<Metrics>
      return {
        id: p.id, account: p.account_id, status: p.status, planned: `${p.date} ${p.time ?? p.time_note}`.trim(),
        published: at ? `${at.day} ${at.time}` : null, url: p.published_url, kind: p.kind, format: p.format, length: [...p.text].length,
        ...(p.title && { title: p.title }), ...(p.link && { link: p.link }), ...(p.board && { board: p.board }),
        text: p.text, replies: (replies.get(p.id) ?? []).map((x) => x.text), media: p.media_note,
        ab_test_with: pairs.filter((t) => t.post_a === p.id || t.post_b === p.id).map((t) => (t.post_a === p.id ? t.post_b : t.post_a)),
        numbers: r?.m ? { on: r.m.captured_on, views, reach, likes, comments, reposts, saves, shares, quotes, engagement: engagement(r.m) } : null,
      }
    }).sort((a, b) => (a.published ?? a.planned).localeCompare(b.published ?? b.planned)),
  }
}
