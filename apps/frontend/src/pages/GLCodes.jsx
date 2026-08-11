import { useState, useRef } from 'react'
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
} from '../lib/api'

const emptyForm = { glCode: '', glLabel: '', keywords: '', vendorCodeOverride: '', outletOverride: '' }

function toFormData(rule) {
  return {
    glCode: rule.glCode,
    glLabel: rule.glLabel,
    keywords: (rule.keywords ?? []).join(', '),
    vendorCodeOverride: rule.vendorCodeOverride ?? '',
    outletOverride: rule.outletOverride ?? '',
  }
}

function toPayload(form) {
  return {
    glCode: form.glCode.trim(),
    glLabel: form.glLabel.trim(),
    keywords: form.keywords ? form.keywords.split(',').map((k) => k.trim()).filter(Boolean) : [],
    vendorCodeOverride: form.vendorCodeOverride.trim() || undefined,
    outletOverride: form.outletOverride.trim() || undefined,
  }
}

export default function GLCodes() {
  const { clientId } = useParams()
  const queryClient = useQueryClient()
  const isAdmin = localStorage.getItem('role') === 'admin'
  const fileInputRef = useRef(null)

  const [showAddForm, setShowAddForm] = useState(false)
  const [addForm, setAddForm] = useState(emptyForm)
  const [editingId, setEditingId] = useState(null)
  const [editForm, setEditForm] = useState(emptyForm)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadResult, setUploadResult] = useState(null)
  const [reordering, setReordering] = useState(false)

  const { data: rules = [], isLoading } = useQuery({
    queryKey: ['glCodes', clientId],
    queryFn: () => getGLCodes(clientId),
  })

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ['glCodes', clientId] })
  }

  async function handleAdd(e) {
    e.preventDefault()
    setSaving(true)
    try {
      await createGLCode(clientId, toPayload(addForm))
      toast.success('GL rule added')
      setAddForm(emptyForm)
      setShowAddForm(false)
      await refresh()
    } catch (err) {
      toast.error(err.message || 'Failed to add GL rule')
    } finally {
      setSaving(false)
    }
  }

  function startEdit(rule) {
    setEditingId(rule.id)
    setEditForm(toFormData(rule))
  }

  async function handleSaveEdit(glId) {
    setSaving(true)
    try {
      await updateGLCode(clientId, glId, toPayload(editForm))
      toast.success('GL rule updated')
      setEditingId(null)
      await refresh()
    } catch (err) {
      toast.error(err.message || 'Failed to update GL rule')
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(rule) {
    if (!window.confirm(`Delete GL rule "${rule.glCode} — ${rule.glLabel}"? This cannot be undone.`)) return
    try {
      await deleteGLCode(clientId, rule.id)
      toast.success('GL rule deleted')
      await refresh()
    } catch (err) {
      toast.error(err.message || 'Failed to delete GL rule')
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
      toast.success(`Imported ${result.insertedCount}/${result.totalRows} GL rules`)
      await refresh()
    } catch (err) {
      toast.error(err.message || 'Bulk upload failed')
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  return (
    <div className="w-full space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-medium text-white">GL Codes</h1>
          <p className="text-white/40 text-sm mt-1">
            Chart-of-account rules, matched top to bottom. Vendor overrides always win regardless
            of position — order only matters among keyword rules.
          </p>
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
              onClick={() => setShowAddForm((v) => !v)}
              className="bg-accent hover:bg-accent/90 text-white text-sm font-medium px-4 py-2 rounded-lg transition-colors"
            >
              + Add GL Rule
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
        </div>
      )}

      {isAdmin && showAddForm && (
        <form onSubmit={handleAdd} className="bg-surface-card border border-surface-border rounded-lg p-4 grid grid-cols-5 gap-3 items-end">
          <div>
            <label className="block text-xs text-white/40 mb-1">GL Code</label>
            <input required value={addForm.glCode} onChange={(e) => setAddForm({ ...addForm, glCode: e.target.value })}
              className="w-full bg-surface-raised border border-surface-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-accent" />
          </div>
          <div>
            <label className="block text-xs text-white/40 mb-1">GL Label</label>
            <input required value={addForm.glLabel} onChange={(e) => setAddForm({ ...addForm, glLabel: e.target.value })}
              className="w-full bg-surface-raised border border-surface-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-accent" />
          </div>
          <div>
            <label className="block text-xs text-white/40 mb-1">Keywords (comma-separated)</label>
            <input value={addForm.keywords} onChange={(e) => setAddForm({ ...addForm, keywords: e.target.value })}
              className="w-full bg-surface-raised border border-surface-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-accent" />
          </div>
          <div>
            <label className="block text-xs text-white/40 mb-1">Vendor Code Override</label>
            <input value={addForm.vendorCodeOverride} onChange={(e) => setAddForm({ ...addForm, vendorCodeOverride: e.target.value })}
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

      {isLoading ? (
        <div className="flex items-center justify-center py-20">
          <div className="loader" />
        </div>
      ) : (
        <div className="bg-surface-card border border-surface-border rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-border bg-surface-raised/40">
                  {isAdmin && <th className="text-left text-white/40 font-normal px-4 py-4 w-16">Order</th>}
                  <th className="text-left text-white/40 font-normal px-6 py-4">GL Code</th>
                  <th className="text-left text-white/40 font-normal px-6 py-4">Label</th>
                  <th className="text-left text-white/40 font-normal px-6 py-4">Keywords</th>
                  <th className="text-left text-white/40 font-normal px-6 py-4">Vendor Override</th>
                  {isAdmin && <th className="text-right text-white/40 font-normal px-6 py-4">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-border">
                {rules.map((rule, index) => (
                  <tr key={rule.id} className="hover:bg-surface-raised/20 transition-colors">
                    {isAdmin && (
                      <td className="px-4 py-3">
                        <div className="flex flex-col gap-0.5">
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
                          <input value={editForm.glCode} onChange={(e) => setEditForm({ ...editForm, glCode: e.target.value })}
                            className="w-full bg-surface-raised border border-surface-border rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-accent" />
                        </td>
                        <td className="px-6 py-3">
                          <input value={editForm.glLabel} onChange={(e) => setEditForm({ ...editForm, glLabel: e.target.value })}
                            className="w-full bg-surface-raised border border-surface-border rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-accent" />
                        </td>
                        <td className="px-6 py-3">
                          <input value={editForm.keywords} onChange={(e) => setEditForm({ ...editForm, keywords: e.target.value })}
                            className="w-full bg-surface-raised border border-surface-border rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-accent" />
                        </td>
                        <td className="px-6 py-3">
                          <input value={editForm.vendorCodeOverride} onChange={(e) => setEditForm({ ...editForm, vendorCodeOverride: e.target.value })}
                            className="w-full bg-surface-raised border border-surface-border rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-accent" />
                        </td>
                        <td className="px-6 py-3 text-right space-x-3">
                          <button disabled={saving} onClick={() => handleSaveEdit(rule.id)} className="text-xs text-accent hover:text-accent/80 font-medium">Save</button>
                          <button onClick={() => setEditingId(null)} className="text-xs text-white/40 hover:text-white">Cancel</button>
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="px-6 py-4 font-mono text-xs text-white/70">{rule.glCode}</td>
                        <td className="px-6 py-4 text-white/70">{rule.glLabel}</td>
                        <td className="px-6 py-4 text-xs text-white/40 truncate max-w-xs">{(rule.keywords ?? []).join(', ') || '—'}</td>
                        <td className="px-6 py-4 font-mono text-xs text-white/40">{rule.vendorCodeOverride || '—'}</td>
                        {isAdmin && (
                          <td className="px-6 py-4 text-right space-x-3">
                            <button onClick={() => startEdit(rule)} className="text-xs text-white/50 hover:text-white font-medium">Edit</button>
                            <button onClick={() => handleDelete(rule)} className="text-xs text-red-400 hover:text-red-300 font-medium">Delete</button>
                          </td>
                        )}
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {rules.length === 0 && (
              <p className="text-center text-white/30 text-sm py-12">No GL rules yet</p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
