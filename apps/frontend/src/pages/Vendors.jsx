import { useState, useRef, useMemo, useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import {
  getVendors,
  createVendor,
  updateVendor,
  deleteVendor,
  bulkUploadVendors,
  downloadVendorsExport,
} from '../lib/api'
import ConfirmModal from '../components/ConfirmModal'

const ROWS_PER_PAGE = 15

const emptyForm = { vendorCode: '', vendorName: '', creditorType: 'TRADE', aliases: '' }

function toFormData(vendor) {
  return {
    vendorCode: vendor.vendorCode,
    vendorName: vendor.vendorName,
    creditorType: vendor.creditorType,
    aliases: (vendor.aliases ?? []).join(', '),
  }
}

function toPayload(form) {
  return {
    vendorCode: form.vendorCode.trim(),
    vendorName: form.vendorName.trim(),
    creditorType: form.creditorType,
    aliases: form.aliases
      ? form.aliases.split(',').map((a) => a.trim()).filter(Boolean)
      : [],
  }
}

export default function Vendors() {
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
  const [confirmDeleteVendor, setConfirmDeleteVendor] = useState(null)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)

  const { data: vendors = [], isLoading } = useQuery({
    queryKey: ['vendors', clientId],
    queryFn: () => getVendors(clientId),
  })

  const filteredVendors = useMemo(() => {
    const term = search.trim().toLowerCase()
    if (!term) return vendors
    return vendors.filter((v) =>
      v.vendorCode.toLowerCase().includes(term) ||
      v.vendorName.toLowerCase().includes(term) ||
      (v.aliases ?? []).some((a) => a.toLowerCase().includes(term))
    )
  }, [vendors, search])

  const pageCount = Math.max(1, Math.ceil(filteredVendors.length / ROWS_PER_PAGE))
  const safePage = Math.min(page, pageCount)
  const pagedVendors = useMemo(
    () => filteredVendors.slice((safePage - 1) * ROWS_PER_PAGE, safePage * ROWS_PER_PAGE),
    [filteredVendors, safePage],
  )

  // Jump back to page 1 on a new search, and pull the page back in range if
  // rows were deleted out from under it.
  useEffect(() => { setPage(1) }, [search])
  useEffect(() => { if (page > pageCount) setPage(pageCount) }, [page, pageCount])

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ['vendors', clientId] })
  }

  async function handleAdd(e) {
    e.preventDefault()
    setSaving(true)
    try {
      await createVendor(clientId, toPayload(addForm))
      toast.success('Vendor added')
      setAddForm(emptyForm)
      setShowAddForm(false)
      await refresh()
    } catch (err) {
      toast.error(err.message || 'Failed to add vendor')
    } finally {
      setSaving(false)
    }
  }

  function startEdit(vendor) {
    if (editingId && editingId !== vendor.id) {
      toast.error('Finish or cancel the row you\'re already editing first')
      return
    }
    setEditingId(vendor.id)
    setEditForm(toFormData(vendor))
  }

  async function handleSaveEdit(vendorId) {
    setSaving(true)
    try {
      await updateVendor(clientId, vendorId, toPayload(editForm))
      toast.success('Vendor updated')
      setEditingId(null)
      await refresh()
    } catch (err) {
      toast.error(err.message || 'Failed to update vendor')
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete() {
    const vendor = confirmDeleteVendor
    setConfirmDeleteVendor(null)
    try {
      await deleteVendor(clientId, vendor.id)
      toast.success('Vendor deleted')
      await refresh()
    } catch (err) {
      toast.error(err.message || 'Failed to delete vendor')
    }
  }

  async function handleBulkUpload(e) {
    const file = e.target.files?.[0]
    if (!file) return
    setUploading(true)
    setUploadResult(null)
    try {
      const result = await bulkUploadVendors(clientId, file)
      setUploadResult(result)
      toast.success(`Imported ${result.insertedCount}/${result.totalRows} vendors`)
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
      const blob = await downloadVendorsExport(clientId)
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href     = url
      a.download = `vendors_${clientId}_${new Date().toISOString().split('T')[0]}.xlsx`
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
          <h1 className="text-2xl font-medium text-white">Vendors</h1>
          <p className="text-white/40 text-sm mt-1">Vendor master list used for vendor-code matching</p>
        </div>
        {isAdmin && (
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx"
              onChange={handleBulkUpload}
              className="hidden"
              id="vendor-bulk-upload"
            />
            <label
              htmlFor="vendor-bulk-upload"
              className="cursor-pointer bg-surface-card border border-surface-border hover:border-accent/50 text-white/70 text-sm font-medium px-4 py-2 rounded-lg transition-colors"
            >
              {uploading ? 'Uploading…' : 'Bulk Upload (.xlsx)'}
            </label>
            <button
              onClick={handleExport}
              disabled={exporting || vendors.length === 0}
              className="bg-surface-card border border-surface-border hover:border-accent/50 disabled:opacity-40 disabled:cursor-not-allowed text-white/70 text-sm font-medium px-4 py-2 rounded-lg transition-colors"
            >
              {exporting ? 'Exporting…' : 'Export (.xlsx)'}
            </button>
            <button
              onClick={() => setShowAddForm((v) => !v)}
              className="bg-accent hover:bg-accent/90 text-white text-sm font-medium px-4 py-2 rounded-lg transition-colors"
            >
              + Add Vendor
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
        <form onSubmit={handleAdd} className="bg-surface-card border border-surface-border rounded-lg p-4 grid grid-cols-5 gap-3 items-end">
          <div>
            <label htmlFor="vendor-code" className="block text-xs text-white/40 mb-1">Vendor Code</label>
            <input id="vendor-code" required value={addForm.vendorCode} onChange={(e) => setAddForm({ ...addForm, vendorCode: e.target.value })}
              className="w-full bg-surface-raised border border-surface-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-accent" />
          </div>
          <div>
            <label htmlFor="vendor-name" className="block text-xs text-white/40 mb-1">Vendor Name</label>
            <input id="vendor-name" required value={addForm.vendorName} onChange={(e) => setAddForm({ ...addForm, vendorName: e.target.value })}
              className="w-full bg-surface-raised border border-surface-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-accent" />
          </div>
          <div>
            <label htmlFor="vendor-type" className="block text-xs text-white/40 mb-1">Type</label>
            <select id="vendor-type" value={addForm.creditorType} onChange={(e) => setAddForm({ ...addForm, creditorType: e.target.value })}
              className="w-full bg-surface-raised border border-surface-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-accent">
              <option value="TRADE">TRADE</option>
              <option value="OTHERS">OTHERS</option>
            </select>
          </div>
          <div>
            <label htmlFor="vendor-aliases" className="block text-xs text-white/40 mb-1">Aliases (comma-separated)</label>
            <input id="vendor-aliases" value={addForm.aliases} onChange={(e) => setAddForm({ ...addForm, aliases: e.target.value })}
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

      {!isLoading && vendors.length > 0 && (
        <div className="relative max-w-xs">
          <svg className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-white/30" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search code, name, or alias…"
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
                  <th className="text-left text-white/40 font-normal px-6 py-4">Vendor Code</th>
                  <th className="text-left text-white/40 font-normal px-6 py-4">Vendor Name</th>
                  <th className="text-left text-white/40 font-normal px-6 py-4">Type</th>
                  <th className="text-left text-white/40 font-normal px-6 py-4">Aliases</th>
                  {isAdmin && <th className="text-right text-white/40 font-normal px-6 py-4">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-border">
                {pagedVendors.map((vendor, rowIdx) => (
                  <tr key={vendor.id} className="hover:bg-surface-raised/20 transition-colors">
                    <td className="sticky left-0 z-[1] bg-surface-raised border-r border-surface-border text-center font-mono tabular-nums text-xs text-white/30 px-4 py-4">
                      {(safePage - 1) * ROWS_PER_PAGE + rowIdx + 1}
                    </td>
                    {editingId === vendor.id ? (
                      <>
                        <td className="px-6 py-3">
                          <input aria-label="Vendor code" value={editForm.vendorCode} onChange={(e) => setEditForm({ ...editForm, vendorCode: e.target.value })}
                            className="w-full bg-surface-raised border border-surface-border rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-accent" />
                        </td>
                        <td className="px-6 py-3">
                          <input aria-label="Vendor name" value={editForm.vendorName} onChange={(e) => setEditForm({ ...editForm, vendorName: e.target.value })}
                            className="w-full bg-surface-raised border border-surface-border rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-accent" />
                        </td>
                        <td className="px-6 py-3">
                          <select aria-label="Vendor type" value={editForm.creditorType} onChange={(e) => setEditForm({ ...editForm, creditorType: e.target.value })}
                            className="bg-surface-raised border border-surface-border rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-accent">
                            <option value="TRADE">TRADE</option>
                            <option value="OTHERS">OTHERS</option>
                          </select>
                        </td>
                        <td className="px-6 py-3">
                          <input aria-label="Aliases" value={editForm.aliases} onChange={(e) => setEditForm({ ...editForm, aliases: e.target.value })}
                            className="w-full bg-surface-raised border border-surface-border rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-accent" />
                        </td>
                        <td className="px-6 py-3 text-right space-x-3">
                          <button disabled={saving} onClick={() => handleSaveEdit(vendor.id)} className="text-xs text-accent hover:text-accent/80 font-medium">Save</button>
                          <button onClick={() => setEditingId(null)} className="text-xs text-white/40 hover:text-white">Cancel</button>
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="px-6 py-4 font-mono text-xs text-white/70">{vendor.vendorCode}</td>
                        <td className="px-6 py-4 text-white/70">{vendor.vendorName}</td>
                        <td className="px-6 py-4 text-xs text-white/40">{vendor.creditorType}</td>
                        <td className="px-6 py-4 text-xs text-white/40 truncate max-w-xs">{(vendor.aliases ?? []).join(', ') || '—'}</td>
                        {isAdmin && (
                          <td className="px-6 py-4 text-right space-x-3">
                            <button onClick={() => startEdit(vendor)} className="text-xs text-white/50 hover:text-white font-medium">Edit</button>
                            <button onClick={() => setConfirmDeleteVendor(vendor)} className="text-xs text-red-400 hover:text-red-300 font-medium">Delete</button>
                          </td>
                        )}
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {vendors.length === 0 && (
              <p className="text-center text-white/30 text-sm py-12">No vendors yet</p>
            )}
            {vendors.length > 0 && filteredVendors.length === 0 && (
              <p className="text-center text-white/30 text-sm py-12">No vendors match "{search}"</p>
            )}
          </div>
          {filteredVendors.length > ROWS_PER_PAGE && (
            <div className="flex items-center justify-between border-t border-surface-border px-4 py-3 text-xs text-white/50">
              <span>
                Showing {(safePage - 1) * ROWS_PER_PAGE + 1}–{Math.min(safePage * ROWS_PER_PAGE, filteredVendors.length)} of {filteredVendors.length}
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

      {confirmDeleteVendor && (
        <ConfirmModal
          title="Delete this vendor?"
          message={`Delete vendor "${confirmDeleteVendor.vendorName}"? This cannot be undone.`}
          onConfirm={handleDelete}
          onCancel={() => setConfirmDeleteVendor(null)}
        />
      )}
    </div>
  )
}
