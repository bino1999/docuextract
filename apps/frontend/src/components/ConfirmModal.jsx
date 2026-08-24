import { useEffect, useRef } from 'react'

// Styled stand-in for window.confirm() so destructive actions match the app's
// dark-theme modal/toast language instead of popping the browser's native dialog.
export default function ConfirmModal({ title, message, confirmLabel = 'Delete', danger = true, onConfirm, onCancel }) {
  const confirmRef = useRef(null)

  useEffect(() => {
    confirmRef.current?.focus()
    function onKeyDown(e) {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onCancel])

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4" onClick={onCancel}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="bg-surface-card border border-surface-border rounded-lg w-full max-w-sm"
      >
        <div className="px-5 py-4">
          <h2 id="confirm-modal-title" className="text-sm font-medium text-white mb-2">{title}</h2>
          <p className="text-xs text-white/50 leading-relaxed">{message}</p>
        </div>
        <div className="px-5 py-3 border-t border-surface-border flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="text-xs font-medium px-3 py-1.5 rounded bg-white/5 border border-white/10 text-white/60 hover:bg-white/10 transition-colors"
          >
            Cancel
          </button>
          <button
            ref={confirmRef}
            type="button"
            onClick={onConfirm}
            className={`text-xs font-medium px-3 py-1.5 rounded transition-colors ${
              danger
                ? 'bg-red-500/10 border border-red-500/30 text-red-400 hover:bg-red-500/20'
                : 'bg-accent hover:bg-accent/90 text-white'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
