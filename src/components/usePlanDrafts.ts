import { useCallback, useEffect, useRef, useState } from 'react'
import {
  CURRENT_DRAFT, DraftRequestError, decodePlanDraft, deleteDraft, listDrafts, newDraftId, saveDraft,
} from '../lib/drafts'
import type { PlanDraft, StoredDraft } from '../lib/drafts'

const LOCAL_KEY = 'gpx-unsaved-plan'
const AUTOSAVE_MS = 500

/**
 * Where the plan on screen is kept. It follows the first answer from the
 * backend and stays there: browser storage is shared by everyone who signs in
 * on this browser, so it is used only when there is no backend at all.
 */
type Store = 'loading' | 'server' | 'browser' | 'none'

function readLocal(): PlanDraft | null {
  try {
    return decodePlanDraft(JSON.parse(localStorage.getItem(LOCAL_KEY) ?? 'null'))
  } catch {
    return null
  }
}

/** Named drafts, plus keeping `current` (null when empty) across a reload. */
export function usePlanDrafts(
  base: string,
  current: PlanDraft | null,
  onRestore: (plan: PlanDraft) => void,
  onError: (message: string) => void,
) {
  const [drafts, setDrafts] = useState<StoredDraft[]>([])
  const [store, setStore] = useState<Store>('loading')
  const restore = useRef(onRestore)
  restore.current = onRestore
  const report = useRef(onError)
  report.current = onError
  const latest = useRef(current)
  latest.current = current
  /** What the autosave slot holds, so an unchanged plan is not written again. */
  const kept = useRef('null')

  const refresh = useCallback(async () => {
    const all = await listDrafts(base)
    setDrafts(all.filter(draft => draft.id !== CURRENT_DRAFT))
    return all
  }, [base])

  useEffect(() => {
    let cancelled = false
    const settle = (next: Store, plan: PlanDraft | null) => {
      if (cancelled) return
      if (plan && !latest.current) {
        kept.current = JSON.stringify(plan)
        restore.current(plan)
      }
      setStore(next)
    }
    refresh()
      .then(all => settle('server', all.find(draft => draft.id === CURRENT_DRAFT)?.plan ?? null))
      .catch(error => {
        const refused = error instanceof DraftRequestError && (error.status === 401 || error.status === 403)
        settle(refused ? 'none' : 'browser', refused ? null : readLocal())
      })
    return () => { cancelled = true }
  }, [refresh])

  const serialized = JSON.stringify(current)
  const writes = useRef(Promise.resolve())
  const failed = useRef(false)
  useEffect(() => {
    if (store === 'loading' || store === 'none') return
    const timer = window.setTimeout(() => {
      // In order, so a slow earlier save never replaces a newer one.
      writes.current = writes.current.then(async () => {
        if (kept.current === serialized) return
        try {
          const plan = JSON.parse(serialized) as PlanDraft | null
          if (store === 'browser') {
            if (plan) localStorage.setItem(LOCAL_KEY, serialized)
            else localStorage.removeItem(LOCAL_KEY)
          } else if (plan) await saveDraft(base, CURRENT_DRAFT, plan)
          else await deleteDraft(base, CURRENT_DRAFT)
          kept.current = serialized
          failed.current = false
        } catch {
          // Once per outage: this runs after every change.
          if (!failed.current) report.current('Your plan is not being kept. Save it before closing this page.')
          failed.current = true
        }
      })
    }, AUTOSAVE_MS)
    return () => window.clearTimeout(timer)
  }, [base, serialized, store])

  const save = useCallback(async (plan: PlanDraft, id = newDraftId()) => {
    await saveDraft(base, id, { ...plan, draftId: undefined })
    await refresh()
    return id
  }, [base, refresh])
  const remove = useCallback(async (id: string) => {
    await deleteDraft(base, id)
    setDrafts(previous => previous.filter(draft => draft.id !== id))
  }, [base])

  return { drafts, available: store === 'server', refresh, save, remove }
}
