import { useEffect, useRef, useState } from 'react'

/**
 * Generic searchable picker for selecting a code/label pair (vendor or GL account)
 * scoped to whatever `items` list the caller passes in (already client-scoped by the caller).
 * `isLoading` distinguishes "still fetching" from a genuinely empty list — without it,
 * a picker opened before its query resolves would claim the client has no records at all.
 */
export default function MappingPickerModal({ title, items, isLoading = false, onSelect, onClose }) {
  const [search, setSearch] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const dialogRef = useRef(null)
  const searchRef = useRef(null)

  const term = search.trim().toLowerCase()
  const filtered = term
    ? items.filter((item) =>
        item.code.toLowerCase().includes(term) || item.label.toLowerCase().includes(term)
      )
    : items

  function onSearchChange(value) {
    setSearch(value)
    setActiveIndex(0)
  }

  // Escape closes the modal from anywhere inside it; a basic focus trap keeps
  // Tab from leaving the dialog while it's open.
  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape') {
        onClose()
        return
      }
      if (e.key === 'Tab') {
        const focusable = dialogRef.current?.querySelectorAll('input, button')
        if (!focusable || focusable.length === 0) return
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  function selectItem(item) {
    onSelect(item)
    onClose()
  }

  function onSearchKeyDown(e) {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((i) => Math.min(i + 1, filtered.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const item = filtered[activeIndex]
      if (item) selectItem(item)
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="mapping-picker-title"
        onClick={(e) => e.stopPropagation()}
        className="bg-surface-card border border-surface-border rounded-lg w-full max-w-md max-h-[70vh] flex flex-col"
      >
        <div className="px-4 py-3 border-b border-surface-border flex items-center justify-between flex-shrink-0">
          <h2 id="mapping-picker-title" className="text-sm font-medium text-white">{title}</h2>
          <button type="button" onClick={onClose} className="text-white/40 hover:text-white transition-colors text-lg leading-none">×</button>
        </div>

        <div className="p-3 border-b border-surface-border flex-shrink-0">
          <input
            ref={searchRef}
            autoFocus
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            onKeyDown={onSearchKeyDown}
            placeholder="Search code or name…"
            role="combobox"
            aria-expanded="true"
            aria-controls="mapping-picker-list"
            className="w-full bg-transparent border border-surface-border rounded px-2.5 py-1.5 text-xs text-white placeholder-white/20 focus:outline-none focus:border-accent transition-colors"
          />
        </div>

        <div id="mapping-picker-list" role="listbox" className="overflow-auto flex-1">
          {isLoading ? (
            <div className="flex items-center justify-center py-8">
              <div className="loader" style={{ fontSize: '13px' }} />
            </div>
          ) : filtered.length === 0 ? (
            <p className="text-center text-white/30 text-xs py-8">
              {items.length === 0 ? 'No records for this client yet' : 'No matches'}
            </p>
          ) : (
            filtered.map((item, i) => (
              <button
                key={item.id ?? `${item.code}-${i}`}
                type="button"
                role="option"
                aria-selected={i === activeIndex}
                onMouseEnter={() => setActiveIndex(i)}
                onClick={() => selectItem(item)}
                className={`w-full text-left px-4 py-2.5 border-b border-surface-border/50 last:border-b-0 transition-colors ${
                  i === activeIndex ? 'bg-surface-raised/60' : 'hover:bg-surface-raised/40'
                }`}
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
