import { useState } from 'preact/hooks'
import { dayMonth, kyivFromISO } from '../lib/dates.ts'
import { accountName, type Account } from '../lib/domain.ts'
import { attempt, callStats, connections, loadAll, metaAccounts, say, syncAll, syncing } from '../lib/store.ts'

const when = (iso: string) => { const k = kyivFromISO(iso); return `${dayMonth(k.day)} в ${k.time}` }

export function Connections() {
  return <div>{metaAccounts.value.map((a) => <ConnectionRow key={a.id} account={a} />)}</div>
}

function ConnectionRow({ account }: { account: Account }) {
  const [token, setToken] = useState('')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const c = connections.value.find((x) => x.account_id === account.id)
  const run = async (work: () => Promise<unknown>) => { setBusy(true); await attempt(work); setBusy(false) }
  return (
    <section class="connection">
      <div class="title"><b>{accountName(account)}</b>{c ? <span class={c.error ? 'error' : 'ok'}>{c.error ? 'Ошибка' : 'Подключён'}</span> : <span class="muted">Не подключён</span>}</div>
      {c && <p class="muted">
        {c.synced_at ? `Обновлён ${when(c.synced_at)}` : 'Ещё не обновлялся'}
        {c.result && `: постов ${c.result.posts}, отмечено вышедшими ${c.result.marked}, добавлено мимо плана ${c.result.added}${c.result.missed ? `, без цифр ${c.result.missed}` : ''}`}.
        {' '}{c.expires_at ? `Токен до ${dayMonth(kyivFromISO(c.expires_at).day)}, продлевается сам.` : 'Новый токен понадобится, только если здесь появится ошибка.'}
      </p>}
      {c?.error && <p class="error">{c.error}</p>}
      {(open || !c) && <form class="ref" onSubmit={(e) => {
        e.preventDefault()
        void run(async () => {
          await callStats({ action: 'connect', account_id: account.id, token })
          setToken(''); setOpen(false)
          await loadAll()
          say('Подключён, собираю цифры…')
          await syncAll(account.id)
        })
      }}>
        <input type="password" autocomplete="off" required placeholder="Токен из Meta" aria-label={`Токен для ${accountName(account)}`} value={token} onInput={(e) => setToken(e.currentTarget.value)} />
        <button class="primary" disabled={busy}>{busy ? 'Проверяю…' : 'Подключить'}</button>
      </form>}
      {c && <div class="row">
        <button type="button" disabled={syncing.value || busy} onClick={() => run(async () => {
          const failed = await syncAll(account.id)
          if (!failed.length) say('Цифры обновлены')
        })}>{syncing.value ? 'Обновляю…' : 'Обновить'}</button>
        {!open && <button type="button" onClick={() => setOpen(true)}>Заменить токен</button>}
        <button type="button" class="danger" disabled={busy} onClick={() => {
          if (confirm('Отключить аккаунт и удалить его токен? Собранные цифры останутся.')) void run(async () => { await callStats({ action: 'disconnect', account_id: account.id }); await loadAll() })
        }}>Отключить</button>
      </div>}
    </section>
  )
}
