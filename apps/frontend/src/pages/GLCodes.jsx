import { useState, useRef, useMemo, useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import {
  getGLCodes,
  createGLCode,
  updateGLCode,
  deleteGLCode,
  reorderGLCodes,
  bulkUploadGLCodes,
  downloadGLCodesExport,
  getVendors,
} from '../lib/api'
import ConfirmModal from '../components/ConfirmModal'
import GLCodeHelpModal from '../components/GLCodeHelpModal'
import VendorQuickAddModal from '../components/VendorQuickAddModal'
import VendorCombobox from '../components/VendorCombobox'

const DOCUMENT_CATEGORIES = ['SOA', 'INVOICE', 'CN', 'PAYMENT']

const ROWS_PER_PAGE = 15

const emptyForm = { glCode: '', glLabel: '', keywords: '', vendorCodeOverride: '', documentCategoryOverride: '', outletOverride: '', invoiceNumberPrefixOverride: '' }

function toFormData(rule) {
  return {
    glCode: rule.glCode,
    glLabel: rule.glLabel,
    keywords: (rule.keywords ?? []).join(', '),
    vendorCodeOverride: rule.vendorCodeOverride ?? '',
    documentCategoryOverride: rule.documentCategoryOverride ?? '',
    outletOverride: rule.outletOverride ?? '',
    invoiceNumberPrefixOverride: rule.invoiceNumberPrefixOverride ?? '',
  }
}

function toPayload(form) {
  return {
    glCode: form.glCode.trim(),
    glLabel: form.glLabel.trim(),
    keywords: form.keywords ? form.keywords.split(',').map((k) => k.trim()).filter(Boolean) : [],
    // `null`, not `undefined` — JSON.stringify drops undefined keys entirely, so a
    // cleared override would never reach the backend and the old value would
    // silently survive a partial update. null is an explicit "clear this field".
    vendorCodeOverride: form.vendorCodeOverride.trim() || null,
    documentCategoryOverride: form.documentCategoryOverride || null,
    outletOverride: form.outletOverride.trim() || null,
    invoiceNumberPrefixOverride: form.invoiceNumberPrefixOverride.trim() || null,
  }
}

// Doc Category / Outlet / Invoice Prefix overrides only take effect paired
// with a Vendor Code (see the priority-order copy in the page header) —
// without one they can never match anything, so block saving a rule shaped
// that way.
function validationError(form) {
  if (!form.vendorCodeOverride.trim() && (form.documentCategoryOverride || form.outletOverride.trim() || form.invoiceNumberPrefixOverride.trim())) {
    return 'Doc Category, Outlet, and Invoice Prefix overrides only apply together with a Vendor Code — add one, or clear Doc Category/Outlet/Invoice Prefix.'
  }
  return null
}

// Two rules with the same vendor + doc-category + outlet + invoice-prefix
// combination are ambiguous — only one could ever actually apply, so flag it
// before saving.
function findDuplicate(form, rules, excludeId) {
  const vendor = form.vendorCodeOverride.trim()
  if (!vendor) return null
  return rules.find((r) =>
    r.id !== excludeId &&
    (r.vendorCodeOverride ?? '') === vendor &&
    (r.documentCategoryOverride ?? '') === (form.documentCategoryOverride ?? '') &&
    (r.outletOverride ?? '') === form.outletOverride.trim() &&
    (r.invoiceNumberPrefixOverride ?? '') === form.invoiceNumberPrefixOverride.trim()
  )
}

export default function GLCodes() {
  const { clientId } = useParams()
  const queryClient = useQueryClient()
  const isAdmin = true // vendors/GL codes are manageable by any authenticated role, not just admin
  const fileInputRef = useRef(null)

  const [showAddForm, setShowAddForm] = useState(false)
  const [addForm, setAddForm] = useState(emptyForm)
  const [editingId, setEditingId] = useState(null)
  const [editForm, setEditForm] = useState(emptyForm)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadResult, setUploadResult] = useState(null)
  const [exporting, setExporting] = useState(false)
  const [reordering, setReordering] = useState(false)
  const [confirmDeleteRule, setConfirmDeleteRule] = useState(null)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [showHelp, setShowHelp] = useState(false)
  // Which form the "add vendor" modal should write its new code back into.
  const [vendorModalFor, setVendorModalFor] = useState(null) // 'add' | 'edit' | null

  const { data: rules = [], isLoading } = useQuery({
    queryKey: ['glCodes', clientId],
    queryFn: () => getGLCodes(clientId),
  })

  const { data: vendors = [] } = useQuery({
    queryKey: ['vendors', clientId],
    queryFn: () => getVendors(clientId),
  })

  const filteredRules = useMemo(() => {
    const term = search.trim().toLowerCase()
    if (!term) return rules
    return rules.filter((r) =>
      r.glCode.toLowerCase().includes(term) ||
      r.glLabel.toLowerCase().includes(term) ||
      (r.keywords ?? []).some((k) => k.toLowerCase().includes(term)) ||
      (r.vendorCodeOverride ?? '').toLowerCase().includes(term) ||
      (r.invoiceNumberPrefixOverride ?? '').toLowerCase().includes(term)
    )
  }, [rules, search])

  const pageCount = Math.max(1, Math.ceil(filteredRules.length / ROWS_PER_PAGE))
  const safePage = Math.min(page, pageCount)
  const pagedRules = useMemo(
    () => filteredRules.slice((safePage - 1) * ROWS_PER_PAGE, safePage * ROWS_PER_PAGE),
    [filteredRules, safePage],
  )

  // Jump back to page 1 on a new search, and pull the page back in range if
  // rows were deleted out from under it.
  useEffect(() => { setPage(1) }, [search])
  useEffect(() => { if (page > pageCount) setPage(pageCount) }, [page, pageCount])

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ['glCodes', clientId] })
  }

  // Called after the quick-add modal creates a vendor: refresh the vendor list
  // and select the new code in whichever rule form opened the modal.
  async function handleVendorCreated(vendorCode) {
    await queryClient.invalidateQueries({ queryKey: ['vendors', clientId] })
    if (vendorModalFor === 'edit') {
      setEditForm((f) => ({ ...f, vendorCodeOverride: vendorCode }))
    } else {
      setAddForm((f) => ({ ...f, vendorCodeOverride: vendorCode }))
    }
    setVendorModalFor(null)
    toast.success(`Vendor ${vendorCode} added`)
  }

  async function handleAdd(e) {
    e.preventDefault()
    const vErr = validationError(addForm)
    if (vErr) { toast.error(vErr); return }
    const dup = findDuplicate(addForm, rules, null)
    if (dup) { toast.error(`Rule "${dup.glCode} — ${dup.glLabel}" already covers this exact vendor/category/outlet combination`); return }
    setSaving(true)
    try {
      await createGLCode(clientId, toPayload(addForm))
      toast.success('Account code rule added')
      setAddForm(emptyForm)
      setShowAddForm(false)
      await refresh()
    } catch (err) {
      toast.error(err.message || 'Failed to add account code rule')
    } finally {
      setSaving(false)
    }
  }

  function startEdit(rule) {
    if (editingId && editingId !== rule.id) {
      toast.error('Finish or cancel the row you\'re already editing first')
      return
    }
    setEditingId(rule.id)
    setEditForm(toFormData(rule))
  }

  async function handleSaveEdit(glId) {
    const vErr = validationError(editForm)
    if (vErr) { toast.error(vErr); return }
    const dup = findDuplicate(editForm, rules, glId)
    if (dup) { toast.error(`Rule "${dup.glCode} — ${dup.glLabel}" already covers this exact vendor/category/outlet combination`); return }
    setSaving(true)
    try {
      await updateGLCode(clientId, glId, toPayload(editForm))
      toast.success('Account code rule updated')
      setEditingId(null)
      await refresh()
    } catch (err) {
      toast.error(err.message || 'Failed to update account code rule')
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete() {
    const rule = confirmDeleteRule
    setConfirmDeleteRule(null)
    try {
      await deleteGLCode(clientId, rule.id)
      toast.success('Account code rule deleted')
      await refresh()
    } catch (err) {
      toast.error(err.message || 'Failed to delete account code rule')
    }
  }

  async function handleMove(index, direction) {
    const targetIndex = index + direction
    if (targetIndex < 0 || targetIndex >= rules.length) return
    const reordered = [...rules]
    const [moved] = reordered.splice(index, 1)
    reordered.splice(targetIndex, 0, moved)

    setReordering(true)
    try {
      await reorderGLCodes(clientId, reordered.map((r) => r.id))
      await refresh()
    } catch (err) {
      toast.error(err.message || 'Failed to reorder')
    } finally {
      setReordering(false)
    }
  }

  async function handleBulkUpload(e) {
    const file = e.target.files?.[0]
    if (!file) return
    setUploading(true)
    setUploadResult(null)
    try {
      const result = await bulkUploadGLCodes(clientId, file)
      setUploadResult(result)
      toast.success(`Imported ${result.insertedCount}/${result.totalRows} account code rules`)
      await refresh()
    } catch (err) {
      toast.error(err.message || 'Bulk upload failed')
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  async function handleExport() {
    if (exporting) return
    setExporting(true)
    try {
      const blob = await downloadGLCodesExport(clientId)
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href     = url
      a.download = `account_codes_${clientId}_${new Date().toISOString().split('T')[0]}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      toast.error(err.message || 'Export failed')
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="w-full space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-medium text-white">Account Codes</h1>
          <div className="flex items-center gap-3 mt-1">
            <p className="text-white/40 text-sm">Chart-of-account rules used to code uploaded transactions</p>
            <button
              type="button"
              onClick={() => setShowHelp(true)}
              className="text-xs font-medium text-accent hover:text-accent/80 underline underline-offset-2"
            >
              How matching works
            </button>
          </div>
        </div>
        {isAdmin && (
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx"
              onChange={handleBulkUpload}
              className="hidden"
              id="gl-bulk-upload"
            />
            <label
              htmlFor="gl-bulk-upload"
              className="cursor-pointer bg-surface-card border border-surface-border hover:border-accent/50 text-white/70 text-sm font-medium px-4 py-2 rounded-lg transition-colors"
            >
              {uploading ? 'Uploading…' : 'Bulk Upload (.xlsx)'}
            </label>
            <button
              onClick={handleExport}
              disabled={exporting || rules.length === 0}
              className="bg-surface-card border border-surface-border hover:border-accent/50 disabled:opacity-40 disabled:cursor-not-allowed text-white/70 text-sm font-medium px-4 py-2 rounded-lg transition-colors"
            >
              {exporting ? 'Exporting…' : 'Export (.xlsx)'}
            </button>
            <button
              onClick={() => setShowAddForm((v) => !v)}
              className="bg-accent hover:bg-accent/90 text-white text-sm font-medium px-4 py-2 rounded-lg transition-colors"
            >
              + Add Account Code Rule
            </button>
          </div>
        )}
      </div>

      {uploadResult && (
        <div className="bg-surface-card border border-surface-border rounded-lg p-4 space-y-2">
          <p className="text-sm text-white/70">
            Imported <span className="text-accent font-medium">{uploadResult.insertedCount}</span> of{' '}
            {uploadResult.totalRows} rows
          </p>
          {uploadResult.errors?.length > 0 && (
            <div className="text-xs text-red-400 space-y-0.5">
              {uploadResult.errors.map((e, i) => (
                <p key={i}>Row {e.row}: {e.reason}</p>
              ))}
            </div>
          )}
          {uploadResult.warnings?.length > 0 && (
            <div className="text-xs text-amber-400 space-y-0.5">
              {uploadResult.warnings.map((w, i) => (
                <p key={i}>Row {w.row}: {w.reason}</p>
              ))}
            </div>
          )}
          <button
            onClick={() => setUploadResult(null)}
            className="text-xs text-white/40 hover:text-white transition-colors"
          >
            Dismiss
          </button>
        </div>
      )}

      {isAdmin && showAddForm && (
        <form onSubmit={handleAdd} className="bg-surface-card border border-surface-border rounded-lg p-4 grid grid-cols-6 gap-3 items-end">
          <div>
            <label htmlFor="gl-code" className="block text-xs text-white/40 mb-1">Account Code</label>
            <input id="gl-code" required value={addForm.glCode} onChange={(e) => setAddForm({ ...addForm, glCode: e.target.value })}
              className="w-full bg-surface-raised border border-surface-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-accent" />
          </div>
          <div>
            <label htmlFor="gl-label" className="block text-xs text-white/40 mb-1">Account Label</label>
            <input id="gl-label" required value={addForm.glLabel} onChange={(e) => setAddForm({ ...addForm, glLabel: e.target.value })}
              className="w-full bg-surface-raised border border-surface-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-accent" />
          </div>
          <div>
            <label htmlFor="gl-keywords" className="block text-xs text-white/40 mb-1">Keywords (comma-separated)</label>
            <input id="gl-keywords" value={addForm.keywords} onChange={(e) => setAddForm({ ...addForm, keywords: e.target.value })}
              className="w-full bg-surface-raised border border-surface-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-accent" />
          </div>
          <div>
            <label htmlFor="gl-vendor-override" className="block text-xs text-white/40 mb-1">Vendor Code</label>
            <VendorCombobox
              value={addForm.vendorCodeOverride}
              onChange={(v) => setAddForm({ ...addForm, vendorCodeOverride: v })}
              onAddNew={() => setVendorModalFor('add')}
              vendors={vendors}
              className="w-full bg-surface-raised border border-surface-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-accent"
            />
          </div>
          <div>
            <label htmlFor="gl-doc-category" className="block text-xs text-white/40 mb-1">Doc Category (needs Vendor)</label>
            <select id="gl-doc-category" value={addForm.documentCategoryOverride} onChange={(e) => setAddForm({ ...addForm, documentCategoryOverride: e.target.value })}
              className="w-full bg-surface-raised border border-surface-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-accent">
              <option value="">Any (vendor default)</option>
              {DOCUMENT_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="gl-outlet" className="block text-xs text-white/40 mb-1">Outlet (needs Vendor)</label>
            <input id="gl-outlet" placeholder="e.g. F5063" value={addForm.outletOverride} onChange={(e) => setAddForm({ ...addForm, outletOverride: e.target.value })}
              className="w-full bg-surface-raised border border-surface-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-accent" />
          </div>
          <div>
            <label htmlFor="gl-invoice-prefix" className="block text-xs text-white/40 mb-1">Invoice Prefix (needs Vendor)</label>
            <input id="gl-invoice-prefix" placeholder="e.g. CH" value={addForm.invoiceNumberPrefixOverride} onChange={(e) => setAddForm({ ...addForm, invoiceNumberPrefixOverride: e.target.value })}
              className="w-full bg-surface-raised border border-surface-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-accent" />
          </div>
          <div className="flex gap-2">
            <button type="submit" disabled={saving} className="bg-accent hover:bg-accent/90 disabled:opacity-50 text-white text-sm font-medium px-4 py-2 rounded-lg transition-colors">
              Save
            </button>
            <button type="button" onClick={() => setShowAddForm(false)} className="text-white/40 hover:text-white text-sm px-2">
              Cancel
            </button>
          </div>
        </form>
      )}

      {!isLoading && rules.length > 0 && (
        <div className="relative max-w-xs">
          <svg className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-white/30" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search code, label, keyword, or vendor…"
            className="w-full bg-surface-card border border-surface-border rounded-lg pl-8 pr-3 py-2 text-xs text-white placeholder-white/20 focus:outline-none focus:border-accent/50 transition-colors"
          />
        </div>
      )}

      {isLoading ? (
        <div className="flex items-center justify-center py-20">
          <div className="loader" />
        </div>
      ) : (
        <div className="bg-surface-card border border-surface-border rounded-lg overflow-hidden">
          <div className="overflow-auto max-h-[calc(100vh-13rem)]">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-border bg-surface-raised sticky top-0 z-10">
                  <th className="sticky left-0 z-20 bg-surface-raised border-r border-surface-border text-center text-white/40 font-normal px-4 py-4 w-12">#</th>
                  {isAdmin && <th className="text-left text-white/40 font-normal px-4 py-4 w-16">Order</th>}
                  <th className="text-left text-white/40 font-normal px-6 py-4">Doc Category</th>
                  <th className="text-left text-white/40 font-normal px-6 py-4">Vendor</th>
                  <th className="text-left text-white/40 font-normal px-6 py-4">documentDescription</th>
                  <th className="text-left text-white/40 font-normal px-6 py-4">Outlet</th>
                  <th className="text-left text-white/40 font-normal px-6 py-4">Invoice Prefix</th>
                  <th className="text-left text-accent font-medium px-6 py-4 bg-accent/10 border-l-2 border-accent/30">Match Result</th>
                  {isAdmin && <th className="text-right text-white/40 font-normal px-6 py-4">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-border">
                {pagedRules.map((rule, rowIdx) => {
                  // Reordering only matters for Keyword rules — always compute the
                  // move against the real (unfiltered) list so ▲▼ stay correct
                  // even while a search term is narrowing what's shown.
                  const index = rules.findIndex((r) => r.id === rule.id)
                  const orderMatters = (rule.keywords ?? []).length > 0
                  return (
                  <tr key={rule.id} className="hover:bg-surface-raised/20 transition-colors">
                    <td className="sticky left-0 z-[1] bg-surface-raised border-r border-surface-border text-center font-mono tabular-nums text-xs text-white/30 px-4 py-4">
                      {(safePage - 1) * ROWS_PER_PAGE + rowIdx + 1}
                    </td>
                    {isAdmin && (
                      <td className="px-4 py-3">
                        <div
                          className={`flex flex-col gap-0.5 ${!orderMatters ? 'opacity-30' : ''}`}
                          title={orderMatters ? undefined : 'Reordering has no effect — this rule has no keywords'}
                        >
                          <button disabled={reordering || index === 0} onClick={() => handleMove(index, -1)}
                            className="text-white/40 hover:text-white disabled:opacity-20 text-xs">▲</button>
                          <button disabled={reordering || index === rules.length - 1} onClick={() => handleMove(index, 1)}
                            className="text-white/40 hover:text-white disabled:opacity-20 text-xs">▼</button>
                        </div>
                      </td>
                    )}
                    {editingId === rule.id ? (
                      <>
                        <td className="px-6 py-3">
                          <select aria-label="Doc category override" value={editForm.documentCategoryOverride} onChange={(e) => setEditForm({ ...editForm, documentCategoryOverride: e.target.value })}
                            className="w-full bg-surface-raised border border-surface-border rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-accent">
                            <option value="">Any</option>
                            {DOCUMENT_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                          </select>
                        </td>
                        <td className="px-6 py-3">
                          <VendorCombobox
                            value={editForm.vendorCodeOverride}
                            onChange={(v) => setEditForm({ ...editForm, vendorCodeOverride: v })}
                            onAddNew={() => setVendorModalFor('edit')}
                            vendors={vendors}
                            className="w-full bg-surface-raised border border-surface-border rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-accent"
                          />
                        </td>
                        <td className="px-6 py-3">
                          <input aria-label="documentDescription keywords" value={editForm.keywords} onChange={(e) => setEditForm({ ...editForm, keywords: e.target.value })}
                            className="w-full bg-surface-raised border border-surface-border rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-accent" />
                        </td>
                        <td className="px-6 py-3">
                          <input aria-label="Outlet override" value={editForm.outletOverride} onChange={(e) => setEditForm({ ...editForm, outletOverride: e.target.value })}
                            className="w-full bg-surface-raised border border-surface-border rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-accent" />
                        </td>
                        <td className="px-6 py-3">
                          <input aria-label="Invoice prefix override" value={editForm.invoiceNumberPrefixOverride} onChange={(e) => setEditForm({ ...editForm, invoiceNumberPrefixOverride: e.target.value })}
                            className="w-full bg-surface-raised border border-surface-border rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-accent" />
                        </td>
                        <td className="px-6 py-3 bg-accent/5 border-l-2 border-accent/30 space-y-1">
                          <input aria-label="Account code" placeholder="Account Code" value={editForm.glCode} onChange={(e) => setEditForm({ ...editForm, glCode: e.target.value })}
                            className="w-full bg-surface-raised border border-surface-border rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-accent" />
                          <input aria-label="Account label" placeholder="Account Label" value={editForm.glLabel} onChange={(e) => setEditForm({ ...editForm, glLabel: e.target.value })}
                            className="w-full bg-surface-raised border border-surface-border rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-accent" />
                        </td>
                        <td className="px-6 py-3 text-right space-x-3">
                          <button disabled={saving} onClick={() => handleSaveEdit(rule.id)} className="text-xs text-accent hover:text-accent/80 font-medium">Save</button>
                          <button onClick={() => setEditingId(null)} className="text-xs text-white/40 hover:text-white">Cancel</button>
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="px-6 py-4 font-mono text-xs text-white/40">{rule.documentCategoryOverride || '—'}</td>
                        <td className="px-6 py-4 font-mono text-xs text-white/40">{rule.vendorCodeOverride || '—'}</td>
                        <td className="px-6 py-4 text-xs text-white/40 truncate max-w-xs">{(rule.keywords ?? []).join(', ') || '—'}</td>
                        <td className="px-6 py-4 font-mono text-xs text-white/40">{rule.outletOverride || '—'}</td>
                        <td className="px-6 py-4 font-mono text-xs text-white/40">{rule.invoiceNumberPrefixOverride || '—'}</td>
                        <td className="px-6 py-4 bg-accent/5 border-l-2 border-accent/30">
                          <div className="font-mono text-xs text-white font-medium">{rule.glCode}</div>
                          <div className="text-white/50 text-xs mt-0.5">{rule.glLabel}</div>
                        </td>
                        {isAdmin && (
                          <td className="px-6 py-4 text-right space-x-3">
                            <button onClick={() => startEdit(rule)} className="text-xs text-white/50 hover:text-white font-medium">Edit</button>
                            <button onClick={() => setConfirmDeleteRule(rule)} className="text-xs text-red-400 hover:text-red-300 font-medium">Delete</button>
                          </td>
                        )}
                      </>
                    )}
                  </tr>
                  )
                })}
              </tbody>
            </table>
            {rules.length === 0 && (
              <p className="text-center text-white/30 text-sm py-12">No account code rules yet</p>
            )}
            {rules.length > 0 && filteredRules.length === 0 && (
              <p className="text-center text-white/30 text-sm py-12">No rules match "{search}"</p>
            )}
          </div>
          {filteredRules.length > ROWS_PER_PAGE && (
            <div className="flex items-center justify-between border-t border-surface-border px-4 py-3 text-xs text-white/50">
              <span>
                Showing {(safePage - 1) * ROWS_PER_PAGE + 1}–{Math.min(safePage * ROWS_PER_PAGE, filteredRules.length)} of {filteredRules.length}
              </span>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={safePage === 1}
                  className="px-2 py-1 rounded border border-surface-border hover:border-accent/50 disabled:opacity-30 disabled:hover:border-surface-border transition-colors"
                >
                  Prev
                </button>
                <span className="px-2">Page {safePage} / {pageCount}</span>
                <button
                  onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                  disabled={safePage === pageCount}
                  className="px-2 py-1 rounded border border-surface-border hover:border-accent/50 disabled:opacity-30 disabled:hover:border-surface-border transition-colors"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {showHelp && <GLCodeHelpModal onClose={() => setShowHelp(false)} />}

      {vendorModalFor && (
        <VendorQuickAddModal
          clientId={clientId}
          onCreated={handleVendorCreated}
          onClose={() => setVendorModalFor(null)}
        />
      )}

      {confirmDeleteRule && (
        <ConfirmModal
          title="Delete this account code rule?"
          message={`Delete rule "${confirmDeleteRule.glCode} — ${confirmDeleteRule.glLabel}"? This cannot be undone.`}
          onConfirm={handleDelete}
          onCancel={() => setConfirmDeleteRule(null)}
        />
      )}
    </div>
  )
}
