import { computed, signal, type Signal } from '@preact/signals'
import { isMeta, type AbTest, type Account, type AccountDay, type Attachment, type Connection, type FileRow, type Idea, type Metrics, type Post, type RadarState, type RadarVideo, type Reply } from './domain.ts'
import type { PlanRow } from './seed.ts'
import { supabase } from './supabase.ts'

export const accounts = signal<Account[]>([])
export const posts = signal<Post[]>([])
export const replies = signal<Reply[]>([])
export const ideas = signal<Idea[]>([])
export const files = signal<FileRow[]>([])
export const attachments = signal<Attachment[]>([])
export const metrics = signal<Metrics[]>([])
export const connections = signal<Connection[]>([])
export const accountDays = signal<AccountDay[]>([])
export const abTests = signal<AbTest[]>([])
export const radar = signal<RadarState | null>(null)
export const radarTags = signal<{ tag: string }[]>([])
export const radarVideos = signal<RadarVideo[]>([])
export const loaded = signal(false)

const tables = { posts, replies, ideas, files, attachments } as const
type Table = keyof typeof tables
type RowOf<T extends Table> = (typeof tables)[T] extends Signal<(infer R)[]> ? R : never

// Toast --------------------------------------------------------------------

export const toast = signal<{ text: string; bad: boolean } | null>(null)
let toastTimer = 0
export function say(text: string, bad = false) {
  toast.value = { text, bad }
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => (toast.value = null), bad ? 6000 : 2000)
}
/** Runs an action and tells about a failure. Returns whether it went well. */
export async function attempt(action: () => Promise<unknown>): Promise<boolean> {
  try { await action(); return true } catch (e) {
    say(e instanceof Error ? e.message : (e as { message?: string })?.message ?? 'Не получилось', true)
    return false
  }
}

// Loading ------------------------------------------------------------------

const PAGE = 1000 // the server gives no more rows at once

async function all<T>(table: string, ...order: string[]): Promise<T[]> {
  const rows: T[] = []
  for (;;) {
    let query = supabase.from(table).select('*')
    for (const column of order) query = query.order(column)
    const { data, error } = await query.range(rows.length, rows.length + PAGE - 1)
    if (error) throw error
    rows.push(...(data as T[]))
    if (data.length < PAGE) return rows
  }
}

const fixPost = (p: Post): Post => ({ ...p, time: p.time?.slice(0, 5) ?? null })

export async function loadAll() {
  await flush()
  const [a, p, r, i, f, t, m, c, d, ab, rs, rt, rv] = await Promise.all([
    all<Account>('accounts', 'sort'), all<Post>('posts', 'id'), all<Reply>('replies', 'position', 'id'),
    all<Idea>('ideas', 'created_at', 'id'), all<FileRow>('files', 'created_at', 'id'),
    all<Attachment>('attachments', 'position', 'id'), all<Metrics>('post_metrics', 'captured_on', 'post_id'),
    all<Connection>('connections', 'account_id'), all<AccountDay>('account_days', 'day', 'account_id'), all<AbTest>('ab_tests', 'created_at', 'id'),
    all<RadarState>('radar', 'user_id'), all<{ tag: string }>('radar_tags', 'created_at', 'tag'), all<RadarVideo>('radar_videos', 'video_id'),
  ])
  accounts.value = a; posts.value = p.map(fixPost); replies.value = r; ideas.value = i
  files.value = f; attachments.value = t; metrics.value = m
  connections.value = c; accountDays.value = d; abTests.value = ab
  radar.value = rs[0] ?? null; radarTags.value = rt; radarVideos.value = rv
  loaded.value = true
}

// Autosave: edits show at once and go to the server in one queue ------------

const waiting = new Map<string, { table: Table; id: string; changes: Record<string, unknown> }>()
export const saveState = signal<'saved' | 'saving' | 'error'>('saved')
let saveTimer = 0
let running: Promise<void> = Promise.resolve()

function patchLocal(table: Table, id: string, changes: Record<string, unknown>) {
  const rows = tables[table] as Signal<{ id: string }[]>
  rows.value = rows.value.map((r) => (r.id === id ? { ...r, ...changes } : r))
}

export function patch<T extends Table>(table: T, id: string, changes: Partial<RowOf<T>>) {
  patchLocal(table, id, changes)
  const key = `${table}:${id}`
  waiting.set(key, { table, id, changes: { ...waiting.get(key)?.changes, ...changes } })
  saveState.value = 'saving'
  clearTimeout(saveTimer)
  saveTimer = window.setTimeout(flush, 700)
}

export function flush(): Promise<void> {
  clearTimeout(saveTimer)
  running = running.then(async () => {
    let failed = false
    for (const [key, entry] of [...waiting]) {
      waiting.delete(key)
      const { data, error } = await supabase.from(entry.table).update(entry.changes).eq('id', entry.id).select('id')
      if (error || !data.length) {
        failed = true
        // What was typed meanwhile is newer than what failed.
        waiting.set(key, { ...entry, changes: { ...entry.changes, ...waiting.get(key)?.changes } })
      }
    }
    saveState.value = failed ? 'error' : waiting.size ? 'saving' : 'saved'
  }).catch(() => { saveState.value = 'error' })
  return running
}

window.addEventListener('beforeunload', (e) => {
  if (waiting.size || activeUploads.value) { void flush(); e.preventDefault() }
})
document.addEventListener('visibilitychange', () => { if (document.hidden && waiting.size) void flush() })
window.addEventListener('online', () => { if (waiting.size) void flush() })

export const activeUploads = signal(0)

// Rows ---------------------------------------------------------------------

export async function insert<T extends Table>(table: T, row: Partial<RowOf<T>>): Promise<RowOf<T>> {
  const { data, error } = await supabase.from(table).insert(row as never).select().single()
  if (error) throw error
  const made = (table === 'posts' ? fixPost(data as Post) : data) as RowOf<T>
  const rows = tables[table] as unknown as Signal<RowOf<T>[]>
  rows.value = [...rows.value, made]
  return made
}

export async function remove(table: Table, id: string) {
  const { error } = await supabase.from(table).delete().eq('id', id)
  if (error) throw error
  waiting.delete(`${table}:${id}`)
  const rows = tables[table] as Signal<{ id: string }[]>
  rows.value = rows.value.filter((r) => r.id !== id)
  // The database removes these by itself, keep the page in step.
  if (table === 'posts') {
    const gone = new Set(replies.value.filter((r) => r.post_id === id).map((r) => r.id))
    for (const reply of gone) waiting.delete(`replies:${reply}`)
    replies.value = replies.value.filter((r) => r.post_id !== id)
    attachments.value = attachments.value.filter((a) => a.post_id !== id && !(a.reply_id && gone.has(a.reply_id)))
    metrics.value = metrics.value.filter((m) => m.post_id !== id)
    abTests.value = abTests.value.filter((t) => t.post_a !== id && t.post_b !== id)
    ideas.value = ideas.value.map((i) => (i.post_id === id ? { ...i, post_id: null } : i))
  }
  if (table === 'replies') attachments.value = attachments.value.filter((a) => a.reply_id !== id)
  if (table === 'ideas') attachments.value = attachments.value.filter((a) => a.idea_id !== id)
  if (table === 'files') attachments.value = attachments.value.filter((a) => a.file_id !== id)
}

export async function saveMetrics(row: Omit<Metrics, 'source' | 'quotes' | 'reach'>) {
  const { data, error } = await supabase.from('post_metrics')
    .upsert({ ...row, source: 'manual' }, { onConflict: 'post_id,captured_on' }).select().single()
  if (error) throw error
  metrics.value = [...metrics.value.filter((m) => m.post_id !== row.post_id || m.captured_on !== row.captured_on), data]
    .sort((a, b) => a.captured_on.localeCompare(b.captured_on))
}

export async function ideaToPost(idea: string, account: string, day: string, time: string | null, format: string) {
  await flush() // the function reads the idea from the database
  if (saveState.value === 'error') throw new Error('Правки идеи ещё не сохранились, попробуй ещё раз')
  const { data, error } = await supabase.rpc('idea_to_post', {
    idea, account, on_date: day, at_time: time, post_format: format,
  })
  if (error) throw error
  await loadAll()
  return data as string
}

export interface PlanOutcome { action: 'add' | 'update' | 'same' | 'out' | 'moved' | 'repeat'; id: string | null; changes: string[] }
/** What an import of the plan does with every row. dry: only looks. */
export async function importPlan(rows: PlanRow[], dry: boolean): Promise<PlanOutcome[]> {
  await flush() // the function compares with the database
  if (saveState.value === 'error') throw new Error('Есть несохранённые правки, сначала сохрани их')
  const { data, error } = await supabase.rpc('import_plan', { items: rows, dry })
  if (error) throw error
  if (!dry) await loadAll()
  return data as PlanOutcome[]
}

export async function importIdeas(rows: unknown[]): Promise<number> {
  const { data, error } = await supabase.rpc('import_ideas', { items: rows })
  if (error) throw error
  await loadAll()
  return data as number
}

// Statistics ---------------------------------------------------------------

export async function setTag(tag: string, on: boolean) {
  const { error } = on ? await supabase.from('radar_tags').insert({ tag }) : await supabase.from('radar_tags').delete().eq('tag', tag)
  if (error) throw error
  radarTags.value = on ? [...radarTags.value, { tag }] : radarTags.value.filter((t) => t.tag !== tag)
}

export async function callStats(body: { action: 'connect' | 'disconnect' | 'sync'; account_id: string; token?: string }
  | { action: 'radar'; tag?: string } | { action: 'radar_key'; key: string } | { action: 'radar_key_drop' }) {
  const { error } = await supabase.functions.invoke('stats', { body })
  if (!error) return
  const answer = await (error as { context?: Response }).context?.json?.().catch(() => null)
  throw new Error(answer?.error ?? 'Сервер не отвечает')
}

export const syncing = signal(false)
/** Every connected account, one by one. Gives the names of those that failed. */
export async function syncAll(only?: string): Promise<string[]> {
  if (syncing.value) return []
  syncing.value = true
  const failed: string[] = []
  try {
    for (const c of connections.value.filter((x) => !only || x.account_id === only)) {
      try { await callStats({ action: 'sync', account_id: c.account_id }) } catch { failed.push(c.account_id) }
    }
    await loadAll()
  } finally { syncing.value = false }
  return failed
}

export async function linkAb(one: string, two: string) {
  const [post_a, post_b] = [one, two].sort()
  if (abTests.value.some((t) => t.post_a === post_a && t.post_b === post_b)) return
  const { data, error } = await supabase.from('ab_tests').insert({ post_a, post_b }).select().single()
  if (error) throw error
  abTests.value = [...abTests.value, data]
}
export async function unlinkAb(id: string) {
  const { error } = await supabase.from('ab_tests').delete().eq('id', id)
  if (error) throw error
  abTests.value = abTests.value.filter((t) => t.id !== id)
}

// Lookups ------------------------------------------------------------------

function groupBy<T>(rows: T[], key: (row: T) => string | null) {
  const map = new Map<string, T[]>()
  for (const row of rows) {
    const k = key(row)
    if (k) map.has(k) ? map.get(k)!.push(row) : map.set(k, [row])
  }
  return map
}
export const accountById = computed(() => new Map(accounts.value.map((a) => [a.id, a])))
export const metaAccounts = computed(() => accounts.value.filter(isMeta))
export const postById = computed(() => new Map(posts.value.map((p) => [p.id, p])))
export const fileById = computed(() => new Map(files.value.map((f) => [f.id, f])))
export const repliesByPost = computed(() => groupBy(replies.value, (r) => r.post_id))
/** Files of a post, a reply or an idea: the id of any of the three is the key. */
export const attachmentsByOwner = computed(() =>
  groupBy([...attachments.value].sort((a, b) => a.position - b.position), (a) => a.post_id ?? a.reply_id ?? a.idea_id))
export const attachmentsByFile = computed(() => groupBy(attachments.value, (a) => a.file_id))
/** The newest numbers of a post. */
export const metricsByPost = computed(() => new Map(metrics.value.map((m) => [m.post_id, m])))
