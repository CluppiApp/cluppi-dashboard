import { attempt, flush, saveState } from '../lib/store.ts'
import { supabase } from '../lib/supabase.ts'
import { Connections } from './connections.tsx'
import { ImportBox } from './import.tsx'
import { RadarKey } from './radar.tsx'

export function Settings() {
  return (
    <div class="page narrow">
      <h1>Настройки</h1>
      <h2>Threads и Instagram</h2>
      <p class="muted">Токен уходит сразу в закрытое хранилище на сервере, обратно на сайт он не возвращается. Цифры обновляются сами раз в сутки, утром.</p>
      <Connections />
      <p class="muted">TikTok, X, LinkedIn, Snapchat и Pinterest не подключаются: их цифры вводятся в карточке вышедшего поста.</p>
      <h2>YouTube для «Радара»</h2>
      <p class="muted">Ключ нужен, чтобы искать свежие Shorts по твоим хештегам. Он бесплатный и лежит в том же закрытом хранилище.</p>
      <RadarKey />
      <h2>Импорт</h2>
      <p class="muted">План: новые посты добавятся, посты с той же датой, временем и аккаунтом обновятся из файла. Сначала увидишь, что изменится. Идеи: добавятся только новые.</p>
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
