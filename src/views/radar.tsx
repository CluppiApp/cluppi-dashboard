import { signal } from '@preact/signals'
import { useState } from 'preact/hooks'
import { dayMonth, kyivFromISO } from '../lib/dates.ts'
import { attempt, callStats, ideas, insert, loadAll, radar, radarTags, radarVideos, say, setTag } from '../lib/store.ts'
import { Icon } from '../ui/icons.tsx'
import type { RadarVideo } from '../lib/domain.ts'

const MAX_TAGS = 10
const chosen = signal('')
const num = (n: number) => n.toLocaleString('ru-RU')
/** «#Pause Challenge» and a pasted link to a hashtag both become «pausechallenge». */
export const cleanTag = (s: string) => (s.match(/\/(?:tags?|hashtag)\/([^/?#]+)/)?.[1] ?? s)
  .toLowerCase().replace(/[^\p{L}\p{N}_]/gu, '').slice(0, 50)

export function Radar() {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const tags = radarTags.value.map((t) => t.tag)
  const tag = tags.includes(chosen.value) ? chosen.value : tags[0]
  const state = radar.value
  const look = async (only?: string) => { await callStats({ action: 'radar', tag: only }); await loadAll() }
  const run = async (work: () => Promise<unknown>) => { setBusy(true); const ok = await attempt(work); setBusy(false); return ok }
  return (
    <section class="tile radar">
      <div class="title"><h2>Радар</h2>
        {state && tags.length > 0 && <button type="button" disabled={busy} onClick={() => run(() => look())}>{busy ? 'Ищу…' : 'Обновить'}</button>}</div>
      <p class="muted">Свежие YouTube Shorts по твоим хештегам, самые просматриваемые за 14 дней. Обновляется сам каждое утро.</p>
      <form class="add-trend" onSubmit={async (e) => {
        e.preventDefault()
        const made = cleanTag(text)
        if (made.length < 2) return say('Напиши хештег, например pausechallenge', true)
        if (tags.includes(made)) { chosen.value = made; setText(''); return }
        if (tags.length >= MAX_TAGS) return say(`Можно следить за ${MAX_TAGS} хештегами, убери лишний`, true)
        if (await run(() => setTag(made, true))) {
          chosen.value = made; setText('')
          if (state) await run(() => look(made))
        }
      }}>
        <input aria-label="Хештег" placeholder="#pausechallenge" value={text} onInput={(e) => setText(e.currentTarget.value)} />
        <button class="primary" disabled={busy || !text.trim()}><Icon name="plus" size={16} />Следить</button>
      </form>
      {tag && <>
        <div class="chips" role="group" aria-label="Хештеги">{tags.map((t) =>
          <button key={t} type="button" aria-pressed={t === tag} onClick={() => (chosen.value = t)}>#{t}</button>)}</div>
        <div class="row">
          <a href={`https://www.instagram.com/explore/tags/${encodeURIComponent(tag)}/`} target="_blank" rel="noreferrer"><Icon name="link" size={16} />Instagram</a>
          <a href={`https://www.tiktok.com/tag/${encodeURIComponent(tag)}`} target="_blank" rel="noreferrer"><Icon name="link" size={16} />TikTok</a>
          <a href={`https://www.youtube.com/hashtag/${encodeURIComponent(tag)}`} target="_blank" rel="noreferrer"><Icon name="link" size={16} />YouTube</a>
          <button type="button" class="danger" disabled={busy} onClick={() => run(() => setTag(tag, false))}><Icon name="trash" size={16} />Не следить</button>
        </div>
        {state ? <Found tag={tag} /> : <p class="nudge">Ролики появятся, когда добавишь ключ YouTube в <a href="#/settings">«Настройках»</a>.</p>}
      </>}
      {state?.error && <p class="error">{state.error}</p>}
    </section>
  )
}

function Found({ tag }: { tag: string }) {
  const last = radarVideos.value.reduce((d, v) => (v.seen_on > d ? v.seen_on : d), '')
  const list = radarVideos.value.filter((v) => v.tags.includes(tag) && v.seen_on === last).sort((a, b) => b.views - a.views).slice(0, 6)
  if (!list.length) return <p class="muted">Свежих Shorts с этим хештегом не нашлось. Проверь его в Instagram и TikTok кнопками выше.</p>
  return <ul class="rising">{list.map((v) => <VideoRow key={v.video_id} video={v} tag={tag} />)}</ul>
}

function VideoRow({ video: v, tag }: { video: RadarVideo; tag: string }) {
  const [busy, setBusy] = useState(false)
  const url = `https://www.youtube.com/shorts/${v.video_id}`
  const saved = ideas.value.some((i) => i.ref_url === url)
  return (
    <li>
      <div>
        <b>{v.title}</b>
        <span class="muted">{v.channel} · вышел {dayMonth(kyivFromISO(v.published_at).day)}</span>
        <span class="num">{v.before_views != null && v.before_on && <>{dayMonth(v.before_on)}: {num(v.before_views)} → {dayMonth(v.seen_on)}: </>}{num(v.views)} просмотров</span>
      </div>
      <a href={url} target="_blank" rel="noreferrer"><Icon name="link" size={16} />Открыть</a>
      <button type="button" disabled={saved || busy} onClick={async () => {
        setBusy(true)
        const ok = await attempt(() => insert('ideas', { trend: 'format', title: `#${tag}: ${v.title}`.slice(0, 120), format: 'reel', ref_url: url }))
        setBusy(false)
        if (ok) say('Добавлено в тренды')
      }}>{saved ? 'Уже в трендах' : 'В тренды'}</button>
    </li>
  )
}

/** The key of YouTube, in the settings. */
export function RadarKey() {
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const state = radar.value
  const run = async (work: () => Promise<unknown>) => { setBusy(true); await attempt(work); setBusy(false) }
  return (
    <section class="connection">
      <div class="title"><b>YouTube</b>{state ? <span class={state.error ? 'error' : 'ok'}>{state.error ? 'Ошибка' : 'Подключён'}</span> : <span class="muted">Не подключён</span>}</div>
      {state?.error && <p class="error">{state.error}</p>}
      <form class="ref" onSubmit={(e) => {
        e.preventDefault()
        void run(async () => {
          await callStats({ action: 'radar_key', key })
          setKey('')
          if (radarTags.value.length) await callStats({ action: 'radar' })
          await loadAll()
          say('YouTube подключён')
        })
      }}>
        <input type="password" autocomplete="off" required placeholder={state ? 'Новый ключ' : 'Ключ из Google Cloud'} aria-label="Ключ YouTube" value={key} onInput={(e) => setKey(e.currentTarget.value)} />
        <button class="primary" disabled={busy}>{busy ? 'Проверяю…' : state ? 'Заменить' : 'Подключить'}</button>
      </form>
      {state && <div class="row"><button type="button" class="danger" disabled={busy} onClick={() => {
        if (confirm('Удалить ключ YouTube и найденные ролики? Хештеги останутся.')) void run(async () => { await callStats({ action: 'radar_key_drop' }); await loadAll() })
      }}>Отключить</button></div>}
    </section>
  )
}
