import { accountName } from '../lib/domain.ts'
import { accounts, attempt, flush, saveState } from '../lib/store.ts'
import { supabase } from '../lib/supabase.ts'
import { ImportBox } from './import.tsx'

export function Settings() {
  return (
    <div class="page narrow">
      <h1>Настройки</h1>
      <h2>Импорт</h2>
      <p class="muted">Повторный импорт того же файла ничего не удвоит и не тронет посты, которые ты уже правил.</p>
      <ImportBox />
      <h2>Аккаунты</h2>
      <ul class="plain">{accounts.value.map((a) => <li key={a.id}>{accountName(a)}<span class="muted">{a.lang}</span></li>)}</ul>
      <p class="muted">Подключение Threads и Instagram появится на этапе 2.</p>
      <button type="button" onClick={() => attempt(async () => {
        await flush()
        if (saveState.value === 'error' && !confirm('Есть несохранённые правки. Выйти и потерять их?')) return
        await supabase.auth.signOut({ scope: 'local' })
        location.reload() // nothing of the data stays in memory
      })}>Выйти</button>
    </div>
  )
}
