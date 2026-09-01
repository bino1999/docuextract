import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

// Searchable vendor picker used on the Account Codes screen. Type to filter this
// client's vendors by code or name; a pinned "＋ Add new vendor" row always opens
// the quick-add flow. The list is rendered in a portal with fixed positioning so
// it isn't clipped by the scrollable rules table when used in an edit row.
export default function VendorCombobox({ value, onChange, onAddNew, vendors, className = '' }) {
  const wrapRef = useRef(null)
  const inputRef = useRef(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [rect, setRect] = useState(null)

  const selected = useMemo(
    () => vendors.find((v) => v.vendorCode === value) || null,
    [vendors, value],
  )
  const closedLabel = selected
    ? `${selected.vendorCode} — ${selected.vendorName}`
    : value
      ? `${value} — (not in vendor list)`
      : ''

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return vendors
    return vendors.filter(
      (v) =>
        v.vendorCode.toLowerCase().includes(q) ||
        v.vendorName.toLowerCase().includes(q),
    )
  }, [vendors, query])

  // Flat list of selectable rows for keyboard navigation.
  const rows = useMemo(
    () => [
      { type: 'none' },
      ...filtered.map((v) => ({ type: 'vendor', vendor: v })),
      { type: 'add' },
    ],
    [filtered],
  )

  function positionFromInput() {
    const el = inputRef.current
    if (el) setRect(el.getBoundingClientRect())
  }

  function openMenu() {
    if (open) return
    setQuery('')
    setActiveIndex(0)
    positionFromInput()
    setOpen(true)
  }

  function closeMenu() {
    setOpen(false)
    setQuery('')
  }

  function commit(row) {
    if (!row) return
    if (row.type === 'none') onChange('')
    else if (row.type === 'vendor') onChange(row.vendor.vendorCode)
    else if (row.type === 'add') { closeMenu(); onAddNew(); return }
    closeMenu()
  }

  useLayoutEffect(() => {
    if (!open) return
    positionFromInput()
    inputRef.current?.focus()
  }, [open])

  useEffect(() => {
    if (!open) return
    function onDocMouseDown(e) {
      if (!wrapRef.current?.contains(e.target) && !e.target.closest?.('[data-vendor-combobox-menu]')) {
        closeMenu()
      }
    }
    // Keep the fixed menu glued to the input when the page/table scrolls — but
    // ignore scrolling that happens *inside* the menu's own list.
    function onScrollOrResize(e) {
      if (e?.target?.closest?.('[data-vendor-combobox-menu]')) return
      positionFromInput()
    }
    document.addEventListener('mousedown', onDocMouseDown)
    window.addEventListener('resize', onScrollOrResize)
    window.addEventListener('scroll', onScrollOrResize, true)
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown)
      window.removeEventListener('resize', onScrollOrResize)
      window.removeEventListener('scroll', onScrollOrResize, true)
    }
  }, [open])

  // Keep the highlighted row in range as the filter narrows, without an effect.
  const activeIdx = Math.max(0, Math.min(activeIndex, rows.length - 1))

  function onKeyDown(e) {
    if (!open && (e.key === 'ArrowDown' || e.key === 'Enter')) {
      e.preventDefault()
      openMenu()
      return
    }
    if (!open) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((i) => Math.min(i + 1, rows.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      commit(rows[activeIdx])
    } else if (e.key === 'Escape') {
      e.preventDefault()
      closeMenu()
    }
  }

  return (
    <div ref={wrapRef} className="relative">
      <input
        ref={inputRef}
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        value={open ? query : closedLabel}
        placeholder="Select vendor…"
        onChange={(e) => { setQuery(e.target.value); setActiveIndex(0); if (!open) openMenu() }}
        onFocus={openMenu}
        onClick={openMenu}
        onKeyDown={onKeyDown}
        className={className}
      />
      {!open && value && (
        <button
          type="button"
          aria-label="Clear vendor"
          onClick={() => onChange('')}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-white/30 hover:text-white text-xs"
        >
          ×
        </button>
      )}

      {open && rect && createPortal(
        <div
          data-vendor-combobox-menu
          style={{ position: 'fixed', top: rect.bottom + 4, left: rect.left, width: Math.max(rect.width, 240) }}
          className="z-[90] bg-surface-raised border border-surface-border rounded-lg shadow-xl overflow-hidden"
        >
          <ul className="max-h-64 overflow-auto overscroll-contain py-1 text-xs">
            {rows.map((row, i) => {
              if (row.type === 'add') return null
              const active = i === activeIdx
              const label =
                row.type === 'none'
                  ? '— None (keyword rule) —'
                  : `${row.vendor.vendorCode} — ${row.vendor.vendorName}`
              return (
                <li
                  key={row.type === 'none' ? '__none__' : row.vendor.id}
                  onMouseEnter={() => setActiveIndex(i)}
                  onMouseDown={(e) => { e.preventDefault(); commit(row) }}
                  className={`px-3 py-1.5 cursor-pointer ${active ? 'bg-accent/20 text-white' : 'text-white/70'} ${
                    row.type === 'vendor' && row.vendor.vendorCode === value ? 'font-medium' : ''
                  }`}
                >
                  {label}
                </li>
              )
            })}
            {filtered.length === 0 && (
              <li className="px-3 py-2 text-white/30">No vendor matches “{query}”</li>
            )}
          </ul>
          <button
            type="button"
            onMouseEnter={() => setActiveIndex(rows.length - 1)}
            onMouseDown={(e) => { e.preventDefault(); commit({ type: 'add' }) }}
            className={`w-full text-left px-3 py-2 text-xs border-t border-surface-border ${
              activeIdx === rows.length - 1 ? 'bg-accent/20 text-white' : 'text-accent'
            }`}
          >
            ＋ Add new vendor…
          </button>
        </div>,
        document.body,
      )}
    </div>
  )
}
