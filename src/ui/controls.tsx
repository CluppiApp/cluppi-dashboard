import type { ComponentChildren } from 'preact'
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks'
import { accountName } from '../lib/domain.ts'
import { accounts, say } from '../lib/store.ts'
import { Icon } from './icons.tsx'

/** A text field as tall as its text. */
export function TextArea({ value, onInput, label, placeholder, class: cls = '' }: {
  value: string; onInput: (v: string) => void; label: string; placeholder?: string; class?: string
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const fit = () => {
    const el = ref.current
    if (!el) return // the last call of the watcher comes after the field is gone
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px` // with the border
  }
  useLayoutEffect(fit, [value])
  useEffect(() => {
    // A field in a dialog gets its width only when the dialog opens; a turned phone changes it too.
    let width = 0
    const watch = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width !== width) { width = entry.contentRect.width; fit() }
    })
    watch.observe(ref.current!)
    return () => watch.disconnect()
  }, [])
  return <textarea ref={ref} rows={1} class={cls} aria-label={label} placeholder={placeholder} value={value}
    onInput={(e) => onInput(e.currentTarget.value)} />
}

export function Select({ value, options, onChange, label, class: cls = '' }: {
  value: string; options: Record<string, string>; onChange: (v: string) => void; label: string; class?: string
}) {
  return (
    <select class={cls} aria-label={label} title={label} value={value} onChange={(e) => onChange(e.currentTarget.value)}>
      {Object.entries(options).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </select>
  )
}

export const accountOptions = () => Object.fromEntries(accounts.value.map((a) => [a.id, accountName(a)]))

export async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); say('Скопировано') } catch { say('Браузер не дал скопировать', true) }
}

export const CopyButton = ({ text, children }: { text: string; children: ComponentChildren }) => (
  <button type="button" disabled={!text} onClick={() => copyText(text)}><Icon name="copy" size={16} />{children}</button>
)

/** Closes by Esc, by the cross and by a click outside. */
export function Dialog({ title, onClose, wide, children }: {
  title: string; onClose: () => void; wide?: boolean; children: ComponentChildren
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return (
    <dialog ref={ref} class={wide ? 'wide' : ''} aria-label={title} onClose={(e) => { if (e.target === ref.current) onClose() }}
      onMouseDown={(e) => { if (e.target === ref.current) ref.current?.close() }}>
      <div class="dialog-body">
        <header><h2>{title}</h2>
          <button type="button" class="round" aria-label="Закрыть" onClick={() => ref.current?.close()}><Icon name="close" /></button></header>
        {children}
      </div>
    </dialog>
  )
}
