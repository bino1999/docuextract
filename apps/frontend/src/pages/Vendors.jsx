import { useState, useRef } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import {
  getVendors,
  createVendor,
  updateVendor,
  deleteVendor,
  bulkUploadVendors,
} from '../lib/api'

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
  const isAdmin = localStorage.getItem('role') === 'admin'
  const fileInputRef = useRef(null)

  const [showAddForm, setShowAddForm] = useState(false)
  const [addForm, setAddForm] = useState(emptyForm)
  const [editingId, setEditingId] = useState(null)
  const [editForm, setEditForm] = useState(emptyForm)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadResult, setUploadResult] = useState(null)

  const { data: vendors = [], isLoading } = useQuery({
    queryKey: ['vendors', clientId],
    queryFn: () => getVendors(clientId),
  })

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

  async function handleDelete(vendor) {
    if (!window.confirm(`Delete vendor "${vendor.vendorName}"? This cannot be undone.`)) return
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
        </div>
      )}

      {isAdmin && showAddForm && (
        <form onSubmit={handleAdd} className="bg-surface-card border border-surface-border rounded-lg p-4 grid grid-cols-5 gap-3 items-end">
          <div>
            <label className="block text-xs text-white/40 mb-1">Vendor Code</label>
            <input required value={addForm.vendorCode} onChange={(e) => setAddForm({ ...addForm, vendorCode: e.target.value })}
              className="w-full bg-surface-raised border border-surface-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-accent" />
          </div>
          <div>
            <label className="block text-xs text-white/40 mb-1">Vendor Name</label>
            <input required value={addForm.vendorName} onChange={(e) => setAddForm({ ...addForm, vendorName: e.target.value })}
              className="w-full bg-surface-raised border border-surface-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-accent" />
          </div>
          <div>
            <label className="block text-xs text-white/40 mb-1">Type</label>
            <select value={addForm.creditorType} onChange={(e) => setAddForm({ ...addForm, creditorType: e.target.value })}
              className="w-full bg-surface-raised border border-surface-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-accent">
              <option value="TRADE">TRADE</option>
              <option value="OTHERS">OTHERS</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-white/40 mb-1">Aliases (comma-separated)</label>
            <input value={addForm.aliases} onChange={(e) => setAddForm({ ...addForm, aliases: e.target.value })}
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
                  <th className="text-left text-white/40 font-normal px-6 py-4">Vendor Code</th>
                  <th className="text-left text-white/40 font-normal px-6 py-4">Vendor Name</th>
                  <th className="text-left text-white/40 font-normal px-6 py-4">Type</th>
                  <th className="text-left text-white/40 font-normal px-6 py-4">Aliases</th>
                  {isAdmin && <th className="text-right text-white/40 font-normal px-6 py-4">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-border">
                {vendors.map((vendor) => (
                  <tr key={vendor.id} className="hover:bg-surface-raised/20 transition-colors">
                    {editingId === vendor.id ? (
                      <>
                        <td className="px-6 py-3">
                          <input value={editForm.vendorCode} onChange={(e) => setEditForm({ ...editForm, vendorCode: e.target.value })}
                            className="w-full bg-surface-raised border border-surface-border rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-accent" />
                        </td>
                        <td className="px-6 py-3">
                          <input value={editForm.vendorName} onChange={(e) => setEditForm({ ...editForm, vendorName: e.target.value })}
                            className="w-full bg-surface-raised border border-surface-border rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-accent" />
                        </td>
                        <td className="px-6 py-3">
                          <select value={editForm.creditorType} onChange={(e) => setEditForm({ ...editForm, creditorType: e.target.value })}
                            className="bg-surface-raised border border-surface-border rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-accent">
                            <option value="TRADE">TRADE</option>
                            <option value="OTHERS">OTHERS</option>
                          </select>
                        </td>
                        <td className="px-6 py-3">
                          <input value={editForm.aliases} onChange={(e) => setEditForm({ ...editForm, aliases: e.target.value })}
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
                            <button onClick={() => handleDelete(vendor)} className="text-xs text-red-400 hover:text-red-300 font-medium">Delete</button>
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
          </div>
        </div>
      )}
    </div>
  )
}
