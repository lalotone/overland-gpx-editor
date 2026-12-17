import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ESCAPE_PRIORITY, useEscapeDismiss } from './useEscapeDismiss'
import './Dialog.css'

/** A small modal. The native element keeps focus inside and gives it back. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const element = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = element.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  useEscapeDismiss(true, onClose, ESCAPE_PRIORITY.modal)
  return (
    <dialog
      ref={element}
      className="app-dialog"
      aria-label={title}
      onCancel={event => { event.preventDefault(); onClose() }}
      onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}
    >
      <div className="app-dialog-body">
        <h3>{title}</h3>
        {children}
      </div>
    </dialog>
  )
}

/** Asks for a name. `onSubmit` throws to say why that name will not do. */
export function NameDialog({ title, label, initial, submitLabel, note, onSubmit, onClose }: {
  title: string
  label: string
  initial: string
  submitLabel: string
  note?: string
  onSubmit: (name: string) => Promise<void>
  onClose: () => void
}) {
  const [name, setName] = useState(initial)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <Dialog title={title} onClose={onClose}>
      <form
        onSubmit={event => {
          event.preventDefault()
          if (busy || !name.trim()) return
          setBusy(true)
          setError('')
          onSubmit(name.trim()).catch(cause => {
            setError((cause as Error).message)
            setBusy(false)
          })
        }}
      >
        <label className="app-dialog-field">
          {label}
          <input
            type="text"
            autoFocus
            value={name}
            aria-invalid={error ? true : undefined}
            onFocus={event => event.target.select()}
            onChange={event => { setName(event.target.value); setError('') }}
          />
        </label>
        {error ? <p className="app-dialog-error" role="alert">{error}</p> : note && <p className="app-dialog-note">{note}</p>}
        <div className="app-dialog-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-success" disabled={busy || !name.trim()}>{submitLabel}</button>
        </div>
      </form>
    </Dialog>
  )
}
