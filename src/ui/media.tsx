import { useEffect, useState } from 'preact/hooks'
import type { Attachment, FileRow } from '../lib/domain.ts'
import { attach, download, moveEarlier, ownerId, previewUrl, uploadFile, uploads, type Owner } from '../lib/media.ts'
import { attachmentsByOwner, attempt, fileById, files, remove } from '../lib/store.ts'
import { Dialog } from './controls.tsx'
import { Icon } from './icons.tsx'

export const sizeText = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} КБ` : `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} МБ`

export function Preview({ file, controls }: { file: FileRow; controls?: boolean }) {
  const [url, setUrl] = useState('')
  const [broken, setBroken] = useState(false)
  useEffect(() => {
    let alive = true
    setUrl(''); setBroken(false)
    void previewUrl(file.path).then((u) => { if (alive) u ? setUrl(u) : setBroken(true) })
    return () => { alive = false }
  }, [file.path])
  const video = file.mime.startsWith('video/')
  if (broken) return <span class="preview none"><Icon name={video ? 'film' : 'image'} /></span>
  if (!url) return <span class="preview none" />
  return video
    // The small shift makes phones draw the first frame.
    ? <video class="preview" src={`${url}#t=0.1`} preload="metadata" muted playsInline controls={controls} onError={() => setBroken(true)} />
    : <img class="preview" src={url} alt={file.name} loading="lazy" onError={() => setBroken(true)} />
}

export function Attachments({ owner }: { owner: Owner }) {
  const [picking, setPicking] = useState(false)
  const [open, setOpen] = useState<FileRow | null>(null)
  const list = attachmentsByOwner.value.get(ownerId(owner)) ?? []
  return (
    <>
      {list.length > 0 && <ul class="thumbs">
        {list.map((a: Attachment, i) => {
          const file = fileById.value.get(a.file_id)
          return file && (
            <li key={a.id}>
              <button type="button" class="thumb" onClick={() => setOpen(file)} title={file.name}>
                <Preview file={file} />{file.mime.startsWith('video/') && <span class="play"><Icon name="film" size={16} /></span>}
              </button>
              {i > 0 && <button type="button" class="mini before" aria-label={`Поставить «${file.name}» раньше`}
                onClick={() => attempt(() => moveEarlier(a, list[i - 1]))}><Icon name="left" size={14} /></button>}
              <button type="button" class="mini" aria-label={`Открепить «${file.name}»`}
                onClick={() => attempt(() => remove('attachments', a.id))}><Icon name="close" size={14} /></button>
            </li>
          )
        })}
      </ul>}
      <button type="button" onClick={() => setPicking(true)}><Icon name="clip" size={16} />Прикрепить файл</button>
      {picking && <FilePicker owner={owner} onClose={() => setPicking(false)} />}
      {open && <Dialog title={open.name} onClose={() => setOpen(null)}>
        <div class="big"><Preview file={open} controls /></div>
        <button type="button" onClick={() => attempt(() => download(open))}><Icon name="down" size={16} />Скачать оригинал</button>
      </Dialog>}
    </>
  )
}

function FilePicker({ owner, onClose }: { owner: Owner; onClose: () => void }) {
  const [search, setSearch] = useState('')
  const attached = new Set((attachmentsByOwner.value.get(ownerId(owner)) ?? []).map((a) => a.file_id))
  const shown = files.value.filter((f) => f.name.toLowerCase().includes(search.trim().toLowerCase())).reverse()
  return (
    <Dialog title="Прикрепить файл" onClose={onClose} wide>
      <DropZone onFiles={async (picked) => {
        for (const file of picked) {
          const row = await uploadFile(file)
          if (row) await attempt(() => attach(row, owner))
        }
      }} />
      <UploadList />
      {files.value.length > 0 && <>
        <input type="search" placeholder="Найти по имени" aria-label="Найти по имени" value={search} onInput={(e) => setSearch(e.currentTarget.value)} />
        <ul class="pick">
          {shown.map((f) => (
            <li key={f.id}><button type="button" disabled={attached.has(f.id)}
              onClick={async () => { if (await attempt(() => attach(f, owner))) onClose() }}>
              <Preview file={f} /><span>{f.name}</span>{attached.has(f.id) && <small>уже здесь</small>}
            </button></li>
          ))}
        </ul>
      </>}
    </Dialog>
  )
}

export function DropZone({ onFiles, accept = 'image/*,video/*', text = 'Перетащи фото или видео сюда или выбери' }: {
  onFiles: (files: File[]) => void; accept?: string; text?: string
}) {
  const [over, setOver] = useState(false)
  return (
    <label class={`drop ${over ? 'over' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); onFiles([...(e.dataTransfer?.files ?? [])]) }}>
      <input type="file" multiple accept={accept} onChange={(e) => {
        const picked = [...(e.currentTarget.files ?? [])]
        e.currentTarget.value = '' // the same file can be chosen again
        onFiles(picked)
      }} />
      <Icon name="plus" /><span>{text}</span>
    </label>
  )
}

export function UploadList() {
  if (!uploads.value.length) return null
  return (
    <ul class="uploads" aria-label="Загрузки">
      {uploads.value.map((u) => (
        <li key={u.id}>
          <span class="name">{u.name}</span>
          {u.error
            ? <><span class="error">{u.error}</span><button type="button" class="round" aria-label="Убрать"
                onClick={() => (uploads.value = uploads.value.filter((x) => x.id !== u.id))}><Icon name="close" size={14} /></button></>
            : <><progress value={u.part} max={1} /><span class="num">{Math.round(u.part * 100)}%</span></>}
        </li>
      ))}
    </ul>
  )
}
