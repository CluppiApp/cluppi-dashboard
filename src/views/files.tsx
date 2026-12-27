import { dayMonth } from '../lib/dates.ts'
import type { FileRow } from '../lib/domain.ts'
import { deleteFile, download, uploadFile } from '../lib/media.ts'
import { attachmentsByFile, attempt, files, ideas, postById, replies } from '../lib/store.ts'
import { Icon } from '../ui/icons.tsx'
import { DropZone, Preview, sizeText } from '../ui/media.tsx'
import { planDay } from './plan.tsx'

export function Files() {
  return (
    <div class="page">
      <h1>Файлы</h1>
      <DropZone onFiles={async (picked) => { for (const file of picked) await uploadFile(file) }} />
      {!files.value.length && <p class="muted">Медиатека пуста. Начни с cluppi-icon-live.mp4: он нужен в первых ответах со ссылкой.</p>}
      <ul class="library">{[...files.value].reverse().map((f) => <FileCard key={f.id} file={f} />)}</ul>
    </div>
  )
}

function FileCard({ file }: { file: FileRow }) {
  const uses = attachmentsByFile.value.get(file.id) ?? []
  const inPosts = [...new Set(uses.map((a) => a.post_id ?? replies.value.find((r) => r.id === a.reply_id)?.post_id))]
    .flatMap((id) => (id && postById.value.get(id)) || []).sort((a, b) => a.date.localeCompare(b.date))
  const inIdeas = uses.flatMap((a) => (a.idea_id && ideas.value.find((i) => i.id === a.idea_id)) || [])
  return (
    <li class="file">
      <Preview file={file} controls />
      <b title={file.name}>{file.name}</b>
      <span class="muted">{sizeText(file.size)}</span>
      {uses.length === 0 ? <span class="muted">Никуда не прикреплён</span> : <details>
        <summary>Постов: {inPosts.length}{inIdeas.length > 0 && `, идей: ${inIdeas.length}`}</summary>
        <ul>
          {inPosts.map((p) => <li key={p.id}><a href="#/plan" onClick={() => (planDay.value = p.date)}>{dayMonth(p.date)} {p.time ?? ''} {(p.title || p.text).slice(0, 40)}</a></li>)}
          {inIdeas.map((i) => <li key={i.id}><a href="#/ideas">Идея: {i.title}</a></li>)}
        </ul>
      </details>}
      <div class="row">
        <button type="button" onClick={() => attempt(() => download(file))}><Icon name="down" size={16} />Скачать</button>
        <button type="button" class="round danger" aria-label={`Удалить «${file.name}»`} onClick={() => {
          const where = uses.length ? ` Он прикреплён в ${uses.length} местах и пропадёт оттуда.` : ''
          if (confirm(`Удалить «${file.name}» навсегда?${where}`)) void attempt(() => deleteFile(file))
        }}><Icon name="trash" size={16} /></button>
      </div>
    </li>
  )
}
