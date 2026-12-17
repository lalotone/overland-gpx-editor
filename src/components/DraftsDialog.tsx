import { draftSummary } from '../lib/drafts'
import type { StoredDraft } from '../lib/drafts'
import { Dialog } from './Dialog'

export default function DraftsDialog({ drafts, onOpen, onRename, onDelete, onClose }: {
  drafts: StoredDraft[]
  onOpen: (draft: StoredDraft) => void
  onRename: (draft: StoredDraft) => void
  onDelete: (draft: StoredDraft) => void
  onClose: () => void
}) {
  return (
    <Dialog title="Drafts" onClose={onClose}>
      {drafts.length === 0 && (
        <p className="app-dialog-note">No drafts yet. Save one from the planner to come back to it later.</p>
      )}
      <ul className="draft-list">
        {drafts.map(draft => (
          <li className="draft-row" key={draft.id}>
            <button className="draft-open" onClick={() => onOpen(draft)}>
              <strong>{draft.plan.name}</strong>
              <small>
                {draftSummary(draft.plan)} · {new Date(draft.updatedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}
              </small>
            </button>
            <button className="btn btn-ghost btn-sm" aria-label={`Rename ${draft.plan.name}`} onClick={() => onRename(draft)}>Rename</button>
            <button className="btn btn-danger btn-sm" aria-label={`Delete ${draft.plan.name}`} onClick={() => onDelete(draft)}>Delete</button>
          </li>
        ))}
      </ul>
      <div className="app-dialog-actions">
        <button className="btn btn-ghost" onClick={onClose}>Close</button>
      </div>
    </Dialog>
  )
}
