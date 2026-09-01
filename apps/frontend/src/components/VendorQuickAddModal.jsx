import { useEffect, useRef, useState } from 'react'
import { createVendor } from '../lib/api'

// Minimal "add a vendor without leaving the page" form, used from the Account
// Codes screen so a rule can reference a brand-new vendor. Mirrors the fields of
// the full Vendors page add form.
export default function VendorQuickAddModal({ clientId, initialCode = '', onCreated, onClose }) {
  const codeRef = useRef(null)
  const [form, setForm] = useState({ vendorCode: initialCode, vendorName: '', creditorType: 'TRADE', aliases: '' })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    codeRef.current?.focus()
    function onKeyDown(e) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  async function handleSubmit(e) {
    e.preventDefault()
    const vendorCode = form.vendorCode.trim()
    const vendorName = form.vendorName.trim()
    if (!vendorCode || !vendorName) {
      setError('Vendor Code and Vendor Name are required')
      return
    }
    setSaving(true)
    setError(null)
    try {
      await createVendor(clientId, {
        vendorCode,
        vendorName,
        creditorType: form.creditorType,
        aliases: form.aliases ? form.aliases.split(',').map((a) => a.trim()).filter(Boolean) : [],
      })
      onCreated(vendorCode)
    } catch (err) {
      setError(err.message || 'Failed to add vendor')
      setSaving(false)
    }
  }

  const inputClass =
    'w-full bg-surface-raised border border-surface-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-accent'

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="bg-surface-card border border-surface-border rounded-lg w-full max-w-sm"
      >
        <div className="px-5 py-4 border-b border-surface-border">
          <h2 className="text-sm font-medium text-white">Add a new vendor</h2>
          <p className="text-xs text-white/40 mt-1">It will be added to the Vendors list and selected for this rule.</p>
        </div>

        <div className="px-5 py-4 space-y-3">
          <div>
            <label htmlFor="qa-vendor-code" className="block text-xs text-white/40 mb-1">Vendor Code</label>
            <input id="qa-vendor-code" ref={codeRef} value={form.vendorCode}
              onChange={(e) => setForm({ ...form, vendorCode: e.target.value })} className={inputClass} />
          </div>
          <div>
            <label htmlFor="qa-vendor-name" className="block text-xs text-white/40 mb-1">Vendor Name</label>
            <input id="qa-vendor-name" value={form.vendorName}
              onChange={(e) => setForm({ ...form, vendorName: e.target.value })} className={inputClass} />
          </div>
          <div>
            <label htmlFor="qa-vendor-type" className="block text-xs text-white/40 mb-1">Type</label>
            <select id="qa-vendor-type" value={form.creditorType}
              onChange={(e) => setForm({ ...form, creditorType: e.target.value })} className={inputClass}>
              <option value="TRADE">TRADE</option>
              <option value="OTHERS">OTHERS</option>
            </select>
          </div>
          <div>
            <label htmlFor="qa-vendor-aliases" className="block text-xs text-white/40 mb-1">Aliases (comma-separated)</label>
            <input id="qa-vendor-aliases" value={form.aliases}
              onChange={(e) => setForm({ ...form, aliases: e.target.value })} className={inputClass} />
          </div>
          {error && <p className="text-xs text-red-400">{error}</p>}
        </div>

        <div className="px-5 py-3 border-t border-surface-border flex items-center justify-end gap-2">
          <button type="button" onClick={onClose}
            className="text-xs font-medium px-3 py-1.5 rounded bg-white/5 border border-white/10 text-white/60 hover:bg-white/10 transition-colors">
            Cancel
          </button>
          <button type="submit" disabled={saving}
            className="text-xs font-medium px-3 py-1.5 rounded bg-accent hover:bg-accent/90 disabled:opacity-50 text-white transition-colors">
            {saving ? 'Adding…' : 'Add vendor'}
          </button>
        </div>
      </form>
    </div>
  )
}
