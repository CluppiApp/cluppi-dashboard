import { signal } from '@preact/signals'
import { Upload } from 'tus-js-client'
import type { Attachment, FileRow } from './domain.ts'
import { activeUploads, attachments, attachmentsByOwner, insert, remove } from './store.ts'
import { supabase, SUPABASE_KEY, SUPABASE_URL } from './supabase.ts'

export const MAX_SIZE = 300 * 1024 * 1024
export const uploads = signal<{ id: string; name: string; part: number; error?: string }[]>([])

const BY_EXTENSION: Record<string, string> = {
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', heic: 'image/heic', heif: 'image/heif',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
}
const mimeOf = (file: File) => file.type || BY_EXTENSION[file.name.split('.').pop()?.toLowerCase() ?? ''] || ''

/** Uploads the original as it is, in parts, and survives a short loss of the network. */
export async function uploadFile(file: File): Promise<FileRow | null> {
  const id = crypto.randomUUID()
  const track = (changes: { part?: number; error?: string }) =>
    (uploads.value = uploads.value.map((u) => (u.id === id ? { ...u, ...changes } : u)))
  uploads.value = [...uploads.value, { id, name: file.name, part: 0 }]

  const mime = mimeOf(file)
  if (!/^(image|video)\//.test(mime)) { track({ error: 'Нужно фото или видео' }); return null }
  if (file.size > MAX_SIZE) { track({ error: 'Файл больше 300 МБ' }); return null }

  activeUploads.value++
  try {
    const { data } = await supabase.auth.getSession()
    const user = data.session?.user.id
    if (!user) throw new Error('Нужно войти заново')
    const extension = file.name.match(/\.([a-z0-9]{1,5})$/i)?.[0].toLowerCase() ?? ''
    const path = `${user}/${id}${extension}`
    await new Promise<void>((resolve, reject) => {
      new Upload(file, {
        endpoint: `${SUPABASE_URL}/storage/v1/upload/resumable`,
        retryDelays: [0, 3000, 5000, 10000, 20000],
        chunkSize: 6 * 1024 * 1024, // Supabase takes parts of exactly this size
        uploadDataDuringCreation: true,
        storeFingerprintForResuming: false,
        headers: { apikey: SUPABASE_KEY },
        // Asked before every part: a long upload outlives one access token.
        async onBeforeRequest(request) {
          const { data } = await supabase.auth.getSession()
          request.setHeader('Authorization', `Bearer ${data.session?.access_token}`)
        },
        metadata: { bucketName: 'media', objectName: path, contentType: mime, cacheControl: '3600' },
        onProgress: (sent, total) => track({ part: total ? sent / total : 0 }),
        onSuccess: () => resolve(),
        onError: reject,
      }).start()
    })
    try {
      const row = await insert('files', { path, name: file.name, mime, size: file.size })
      uploads.value = uploads.value.filter((u) => u.id !== id)
      return row
    } catch (e) {
      await supabase.storage.from('media').remove([path]) // no lost files without a row
      throw e
    }
  } catch (e) {
    const text = String((e as Error)?.message ?? e)
    track({ error: /413|exceeded the maximum/i.test(text) ? 'Файл больше лимита проекта Supabase' : `Не загрузился: ${text.slice(0, 140)}` })
    return null
  } finally {
    activeUploads.value--
  }
}

export async function deleteFile(file: FileRow) {
  const { error } = await supabase.storage.from('media').remove([file.path])
  if (error) throw error
  await remove('files', file.id)
}

export type Owner = { post_id: string } | { reply_id: string } | { idea_id: string }
export const ownerId = (o: Owner) => Object.values(o)[0] as string

export async function attach(file: FileRow, owner: Owner) {
  const there = attachmentsByOwner.value.get(ownerId(owner)) ?? []
  if (there.some((a) => a.file_id === file.id)) return
  await insert('attachments', { file_id: file.id, ...owner, position: (there.at(-1)?.position ?? -1) + 1 })
}

/** Swaps a file with the one before it: the order of the slides of a carousel. */
export async function moveEarlier(a: Attachment, before: Attachment) {
  for (const [row, position] of [[a, before.position], [before, a.position]] as const) {
    const { error } = await supabase.from('attachments').update({ position }).eq('id', row.id)
    if (error) throw error
    attachments.value = attachments.value.map((x) => (x.id === row.id ? { ...x, position } : x))
  }
}

// Links for previews live an hour; those asked for together go in one request.
const links = new Map<string, { url: Promise<string>; until: number }>()
let batch: { path: string; done: (url: string) => void }[] = []

export function previewUrl(path: string): Promise<string> {
  const known = links.get(path)
  if (known && known.until > Date.now()) return known.url
  const url = new Promise<string>((done) => {
    if (!batch.length) setTimeout(async () => {
      const asked = batch
      batch = []
      const { data } = await supabase.storage.from('media').createSignedUrls(asked.map((b) => b.path), 3600)
      asked.forEach((b, i) => {
        const signed = data?.[i]?.signedUrl ?? ''
        if (!signed) links.delete(b.path)
        b.done(signed)
      })
    })
    batch.push({ path, done })
  })
  links.set(path, { url, until: Date.now() + 50 * 60_000 })
  return url
}

export async function download(file: FileRow) {
  const { data, error } = await supabase.storage.from('media').createSignedUrl(file.path, 300, { download: file.name })
  if (error) throw error
  const a = document.createElement('a')
  a.href = data.signedUrl
  a.click()
}
