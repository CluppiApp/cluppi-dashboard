import { signal } from '@preact/signals'
import { useEffect, useRef } from 'preact/hooks'
import { addDays, dayLong, dayMonth, kyivNow, weekdayShort, weekStart } from '../lib/dates.ts'
import { accountName, byTime, fitFormat, STATUSES, type Post } from '../lib/domain.ts'
import { accountById, accounts, attempt, insert, postById, posts } from '../lib/store.ts'
import { Dialog } from '../ui/controls.tsx'
import { Icon } from '../ui/icons.tsx'
import { PostCard } from '../ui/post-card.tsx'
import { ImportBox, ImportButton } from './import.tsx'

// Kept between the sections.
export const planDay = signal(kyivNow().day)
const mode = signal<'day' | 'week'>('day')
const account = signal('')
const openPost = signal<string | null>(null)

export function Plan() {
  if (!posts.value.length) return (
    <div class="page narrow">
      <h1>Контент-план</h1>
      <p>План пока пуст. Загрузи файлы из архива с ТЗ, это нужно один раз.</p>
      <ImportBox />
      <AddPost />
    </div>
  )
  const shown = posts.value.filter((p) => !account.value || p.account_id === account.value)
  const opened = openPost.value ? postById.value.get(openPost.value) : undefined
  return (
    <div class="page">
      <div class="title">
        <h1>Контент-план</h1>
        <div class="segmented" role="group" aria-label="Вид">
          {(['day', 'week'] as const).map((m) => <button key={m} type="button" aria-pressed={mode.value === m} onClick={() => (mode.value = m)}>{m === 'day' ? 'День' : 'Неделя'}</button>)}
        </div>
        <ImportButton />
      </div>
      <div class="chips" role="group" aria-label="Аккаунт">
        <button type="button" aria-pressed={!account.value} onClick={() => (account.value = '')}>Все</button>
        {accounts.value.map((a) => <button key={a.id} type="button" aria-pressed={account.value === a.id}
          onClick={() => (account.value = account.value === a.id ? '' : a.id)}>{accountName(a)}</button>)}
      </div>
      {mode.value === 'day' ? <Day posts={shown} /> : <Week posts={shown} />}
      {opened && <Dialog title={dayLong(opened.date)} onClose={() => (openPost.value = null)} wide><PostCard post={opened} /></Dialog>}
    </div>
  )
}

function AddPost() {
  return <button type="button" onClick={() => attempt(async () => {
    const id = account.value || accounts.value[0].id
    const made = await insert('posts', { account_id: id, date: planDay.value, format: fitFormat(accountById.value.get(id)!.platform, 'text') })
    if (mode.value === 'week') openPost.value = made.id
  })}><Icon name="plus" size={16} />Новый пост</button>
}

function Day({ posts: all }: { posts: Post[] }) {
  const strip = useRef<HTMLDivElement>(null)
  const today = kyivNow().day
  const day = planDay.value
  const count = new Map<string, number>()
  for (const p of all) count.set(p.date, (count.get(p.date) ?? 0) + 1)
  const days = [...new Set([...posts.value.map((p) => p.date), today, day])].sort()
  const list = all.filter((p) => p.date === day).sort(byTime)
  const out = list.filter((p) => p.status === 'published').length

  useEffect(() => {
    strip.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [day])

  return (
    <>
      <div class="days" ref={strip} role="group" aria-label="Дни">
        {days.map((d) => <button key={d} type="button" aria-pressed={d === day} class={d === today ? 'today' : ''} onClick={() => (planDay.value = d)}>
          <small>{d === today ? 'сегодня' : weekdayShort(d)}</small><b>{dayMonth(d)}</b><small>{count.get(d) ?? 0}</small></button>)}
      </div>
      <div class="title">
        <h2>{dayLong(day)}</h2>
        <span class="muted">{list.length ? `вышло ${out} из ${list.length}` : 'постов нет'}</span>
        <input type="date" aria-label="Перейти к дню" value={day} onChange={(e) => { if (e.currentTarget.value) planDay.value = e.currentTarget.value }} />
        <AddPost />
      </div>
      <div class="cards even">{list.map((p) => <PostCard key={p.id} post={p} />)}</div>
    </>
  )
}

function Week({ posts: all }: { posts: Post[] }) {
  const start = weekStart(planDay.value)
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i))
  const today = kyivNow().day
  const rows = accounts.value.filter((a) => !account.value || a.id === account.value)
  return (
    <>
      <div class="title">
        <button type="button" class="round" aria-label="Прошлая неделя" onClick={() => (planDay.value = addDays(planDay.value, -7))}><Icon name="left" /></button>
        <h2>{dayMonth(days[0])} – {dayMonth(days[6])}</h2>
        <button type="button" class="round" aria-label="Следующая неделя" onClick={() => (planDay.value = addDays(planDay.value, 7))}><Icon name="right" /></button>
        <AddPost />
      </div>
      <div class="week-scroll">
        <table class="week">
          <thead><tr><th scope="col">Аккаунт</th>{days.map((d) => <th key={d} scope="col" class={d === today ? 'today' : ''}>
            <button type="button" onClick={() => { planDay.value = d; mode.value = 'day' }}>{weekdayShort(d)}, {dayMonth(d)}</button></th>)}</tr></thead>
          <tbody>{rows.map((a) => <tr key={a.id}><th scope="row">{accountName(a)}</th>
            {days.map((d) => <td key={d}>{all.filter((p) => p.date === d && p.account_id === a.id).sort(byTime).map((p) =>
              <button key={p.id} type="button" class={`slot st-${p.status}`} title={STATUSES[p.status]} onClick={() => (openPost.value = p.id)}>
                <b>{p.time ?? (p.time_note || 'без времени')}</b><span>{p.title || p.text || p.media_note || p.hint || 'Без текста'}</span></button>)}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
      <p class="legend">{Object.entries(STATUSES).map(([id, name]) => <span key={id} class={`st-${id}`}>{name}</span>)}</p>
    </>
  )
}
