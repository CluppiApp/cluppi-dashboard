import { useEffect, useRef, useState } from 'preact/hooks'
import { dayMonth } from '../lib/dates.ts'
import { accountName } from '../lib/domain.ts'
import { readSeed, type PlanRow } from '../lib/seed.ts'
import { accountById, attempt, importIdeas, importPlan, postById, say, type PlanOutcome } from '../lib/store.ts'
import { Dialog } from '../ui/controls.tsx'
import { Icon } from '../ui/icons.tsx'
import { DropZone } from '../ui/media.tsx'

interface PlanFile { name: string; rows: PlanRow[]; skipped: number; unknown: string[] }

const message = (e: unknown) => (e as { message?: string }).message ?? 'Не получилось'

/** «Импорт JSON» of the content plan. */
export function ImportButton() {
  const input = useRef<HTMLInputElement>(null)
  const [plan, setPlan] = useState<PlanFile | null>(null)
  return (
    <>
      <button type="button" onClick={() => input.current?.click()}><Icon name="down" size={16} />Импорт JSON</button>
      <input ref={input} class="import-file" type="file" accept=".json,application/json" hidden onChange={async (e) => {
        const field = e.currentTarget, file = field.files?.[0]
        if (!file) return
        await attempt(async () => {
          const seed = readSeed(await file.text())
          if (seed.type === 'ideas') throw new Error('Это файл идей, его загружают в «Настройках»')
          setPlan({ name: file.name, ...seed })
        })
        field.value = '' // the same file can be picked again
      }} />
      {plan && <PlanImport plan={plan} onClose={() => setPlan(null)} />}
    </>
  )
}

/** The files stay out of the site: the owner gives them here, straight into the closed database. */
export function ImportBox() {
  const [lines, setLines] = useState<string[]>([])
  const [plans, setPlans] = useState<PlanFile[]>([])
  const [busy, setBusy] = useState(false)
  return (
    <div class="import">
      <DropZone accept=".json,application/json" text={busy ? 'Загружаю…' : 'Перетащи plan-seed.json и ideas-seed.json или выбери'}
        onFiles={async (picked) => {
          if (busy) return
          setBusy(true)
          const report: string[] = [], found: PlanFile[] = []
          for (const file of picked) {
            try {
              const seed = readSeed(await file.text())
              if (seed.type === 'plan') { found.push({ name: file.name, ...seed }); continue }
              const added = await importIdeas(seed.rows)
              const skipped = seed.rows.length - added
              report.push(`${file.name}: добавлено ${added}${skipped ? `, уже были ${skipped}` : ''}`)
            } catch (e) { report.push(`${file.name}: ничего не добавлено. ${message(e)}`) }
          }
          setLines(report)
          setPlans(found)
          setBusy(false)
        }} />
      {lines.map((l) => <p key={l} role="status">{l}</p>)}
      {plans[0] && <PlanImport key={plans[0].name} plan={plans[0]} onClose={() => setPlans((p) => p.slice(1))} />}
    </div>
  )
}

const FIELD_NAMES: Record<string, string> = {
  kind: 'тип', format: 'формат', title: 'заголовок', text: 'текст', link: 'ссылка', board: 'доска', media_note: 'медиа',
  hint: 'подсказка', status: 'статус', published_url: 'ссылка на пост', replies: 'ответы',
}
const LEFT_ALONE = {
  same: 'Без изменений', out: 'Уже вышли, не трогаю', moved: 'Уже в плане, но перенесены на другое время, не трогаю', repeat: 'Повторы внутри файла',
} as const

/** Shows what the file will do. Nothing is written before the press. */
function PlanImport({ plan, onClose }: { plan: PlanFile; onClose: () => void }) {
  const [outcome, setOutcome] = useState<PlanOutcome[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { importPlan(plan.rows, true).then(setOutcome, (e) => setError(message(e))) }, [])
  const count = (action: PlanOutcome['action'], list = outcome) => list?.filter((o) => o.action === action).length ?? 0
  const nothing = !count('add') && !count('update')
  return (
    <Dialog title="Импорт плана" onClose={onClose}>
      <p class="muted">{plan.name}</p>
      {error && <p class="error" role="alert">{error}</p>}
      {!outcome && !error && <p role="status">Сравниваю с планом…</p>}
      {outcome && <>
        <div class="sums" role="status"><span>Добавится <b>{count('add')}</b></span><span>Обновится <b>{count('update')}</b></span></div>
        <Outcomes title="Новые посты" action="add" plan={plan} outcome={outcome} />
        <Outcomes title="Что обновится" action="update" plan={plan} outcome={outcome} />
        {(Object.keys(LEFT_ALONE) as (keyof typeof LEFT_ALONE)[]).map((a) => count(a) > 0 && <p key={a} class="muted">{LEFT_ALONE[a]}: {count(a)}</p>)}
        {plan.skipped > 0 && <p class="muted">Пропущены, их аккаунт убран из дашборда: {plan.skipped}</p>}
        {plan.unknown.length > 0 && <p class="nudge">Этих полей дашборд не знает, они не загрузятся: {plan.unknown.join(', ')}</p>}
        <p class="muted">Импорт ничего не удаляет.</p>
      </>}
      <div class="row">
        <button type="button" class="primary" disabled={busy || !outcome || nothing} onClick={async () => {
          setBusy(true)
          const ok = await attempt(async () => {
            const done = await importPlan(plan.rows, false)
            say(`Добавлено ${count('add', done)}, обновлено ${count('update', done)}`)
          })
          setBusy(false)
          if (ok) onClose()
        }}>{busy ? 'Загружаю…' : outcome && nothing ? 'Менять нечего' : 'Импортировать'}</button>
        <button type="button" disabled={busy} onClick={onClose}>Отмена</button>
      </div>
    </Dialog>
  )
}

function Outcomes({ title, action, plan, outcome }: { title: string; action: 'add' | 'update'; plan: PlanFile; outcome: PlanOutcome[] }) {
  const list = outcome.flatMap((o, i) => (o.action === action ? [{ o, row: plan.rows[i] }] : []))
  if (!list.length) return null
  const cut = (s = '') => (s.length > 90 ? `${s.slice(0, 90)}…` : s)
  return (
    <details>
      <summary>{title}</summary>
      <ul class="outcomes">{list.map(({ o, row }, i) => {
        const now = o.id ? postById.value.get(o.id) : undefined
        return (
          <li key={i}>
            <b>{dayMonth(row.date)} {row.time ?? row.time_note} · {accountName(accountById.value.get(row.account_id)!)}</b>
            {o.changes.includes('text') && now?.text && <span class="muted">Было: {cut(now.text)}</span>}
            <span>{cut(row.title || row.text || now?.text || row.media_note) || 'Без текста'}</span>
            {o.changes.length > 0 && <span class="muted">Меняется: {o.changes.map((c) => FIELD_NAMES[c]).join(', ')}</span>}
          </li>
        )
      })}</ul>
    </details>
  )
}
