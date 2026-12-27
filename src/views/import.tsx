import { useState } from 'preact/hooks'
import { readSeed } from '../lib/seed.ts'
import { importRows } from '../lib/store.ts'
import { DropZone } from '../ui/media.tsx'

/** The files stay out of the site: the owner gives them here, straight into the closed database. */
export function ImportBox() {
  const [lines, setLines] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  return (
    <div class="import">
      <DropZone accept=".json,application/json" text={busy ? 'Загружаю…' : 'Перетащи plan-seed.json и ideas-seed.json или выбери'}
        onFiles={async (picked) => {
          if (busy) return
          setBusy(true)
          const report: string[] = []
          for (const file of picked) {
            try {
              const seed = readSeed(await file.text())
              const added = await importRows(seed.type, seed.rows)
              const skipped = seed.rows.length - added
              report.push(`${file.name}: добавлено ${added}${skipped ? `, уже были ${skipped}` : ''}`)
            } catch (e) {
              report.push(`${file.name}: ничего не добавлено. ${(e as { message?: string }).message ?? ''}`)
            }
          }
          setLines(report)
          setBusy(false)
        }} />
      {lines.map((l) => <p key={l} role="status">{l}</p>)}
    </div>
  )
}
