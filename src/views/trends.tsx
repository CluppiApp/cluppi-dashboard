import { useState } from 'preact/hooks'
import { dayMonth, kyivNow } from '../lib/dates.ts'
import { accountName, isWebLink, TRENDS } from '../lib/domain.ts'
import { outRows, rising, type Rising } from '../lib/stats.ts'
import { accountById, attempt, ideas, insert, metricsByPost, posts, say } from '../lib/store.ts'
import { Select } from '../ui/controls.tsx'
import { Icon } from '../ui/icons.tsx'

/** One field for both: a link, or the name of a trend that has none. */
export function AddTrend() {
  const [value, setValue] = useState('')
  const [trend, setTrend] = useState('post')
  const [busy, setBusy] = useState(false)
  return (
    <form class="add-trend" onSubmit={async (e) => {
      e.preventDefault()
      const text = value.trim(), link = isWebLink(text)
      if (!text) return
      if (link && ideas.value.some((i) => i.ref_url === text)) return say('Эта ссылка уже сохранена', true)
      setBusy(true)
      const ok = await attempt(() => insert('ideas', { trend, ...(link ? { ref_url: text } : { title: text }) }))
      setBusy(false)
      if (ok) { setValue(''); say('Тренд сохранён') }
    }}>
      <input aria-label="Ссылка или название тренда" placeholder="Вставь ссылку на пост или звук, или напиши тему" value={value} onInput={(e) => setValue(e.currentTarget.value)} />
      <Select label="Что это" value={trend} options={TRENDS} onChange={setTrend} />
      <button class="primary" disabled={busy || !value.trim()}><Icon name="plus" size={16} />Сохранить</button>
    </form>
  )
}

/** Own posts that did much better than usual: the only trend the numbers can prove. */
export function OurTrends() {
  const list = rising(outRows(posts.value, metricsByPost.value, () => false), kyivNow().day)
  return (
    <section class="tile">
      <h2>Что заходит у нас</h2>
      <p class="muted">Посты за последние 14 дней, у которых просмотров хотя бы вдвое больше обычного для этого аккаунта. До трёх на аккаунт.</p>
      {!list.length && <p class="muted">Пока таких нет. Нужно хотя бы 5 постов с цифрами в аккаунте.</p>}
      <ul class="rising">{list.map((r) => <RisingRow key={r.row.post.id} item={r} />)}</ul>
    </section>
  )
}

function RisingRow({ item: { row, times } }: { item: Rising }) {
  const [busy, setBusy] = useState(false)
  const { post } = row
  const text = (post.title || post.text).replace(/\s+/g, ' ')
  const title = `Повторить: ${text.slice(0, 60)}`
  const saved = ideas.value.some((i) => (post.published_url ? i.ref_url === post.published_url : i.title === title))
  return (
    <li>
      <div>
        <b>{text.length > 110 ? `${text.slice(0, 110)}…` : text || 'Без текста'}</b>
        <span class="muted">{accountName(accountById.value.get(post.account_id)!)} · {dayMonth(row.day)} · {row.m!.views!.toLocaleString('ru-RU')} просмотров, ×{times.toFixed(1).replace('.', ',').replace(',0', '')} к обычному</span>
      </div>
      {post.published_url && <a href={post.published_url} target="_blank" rel="noreferrer"><Icon name="link" size={16} />Открыть</a>}
      <button type="button" disabled={saved || busy} onClick={async () => {
        setBusy(true)
        const ok = await attempt(() => insert('ideas', { trend: 'post', title, note: post.text, account_id: post.account_id, format: post.format, ref_url: post.published_url }))
        setBusy(false)
        if (ok) say('Добавлено в тренды')
      }}>{saved ? 'Уже в трендах' : 'Повторить'}</button>
    </li>
  )
}
