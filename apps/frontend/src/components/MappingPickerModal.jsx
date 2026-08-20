import { useState } from 'react'

/**
 * Generic searchable picker for selecting a code/label pair (vendor or GL account)
 * scoped to whatever `items` list the caller passes in (already client-scoped by the caller).
 */
export default function MappingPickerModal({ title, items, onSelect, onClose }) {
  const [search, setSearch] = useState('')

  const term = search.trim().toLowerCase()
  const filtered = term
    ? items.filter((item) =>
        item.code.toLowerCase().includes(term) || item.label.toLowerCase().includes(term)
      )
    : items

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-surface-card border border-surface-border rounded-lg w-full max-w-md max-h-[70vh] flex flex-col"
      >
        <div className="px-4 py-3 border-b border-surface-border flex items-center justify-between flex-shrink-0">
          <h2 className="text-sm font-medium text-white">{title}</h2>
          <button type="button" onClick={onClose} className="text-white/40 hover:text-white transition-colors text-lg leading-none">×</button>
        </div>

        <div className="p-3 border-b border-surface-border flex-shrink-0">
          <input
            autoFocus
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search code or name…"
            className="w-full bg-transparent border border-surface-border rounded px-2.5 py-1.5 text-xs text-white placeholder-white/20 focus:outline-none focus:border-accent transition-colors"
          />
        </div>

        <div className="overflow-auto flex-1">
          {filtered.length === 0 ? (
            <p className="text-center text-white/30 text-xs py-8">
              {items.length === 0 ? 'No records for this client yet' : 'No matches'}
            </p>
          ) : (
            filtered.map((item, i) => (
              <button
                key={item.id ?? `${item.code}-${i}`}
                type="button"
                onClick={() => { onSelect(item); onClose(); }}
                className="w-full text-left px-4 py-2.5 hover:bg-surface-raised/40 border-b border-surface-border/50 last:border-b-0 transition-colors"
              >
                <p className="font-mono text-xs text-white/80">{item.code}</p>
                <p className="text-xs text-white/50 truncate">{item.label}</p>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
