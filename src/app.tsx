import type { Session } from '@supabase/supabase-js'
import { signal } from '@preact/signals'
import { useEffect, useRef, useState } from 'preact/hooks'
import { loadAll, loaded, flush, saveState, toast } from './lib/store.ts'
import { supabase, SUPABASE_KEY, SUPABASE_URL } from './lib/supabase.ts'
import { Icon, type IconName } from './ui/icons.tsx'
import { UploadList } from './ui/media.tsx'
import { Files } from './views/files.tsx'
import { Ideas } from './views/ideas.tsx'
import { Login } from './views/login.tsx'
import { Plan } from './views/plan.tsx'
import { Settings } from './views/settings.tsx'

const SECTIONS: { id: string; name: string; icon: IconName; view?: () => preact.JSX.Element }[] = [
  { id: 'plan', name: 'Контент-план', icon: 'calendar', view: Plan },
  { id: 'ideas', name: 'Идеи', icon: 'bulb', view: Ideas },
  { id: 'files', name: 'Файлы', icon: 'image', view: Files },
  { id: 'stats', name: 'Статистика', icon: 'chart' }, // stage 2
  { id: 'settings', name: 'Настройки', icon: 'gear', view: Settings },
]

const readRoute = () => location.hash.match(/^#\/(\w+)/)?.[1] ?? 'plan'
export const route = signal(readRoute())
window.addEventListener('hashchange', () => (route.value = readRoute()))

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [failed, setFailed] = useState('')
  const user = session?.user.id

  useEffect(() => {
    if (!SUPABASE_URL || !SUPABASE_KEY) return
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next))
    return () => data.subscription.unsubscribe()
  }, [])

  const load = () => {
    setFailed('')
    loadAll().catch((e) => setFailed(e?.message ?? 'Нет связи с сервером'))
  }
  useEffect(() => { if (user) load() }, [user])

  if (!SUPABASE_URL || !SUPABASE_KEY) return <p class="center">Не заданы VITE_SUPABASE_URL и VITE_SUPABASE_KEY, см. README.</p>
  if (session === undefined) return null
  if (!session) return <Login />

  const section = SECTIONS.find((s) => s.id === route.value && s.view) ?? SECTIONS[0]
  const View = section.view!
  return (
    <div class="shell">
      <nav class="side" aria-label="Разделы">
        <div class="brand"><img src="./icon.png" alt="" width="36" height="36" /><b>Cluppi</b></div>
        {SECTIONS.map((s) => s.view
          ? <a key={s.id} href={`#/${s.id}`} aria-current={s.id === section.id ? 'page' : undefined}><Icon name={s.icon} />{s.id === 'plan' ? <><span class="long">{s.name}</span><span class="short">План</span></> : <span>{s.name}</span>}</a>
          : <span key={s.id} class="soon" title="Появится на этапе 2"><Icon name={s.icon} /><span>{s.name}</span><small>этап 2</small></span>)}
        <SaveState />
      </nav>
      <main>
        {failed
          ? <div class="empty"><p>Данные не загрузились: {failed}</p><button class="primary" onClick={load}>Повторить</button></div>
          : loaded.value ? <View /> : <p class="center">Загружаю…</p>}
      </main>
      <UploadList />
      <Toast />
    </div>
  )
}

function Toast() {
  const ref = useRef<HTMLDivElement>(null)
  const now = toast.value
  // A popover shown anew lies above any open dialog.
  useEffect(() => { ref.current?.hidePopover(); if (now) ref.current?.showPopover() }, [now])
  return <div ref={ref} popover="manual" class={`toast ${now?.bad ? 'bad' : ''}`} role="status">{now?.text}</div>
}

function SaveState() {
  const state = saveState.value
  if (state === 'error') return <button class="save-state bad" onClick={() => void flush()}>Не сохранено. Повторить</button>
  return <span class="save-state" role="status">{state === 'saving' ? 'Сохраняю…' : 'Всё сохранено'}</span>
}
