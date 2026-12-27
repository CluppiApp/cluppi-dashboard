import { signal } from '@preact/signals'
import { useState } from 'preact/hooks'
import { addDays, dayLong, dayMonth, kyivNow, weekStart } from '../lib/dates.ts'
import { accountName, engagement, FORMATS, KINDS, type Post } from '../lib/domain.ts'
import { comparisons, FEW, measureOf, outRows, summary, weekExport, type Measure, type Row } from '../lib/stats.ts'
import {
  abTests, accountById, accountDays, accounts, attachmentsByOwner, attempt, connections, ideas, linkAb, metricsByPost, postById, posts,
  repliesByPost, say, syncAll, syncing, unlinkAb,
} from '../lib/store.ts'
import { accountOptions, copyText, Dialog, Select } from '../ui/controls.tsx'
import { Icon } from '../ui/icons.tsx'
import { PostCard } from '../ui/post-card.tsx'

const week = signal('') // '' is all the time
const account = signal('')
const format = signal('')
const kind = signal('')
const measure = signal<Measure>('views')
const openPost = signal<string | null>(null)

const num = (n: number | null | undefined) => (n == null ? '–' : Math.round(n).toLocaleString('ru-RU'))
const rateText = (n: number | null) => (n == null ? '–' : `${(n * 100).toFixed(1).replace('.', ',')}%`)
const show = (n: number | null, by: Measure) => (by === 'views' ? num(n) : rateText(n))
const snippet = (p: Post) => (p.title || p.text).replace(/\s+/g, ' ').slice(0, 90) || p.media_note || 'Без текста'
const weekName = (w: string) => `${dayMonth(w)} – ${dayMonth(addDays(w, 6))}`

export async function refresh() {
  await attempt(async () => {
    const failed = await syncAll()
    if (failed.length) say(`Не обновились: ${failed.map((id) => accountName(accountById.value.get(id)!)).join(', ')}. Причина в «Настройках»`, true)
    else say('Цифры обновлены')
  })
}

export function Stats() {
  const all = outRows(posts.value, metricsByPost.value, (id) => !!attachmentsByOwner.value.get(id)?.length)
  const weeks = [...new Set([weekStart(kyivNow().day), ...all.map((r) => r.week)])].sort().reverse()
  const rows = all.filter((r) => (!week.value || r.week === week.value) && (!account.value || r.post.account_id === account.value)
    && (!format.value || r.post.format === format.value) && (!kind.value || r.post.kind === kind.value))
  const opened = openPost.value ? postById.value.get(openPost.value) : undefined
  return (
    <div class="page">
      <div class="title">
        <h1>Статистика</h1>
        {connections.value.length
          ? <button type="button" disabled={syncing.value} onClick={refresh}>{syncing.value ? 'Обновляю…' : 'Обновить сейчас'}</button>
          : <a href="#/settings">Подключить Threads и Instagram</a>}
      </div>
      <div class="filters">
        <Select label="Неделя" value={week.value} onChange={(v) => (week.value = v)}
          options={{ '': 'Всё время', ...Object.fromEntries(weeks.map((w) => [w, weekName(w)])) }} />
        <Select label="Аккаунт" value={account.value} options={{ '': 'Все аккаунты', ...accountOptions() }} onChange={(v) => (account.value = v)} />
        <Select label="Формат" value={format.value} options={{ '': 'Все форматы', ...FORMATS }} onChange={(v) => (format.value = v)} />
        <Select label="Тип" value={kind.value} options={{ '': 'Все типы', ...KINDS }} onChange={(v) => (kind.value = v)} />
      </div>

      <h2>По аккаунтам</h2>
      <Accounts rows={rows} />

      <div class="title">
        <h2>Что заходит лучше</h2>
        <div class="segmented" role="group" aria-label="Чем мерить">
          {(['views', 'engagement'] as const).map((m) => <button key={m} type="button" aria-pressed={measure.value === m}
            onClick={() => (measure.value = m)}>{m === 'views' ? 'Просмотры' : 'Вовлечённость'}</button>)}
        </div>
      </div>
      <p class="muted">Медиана на пост. {!account.value && 'Аккаунты разного размера, для честного сравнения выбери один. '}Бледные полосы: меньше {FEW} постов, выводы делать рано.</p>
      <Compare rows={rows} />

      <AbTests rows={all} />

      <h2>Вышедшие посты</h2>
      <PostsTable rows={rows} />

      <ExportWeek weeks={weeks} rows={all} />
      {opened && <Dialog title={dayLong(opened.date)} onClose={() => (openPost.value = null)} wide><PostCard post={opened} /></Dialog>}
    </div>
  )
}

function Accounts({ rows }: { rows: Row[] }) {
  const shown = accounts.value.filter((a) => (account.value ? a.id === account.value : rows.some((r) => r.post.account_id === a.id) || accountDays.value.some((d) => d.account_id === a.id)))
  if (!shown.length) return <p class="muted">За это время вышедших постов нет.</p>
  return (
    <div class="tiles">{shown.map((a) => {
      const s = summary(rows.filter((r) => r.post.account_id === a.id))
      return (
        <section key={a.id} class="tile">
          <h3>{accountName(a)}</h3>
          <div><span class="big-number">{s.counted ? num(s.views) : '–'}</span> <span class="muted">просмотров</span></div>
          <dl>
            <dt>Постов</dt><dd>{s.count}{s.counted < s.count && `, с цифрами ${s.counted}`}</dd>
            <dt>Медиана</dt><dd>{num(s.median)}</dd>
            {s.best && <><dt>Лучший, {num(s.best.m!.views)}</dt><dd><button type="button" onClick={() => (openPost.value = s.best!.post.id)}>{snippet(s.best.post).slice(0, 40)}</button></dd></>}
            {s.worst && <><dt>Худший, {num(s.worst.m!.views)}</dt><dd><button type="button" onClick={() => (openPost.value = s.worst!.post.id)}>{snippet(s.worst.post).slice(0, 40)}</button></dd></>}
          </dl>
          <Followers id={a.id} />
        </section>
      )
    })}</div>
  )
}

/** Followers day by day, the last 30 days we know. */
function Followers({ id }: { id: string }) {
  const [at, setAt] = useState<number | null>(null)
  const days = accountDays.value.filter((d) => d.account_id === id).slice(-30)
  if (!days.length) return null
  const last = days.at(-1)!, first = days[0]
  const change = last.followers - first.followers
  const t = (day: string) => Date.parse(day)
  const span = t(last.day) - t(first.day) || 1
  const low = Math.min(...days.map((d) => d.followers)), high = Math.max(...days.map((d) => d.followers))
  const x = (i: number) => ((t(days[i].day) - t(first.day)) / span) * 100
  const y = (i: number) => (high === low ? 50 : 92 - ((days[i].followers - low) / (high - low)) * 84)
  const seen = at ?? days.length - 1
  const shown = days[Math.min(seen, days.length - 1)]
  return (
    <div>
      <p class="muted" aria-live="off">Подписчиков <b>{num(shown.followers)}</b>, {dayMonth(shown.day)}{at === null && days.length > 1 && ` (${change >= 0 ? '+' : ''}${change} с ${dayMonth(first.day)})`}</p>
      {days.length > 1 && <div class="spark" tabIndex={0} role="img" aria-label={`Подписчики: ${first.followers}, стало ${last.followers}`}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect(), p = ((e.clientX - box.left) / box.width) * 100
          setAt(days.reduce((best, _, i) => (Math.abs(x(i) - p) < Math.abs(x(best) - p) ? i : best), 0))
        }}
        onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}
        onKeyDown={(e) => {
          const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
          if (step) { e.preventDefault(); setAt(Math.max(0, Math.min(days.length - 1, seen + step))) }
        }}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d={days.map((_, i) => `${i ? 'L' : 'M'}${x(i)} ${y(i)}`).join('')} /></svg>
        <i style={{ left: `${x(Math.min(seen, days.length - 1))}%`, top: `${y(Math.min(seen, days.length - 1))}%` }} />
      </div>}
    </div>
  )
}

function Compare({ rows }: { rows: Row[] }) {
  const by = measure.value
  const charts = comparisons(rows, by).filter((c) => c.bars.length > 1)
  if (!charts.length) return <p class="muted">Сравнивать пока нечего: нужны вышедшие посты с цифрами.</p>
  return (
    <div class="tiles">{charts.map((c) => {
      const top = Math.max(...c.bars.map((b) => b.value)) || 1
      return (
        <section key={c.name} class="tile">
          <h3>{c.name}</h3>
          <div class="bars">{c.bars.map((b) => (
            <div key={b.label} class={`bar ${b.count < FEW ? 'few' : ''}`} title={`${b.label}: ${show(b.value, by)}, постов ${b.count}`}>
              <span>{b.label} <small>· постов {b.count}</small></span><b>{show(b.value, by)}</b>
              <i style={{ width: `${(b.value / top) * 100}%` }} />
            </div>
          ))}</div>
        </section>
      )
    })}</div>
  )
}

const picked = signal<string[]>([])

function AbTests({ rows }: { rows: Row[] }) {
  if (!abTests.value.length) return null
  const byId = new Map(rows.map((r) => [r.post.id, r]))
  return (
    <>
      <h2>A/B тесты</h2>
      <div class="cards">{abTests.value.map((t) => {
        const pair = [t.post_a, t.post_b].map((id) => ({ post: postById.value.get(id), row: byId.get(id) }))
        const values = pair.map((p) => (p.row ? measureOf(p.row, measure.value) : null))
        const ready = values.every((v) => v !== null)
        const won = ready && values[0] !== values[1] ? (values[0]! > values[1]! ? 0 : 1) : null
        return (
          <section key={t.id} class="card">
            <div class="ab">{pair.map(({ post, row }, i) => post && (
              <div key={post.id} class={won === i ? 'won' : ''}>
                <span class="muted">{accountById.value.get(post.account_id) && accountName(accountById.value.get(post.account_id)!)}, {dayMonth(row?.day ?? post.date)}</span>
                <span>{snippet(post)}</span>
                <span><b>{num(row?.m?.views)}</b> просмотров, вовлечённость <b>{rateText(row?.m ? engagement(row.m) : null)}</b></span>
                {won === i && <span class="ok">Выиграл: {measure.value === 'views' ? 'просмотры' : 'вовлечённость'}</span>}
              </div>
            ))}</div>
            <div class="row">
              {!ready && <span class="muted">Ждём цифры обоих постов</span>}
              {ready && won === null && <span class="muted">Ничья</span>}
              <button type="button" class="danger" onClick={() => attempt(() => unlinkAb(t.id))}>Развязать</button>
            </div>
          </section>
        )
      })}</div>
    </>
  )
}

const COLUMNS: { name: string; of: (r: Row) => number | string | null; text?: (r: Row) => string }[] = [
  { name: 'Вышел', of: (r) => r.post.published_at ?? r.day, text: (r) => `${dayMonth(r.day)}${r.hour === null ? '' : `, ${String(r.hour).padStart(2, '0')} ч`}` },
  { name: 'Просмотры', of: (r) => r.m?.views ?? null },
  { name: 'Лайки', of: (r) => r.m?.likes ?? null },
  { name: 'Ответы', of: (r) => r.m?.comments ?? null },
  { name: 'Репосты', of: (r) => r.m?.reposts ?? null },
  { name: 'Сохранения', of: (r) => r.m?.saves ?? null },
  { name: 'Отправки', of: (r) => r.m?.shares ?? null },
  { name: 'Вовлечённость', of: (r) => (r.m ? engagement(r.m) : null), text: (r) => rateText(r.m ? engagement(r.m) : null) },
]

function PostsTable({ rows }: { rows: Row[] }) {
  const [sort, setSort] = useState({ column: 0, down: true })
  const of = COLUMNS[sort.column].of
  const sorted = [...rows].sort((a, b) => {
    const x = of(a), y = of(b)
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1 // without a number: always last
    return (x < y ? -1 : x > y ? 1 : 0) * (sort.down ? -1 : 1)
  })
  const chosen = picked.value.filter((id) => postById.value.has(id))
  if (!rows.length) return <p class="muted">По этим фильтрам ничего нет.</p>
  return (
    <>
      <div class="row">
        <button type="button" disabled={chosen.length !== 2} onClick={() => attempt(async () => { await linkAb(chosen[0], chosen[1]); picked.value = []; say('Посты связаны как A/B') })}>Связать как A/B</button>
        <span class="muted">{chosen.length === 2 ? 'Два поста выбраны' : 'Отметь два поста с одним смыслом и разными хуками'}</span>
      </div>
      <div class="table-scroll">
        <table class="posts-table">
          <thead><tr><th /><th class="l" scope="col"><span class="muted">Пост</span></th>
            {COLUMNS.map((c, i) => <th key={c.name} scope="col" aria-sort={sort.column === i ? (sort.down ? 'descending' : 'ascending') : 'none'}>
              <button type="button" onClick={() => setSort({ column: i, down: sort.column === i ? !sort.down : true })}>{c.name}{sort.column === i && (sort.down ? ' ↓' : ' ↑')}</button></th>)}</tr></thead>
          <tbody>{sorted.map((r) => <tr key={r.post.id}>
            <td><input type="checkbox" aria-label="Выбрать для A/B" checked={chosen.includes(r.post.id)}
              onChange={() => (picked.value = chosen.includes(r.post.id) ? chosen.filter((x) => x !== r.post.id) : [...chosen, r.post.id].slice(-2))} /></td>
            <td class="l"><button type="button" class="open" onClick={() => (openPost.value = r.post.id)}>{snippet(r.post)}</button>
              <span class="muted">{accountName(accountById.value.get(r.post.account_id)!)} · {FORMATS[r.post.format]} · {KINDS[r.post.kind]}</span></td>
            {COLUMNS.map((c) => <td key={c.name}>{c.text ? c.text(r) : num(c.of(r) as number | null)}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
    </>
  )
}

function ExportWeek({ weeks, rows }: { weeks: string[]; rows: Row[] }) {
  const [chosen, setChosen] = useState('')
  const w = chosen || week.value || weeks[0]
  const make = () => {
    const end = addDays(w, 6)
    const followers = accountDays.value.filter((d) => d.day >= w && d.day <= end).map(({ account_id, day, followers }) => ({ account: account_id, day, followers }))
    return JSON.stringify(weekExport(w, posts.value, rows, repliesByPost.value, abTests.value, followers, ideas.value), null, 1)
  }
  return (
    <section class="tile">
      <h3>Выгрузить для Claude</h3>
      <p class="muted">Все посты недели с текстами и цифрами и сохранённые тренды, чтобы по ним писать следующий план.</p>
      <div class="filters">
        <Select label="Неделя выгрузки" value={w} options={Object.fromEntries(weeks.map((x) => [x, weekName(x)]))} onChange={setChosen} />
        <button type="button" class="primary" onClick={() => {
          const a = document.createElement('a')
          a.href = URL.createObjectURL(new Blob([make()], { type: 'application/json' }))
          a.download = `cluppi-week-${w}.json`
          a.click()
          setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
        }}><Icon name="down" size={16} />Выгрузить для Claude</button>
        <button type="button" onClick={() => copyText(make())}><Icon name="copy" size={16} />Скопировать</button>
      </div>
    </section>
  )
}
