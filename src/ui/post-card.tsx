import { useState } from 'preact/hooks'
import { kyivFromISO, kyivNow, kyivToISO } from '../lib/dates.ts'
import {
  engagement, fitFormat, FORMATS, formatsOf, hasStoreLink, isWebLink, KINDS, LIVE_ICON, METRIC_NAMES, PIN_TITLE_LIMIT, STATUSES, TEXT_LIMITS,
  type MetricKey, type Post, type Reply,
} from '../lib/domain.ts'
import { attach } from '../lib/media.ts'
import {
  accountById, attachmentsByOwner, attempt, fileById, files, insert, metricsByPost, patch, posts, remove, repliesByPost, saveMetrics, say,
} from '../lib/store.ts'
import { accountOptions, CopyButton, Select, TextArea } from './controls.tsx'
import { Icon } from './icons.tsx'
import { Attachments } from './media.tsx'

export function PostCard({ post }: { post: Post }) {
  const [marking, setMarking] = useState(false)
  const set = (changes: Partial<Post>) => patch('posts', post.id, changes)
  const platform = accountById.value.get(post.account_id)?.platform ?? ''
  const chain = repliesByPost.value.get(post.id) ?? []
  const out = post.status === 'published'
  const pin = platform === 'pinterest'

  return (
    <article class={`card post st-${post.status}`}>
      <header>
        <input type="time" aria-label="Время по Киеву" value={post.time ?? ''}
          onChange={(e) => set({ time: e.currentTarget.value || null, time_note: '' })} />
        {!post.time && post.time_note && <span class="muted">{post.time_note}</span>}
        <Select class="account" label="Аккаунт" value={post.account_id} options={accountOptions()} onChange={(v) => set({ account_id: v, format: fitFormat(accountById.value.get(v)?.platform ?? '', post.format) })} />
        <Select class="status" label="Статус" value={post.status} options={STATUSES}
          onChange={(v) => (v === 'published' ? setMarking(true) : set({ status: v as Post['status'] }))} />
      </header>

      <div class="main">
      {pin && <>
        <TextArea class="idea-title" label="Заголовок пина" placeholder="Заголовок пина" value={post.title} onInput={(title) => set({ title })} />
        <Counter text={post.title} limit={PIN_TITLE_LIMIT} />
      </>}
      <TextArea class="text" label={pin ? 'Описание пина' : 'Текст поста'} placeholder={pin ? 'Описание пина' : 'Текст поста'} value={post.text} onInput={(text) => set({ text })} />
      <Counter text={post.text} limit={TEXT_LIMITS[platform]} />
      {pin ? <details class="pin-more">
        <summary>Ссылка, доска, файлы</summary>
        <PinFields post={post} />
        <div class="row">
          <CopyButton text={post.title}>Копировать заголовок</CopyButton>
          <CopyButton text={post.text}>Копировать описание</CopyButton>
          <Attachments owner={{ post_id: post.id }} />
        </div>
      </details> : <div class="row">
        <CopyButton text={post.text}>Копировать текст</CopyButton>
        <Attachments owner={{ post_id: post.id }} />
      </div>}
      </div>

      {marking ? <MarkPublished post={post} onDone={() => setMarking(false)} /> : <div class="row foot">
        {!out && <button type="button" class="primary" onClick={() => setMarking(true)}><Icon name="check" size={16} />Отметить как вышедший</button>}
        {out && post.published_url && <a href={post.published_url} target="_blank" rel="noreferrer"><Icon name="link" size={16} />Открыть пост</a>}
        {out && <button type="button" onClick={() => setMarking(true)}>{post.published_url ? 'Изменить' : 'Добавить ссылку'}</button>}
      </div>}

      {out && <Published post={post} />}
      {(!pin || chain.length > 0) && <details class="chain">
        <summary>{chain.length ? `Ответы в цепочке: ${chain.length}` : 'Ответы в цепочке'}{chain.some((r) => wantsLive(r, platform)) && <em>нужна живая иконка</em>}</summary>
        {chain.map((reply) => <ReplyBlock key={reply.id} reply={reply} platform={platform} />)}
        {!pin && <button type="button" onClick={() => attempt(() => insert('replies', {
          post_id: post.id, position: (chain.at(-1)?.position ?? -1) + 1, label: ['Первый ответ', 'Второй ответ'][chain.length] ?? `Ответ ${chain.length + 1}`,
        }))}><Icon name="plus" size={16} />Ответ в цепочку</button>}
      </details>}
      <details class="about">
        <summary>{[KINDS[post.kind], FORMATS[post.format], post.media_note].filter(Boolean).join(' · ')}{post.hint && <em>есть подсказка</em>}</summary>
        <div class="fields">
          <label>Дата<input type="date" value={post.date} onChange={(e) => {
            // An emptied date would hide the post for good.
            if (e.currentTarget.value) set({ date: e.currentTarget.value }); else e.currentTarget.value = post.date
          }} /></label>
          <label>Тип<Select label="Тип" value={post.kind} options={KINDS} onChange={(v) => set({ kind: v as Post['kind'] })} /></label>
          <label>Формат<Select label="Формат" value={post.format} options={formatsOf(platform)} onChange={(v) => set({ format: v as Post['format'] })} /></label>
          <label class="full">Что за медиа<TextArea label="Что за медиа" value={post.media_note} onInput={(media_note) => set({ media_note })} /></label>
          <label class="full">Подсказка<TextArea label="Подсказка" value={post.hint} onInput={(hint) => set({ hint })} /></label>
          <button type="button" class="danger" onClick={() => {
            if (confirm('Удалить пост вместе с ответами? Файлы останутся в медиатеке.')) void attempt(() => remove('posts', post.id))
          }}><Icon name="trash" size={16} />Удалить пост</button>
        </div>
      </details>
    </article>
  )
}

function PinFields({ post }: { post: Post }) {
  const boards = [...new Set(posts.value.map((p) => p.board).filter(Boolean))].sort()
  const bad = post.link && !isWebLink(post.link)
  return (
    <div class="fields">
      <label>Ссылка<input type="url" inputMode="url" placeholder="https://" value={post.link}
        onInput={(e) => patch('posts', post.id, { link: e.currentTarget.value.trim() })} />
        {bad && <span class="error">Нужна ссылка с https://</span>}</label>
      <label>Доска<input list={`boards-${post.id}`} value={post.board} onInput={(e) => patch('posts', post.id, { board: e.currentTarget.value })} />
        <datalist id={`boards-${post.id}`}>{boards.map((b) => <option key={b} value={b} />)}</datalist></label>
    </div>
  )
}

function Counter({ text, limit }: { text: string; limit?: number }) {
  const length = [...text].length
  return <span class={`counter ${limit && length > limit ? 'over' : ''}`}>{length}{limit ? ` / ${limit}` : ''}</span>
}

/** The link to the App Store goes with the live icon. */
const wantsLive = (reply: Reply, platform: string) => platform === 'threads' && reply.position === 0 && hasStoreLink(reply.text)
  && !(attachmentsByOwner.value.get(reply.id) ?? []).some((a) => fileById.value.get(a.file_id)?.mime.startsWith('video/'))

function ReplyBlock({ reply, platform }: { reply: Reply; platform: string }) {
  const live = files.value.find((f) => LIVE_ICON.test(f.name) && f.mime.startsWith('video/'))
  return (
    <section class="reply">
      <div class="reply-head">
        <input aria-label="Название ответа" value={reply.label} onInput={(e) => patch('replies', reply.id, { label: e.currentTarget.value })} />
        <button type="button" class="round" aria-label={`Удалить «${reply.label}»`} onClick={() => {
          if (!reply.text || confirm('Удалить этот ответ?')) void attempt(() => remove('replies', reply.id))
        }}><Icon name="trash" size={16} /></button>
      </div>
      <TextArea class="text" label={reply.label || 'Ответ'} placeholder="Текст ответа" value={reply.text} onInput={(text) => patch('replies', reply.id, { text })} />
      <Counter text={reply.text} limit={TEXT_LIMITS[platform]} />
      {wantsLive(reply, platform) && (live
        ? <button type="button" class="nudge" onClick={() => attempt(() => attach(live, { reply_id: reply.id }))}><Icon name="film" size={16} />Прикрепить живую иконку</button>
        : <p class="nudge">К ссылке нужна живая иконка: загрузи cluppi-icon-live.mp4 в «Файлы»</p>)}
      <div class="row">
        <CopyButton text={reply.text}>Копировать ответ</CopyButton>
        <Attachments owner={{ reply_id: reply.id }} />
      </div>
    </section>
  )
}

function MarkPublished({ post, onDone }: { post: Post; onDone: () => void }) {
  const start = post.published_at ? kyivFromISO(post.published_at)
    : post.date < kyivNow().day && post.time ? { day: post.date, time: post.time } : kyivNow()
  const [url, setUrl] = useState(post.published_url ?? '')
  const [day, setDay] = useState(start.day)
  const [time, setTime] = useState(start.time)
  return (
    <form class="published" onSubmit={(e) => {
      e.preventDefault()
      const link = url.trim()
      if (link && !isWebLink(link)) return say('Ссылка должна начинаться с https://', true)
      patch('posts', post.id, { status: 'published', published_url: link || null, published_at: kyivToISO(day, time) })
      onDone()
    }}>
      <label class="full">Ссылка на пост<input type="url" inputMode="url" placeholder="https://" value={url} onInput={(e) => setUrl(e.currentTarget.value)} /></label>
      <label>Вышел<input type="date" required value={day} onInput={(e) => setDay(e.currentTarget.value)} /></label>
      <label>Время, Киев<input type="time" required value={time} onInput={(e) => setTime(e.currentTarget.value)} /></label>
      <div class="row full"><button class="primary">Сохранить</button><button type="button" onClick={onDone}>Отмена</button></div>
    </form>
  )
}

function Published({ post }: { post: Post }) {
  const saved = metricsByPost.value.get(post.id)
  const [draft, setDraft] = useState<Partial<Record<MetricKey, string>>>({})
  const value = (k: MetricKey) => draft[k] ?? (saved?.[k] ?? '').toString()
  const at = post.published_at ? kyivFromISO(post.published_at) : null
  const rate = saved && engagement(saved)
  return (
    <details class="numbers">
    <summary>{[at && `Вышел ${at.day.split('-').reverse().slice(0, 2).join('.')} в ${at.time}`, saved?.views != null && `${saved.views.toLocaleString('ru-RU')} просмотров`].filter(Boolean).join(' · ') || 'Цифры'}</summary>
    {post.status === 'published' && post.account_id.startsWith('threads') && (post.topic_seen
      ? <p class="topic">Тема в Threads: {post.topic_seen}</p>
      : <p class="topic warn">Тег темы не найден: пост, похоже, не попал в комьюнити</p>)}
    <form class="published" onSubmit={(e) => {
      e.preventDefault()
      const numbers = Object.fromEntries((Object.keys(METRIC_NAMES) as MetricKey[]).map((k) => [k, value(k) === '' ? null : Number(value(k))]))
      void attempt(async () => {
        await saveMetrics({ post_id: post.id, captured_on: kyivNow().day, ...numbers as Record<MetricKey, number | null> })
        setDraft({})
        say('Цифры сохранены')
      })
    }}>
      {rate != null && <span class="rate full">Вовлечённость {(rate * 100).toFixed(1).replace('.', ',')}%</span>}
      <div class="metrics full">
        {(Object.keys(METRIC_NAMES) as MetricKey[]).map((k) => (
          <label key={k}>{METRIC_NAMES[k]}<input type="number" inputMode="numeric" min="0" max="2000000000" step="1" value={value(k)}
            onInput={(e) => setDraft({ ...draft, [k]: e.currentTarget.value })} /></label>
        ))}
      </div>
      {Object.keys(draft).length > 0 && <button class="primary">Сохранить цифры</button>}
    </form>
    </details>
  )
}
