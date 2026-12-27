import { attempt, flush, saveState } from '../lib/store.ts'
import { supabase } from '../lib/supabase.ts'
import { Connections } from './connections.tsx'
import { ImportBox } from './import.tsx'

export function Settings() {
  return (
    <div class="page narrow">
      <h1>Настройки</h1>
      <h2>Threads и Instagram</h2>
      <p class="muted">Токен уходит сразу в закрытое хранилище на сервере, обратно на сайт он не возвращается. Цифры обновляются сами раз в сутки, утром.</p>
      <Connections />
      <p class="muted">TikTok, X, LinkedIn и Snapchat не подключаются: их цифры вводятся в карточке вышедшего поста.</p>
      <h2>Импорт</h2>
      <p class="muted">Повторный импорт того же файла ничего не удвоит и не тронет посты, которые ты уже правил.</p>
      <ImportBox />
      <button type="button" onClick={() => attempt(async () => {
        await flush()
        if (saveState.value === 'error' && !confirm('Есть несохранённые правки. Выйти и потерять их?')) return
        await supabase.auth.signOut({ scope: 'local' })
        location.reload() // nothing of the data stays in memory
      })}>Выйти</button>
    </div>
  )
}
