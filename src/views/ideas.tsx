import { useState } from 'preact/hooks'
import { kyivNow } from '../lib/dates.ts'
import { fitFormat, FORMATS, formatsOf, IDEA_FORMATS, isWebLink, type Format, type Idea } from '../lib/domain.ts'
import { accountById, accounts, attempt, ideas, ideaToPost, insert, patch, postById, remove, say } from '../lib/store.ts'
import { accountOptions, Select, TextArea } from '../ui/controls.tsx'
import { Icon } from '../ui/icons.tsx'
import { Attachments } from '../ui/media.tsx'
import { planDay } from './plan.tsx'

export function Ideas() {
  const [used, setUsed] = useState(false)
  const shown = ideas.value.filter((i) => !!i.post_id === used).reverse()
  const usedCount = ideas.value.filter((i) => i.post_id).length
  return (
    <div class="page">
      <div class="title">
        <h1>Идеи</h1>
        <div class="segmented" role="group" aria-label="Какие идеи">
          <button type="button" aria-pressed={!used} onClick={() => setUsed(false)}>Свободные {ideas.value.length - usedCount}</button>
          <button type="button" aria-pressed={used} onClick={() => setUsed(true)}>Уже в плане {usedCount}</button>
        </div>
        <button type="button" onClick={() => { setUsed(false); void attempt(() => insert('ideas', { title: '' })) }}><Icon name="plus" size={16} />Новая идея</button>
      </div>
      {!shown.length && <p class="muted">{used ? 'Ни одна идея ещё не ушла в план.' : 'Свободных идей нет. Добавь новую или загрузи ideas-seed.json в «Настройках».'}</p>}
      <div class="cards">{shown.map((i) => <IdeaCard key={i.id} idea={i} />)}</div>
    </div>
  )
}

function IdeaCard({ idea }: { idea: Idea }) {
  const [planning, setPlanning] = useState(false)
  const [link, setLink] = useState(idea.ref_url ?? '')
  const set = (changes: Partial<Idea>) => patch('ideas', idea.id, changes)
  const post = idea.post_id ? postById.value.get(idea.post_id) : undefined
  return (
    <article class="card">
      <TextArea class="idea-title" label="Заголовок" placeholder="Заголовок" value={idea.title} onInput={(title) => set({ title })} />
      <header>
        <Select label="Аккаунт" value={idea.account_id ?? ''} options={{ '': 'Любой аккаунт', ...accountOptions() }} onChange={(v) => set({ account_id: v || null })} />
        <Select label="Формат" value={idea.format} options={IDEA_FORMATS} onChange={(format) => set({ format })} />
      </header>
      <TextArea class="text" label="Заметка" placeholder="Заметка" value={idea.note} onInput={(note) => set({ note })} />
      <div class="ref">
        <input type="url" aria-label="Ссылка-референс" placeholder="Ссылка-референс, https://" value={link}
          onInput={(e) => setLink(e.currentTarget.value)}
          onBlur={() => {
            const v = link.trim()
            if (v && !isWebLink(v)) say('Ссылка должна начинаться с https://', true)
            else if (v !== (idea.ref_url ?? '')) set({ ref_url: v || null })
          }} />
        {idea.ref_url && <a href={idea.ref_url} target="_blank" rel="noreferrer" aria-label="Открыть референс"><Icon name="link" size={16} /></a>}
      </div>
      <div class="row"><Attachments owner={{ idea_id: idea.id }} /></div>
      {planning && <ToPlan idea={idea} onDone={() => setPlanning(false)} />}
      <div class="row foot">
        {post
          ? <a href="#/plan" onClick={() => (planDay.value = post.date)}><Icon name="calendar" size={16} />Пост {post.date.split('-').reverse().slice(0, 2).join('.')}</a>
          : !planning && <button type="button" class="primary" onClick={() => setPlanning(true)}><Icon name="calendar" size={16} />В план</button>}
        <button type="button" class="danger" onClick={() => { if (confirm('Удалить идею?')) void attempt(() => remove('ideas', idea.id)) }}><Icon name="trash" size={16} />Удалить</button>
      </div>
    </article>
  )
}

function ToPlan({ idea, onDone }: { idea: Idea; onDone: () => void }) {
  const [day, setDay] = useState(planDay.value > kyivNow().day ? planDay.value : kyivNow().day)
  const [time, setTime] = useState('')
  const [account, setAccount] = useState(idea.account_id ?? accounts.value[0].id)
  const [format, setFormat] = useState<Format>(idea.format in FORMATS ? idea.format as Format : idea.format === 'photo_series' ? 'carousel' : 'text')
  const platform = accountById.value.get(account)?.platform ?? ''
  const [busy, setBusy] = useState(false)
  return (
    <form class="published" onSubmit={async (e) => {
      e.preventDefault()
      setBusy(true)
      const ok = await attempt(() => ideaToPost(idea.id, account, day, time || null, fitFormat(platform, format)))
      setBusy(false)
      if (ok) { onDone(); planDay.value = day; say('Идея в плане') }
    }}>
      <label>Дата<input type="date" required value={day} onInput={(e) => setDay(e.currentTarget.value)} /></label>
      <label>Время, Киев<input type="time" value={time} onInput={(e) => setTime(e.currentTarget.value)} /></label>
      <label>Аккаунт<Select label="Аккаунт" value={account} options={accountOptions()} onChange={setAccount} /></label>
      <label>Формат<Select label="Формат" value={fitFormat(platform, format)} options={formatsOf(platform)} onChange={(v) => setFormat(v as Format)} /></label>
      <div class="row full"><button class="primary" disabled={busy}>Поставить в план</button><button type="button" onClick={onDone}>Отмена</button></div>
    </form>
  )
}
