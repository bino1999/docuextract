import { useState, useEffect, useRef } from 'react'
import { useParams, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Document, Page, pdfjs } from 'react-pdf'
import pdfjsWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import toast from 'react-hot-toast'
import {
  getJobStatus, getJobRows, getReviewSummary, getJobFileUrl, approveRow,
  createRow, updateRowFields, deleteRow, deleteJob, getVendors, getGLCodes,
} from '../lib/api'
import StatusBadge from '../components/StatusBadge'
import MappingPickerModal from '../components/MappingPickerModal'
import ConfirmModal from '../components/ConfirmModal'

pdfjs.GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl

const REVIEW_REASON_META = {
  vendor_unmatched:   { label: 'Vendor Unmatched',   color: 'text-amber-400',  bg: 'bg-amber-500/15 border-amber-500/30',  dot: 'bg-amber-400' },
  gl_unmatched:       { label: 'Account Code Unmatched', color: 'text-orange-400', bg: 'bg-orange-500/15 border-orange-500/30', dot: 'bg-orange-400' },
  low_confidence:     { label: 'Low Confidence',     color: 'text-red-400',    bg: 'bg-red-500/15 border-red-500/30',       dot: 'bg-red-400' },
  row_count_mismatch: { label: 'Row Mismatch',        color: 'text-purple-400', bg: 'bg-purple-500/15 border-purple-500/30', dot: 'bg-purple-400' },
}

const STATUS_FILTERS = [
  { label: 'All',          value: '' },
  { label: 'Approved',     value: 'approved' },
  { label: 'Needs Review', value: 'needs_review' },
  { label: 'Reviewed',     value: 'reviewed' },
  { label: 'Raw',          value: 'raw' },
]

const ROW_STATUS_STYLES = {
  approved:     'bg-green-500/20 text-green-300 border border-green-500/30 ring-1 ring-green-500/20',
  reviewed:     'bg-accent/20 text-accent border border-accent/30 ring-1 ring-accent/20',
  needs_review: 'bg-amber-500/20 text-amber-300 border border-amber-500/30 ring-1 ring-amber-500/20',
  raw:          'bg-white/10 text-white/50 border border-white/10',
}

const ROW_STATUS_LABELS = {
  approved:     'Approved',
  reviewed:     'Reviewed',
  needs_review: 'Needs Review',
  raw:          'Raw',
}

const ROW_STATUS_DOT = {
  approved:     'bg-green-400',
  reviewed:     'bg-accent',
  needs_review: 'bg-amber-400',
  raw:          'bg-white/30',
}

function initialEdit(r) {
  return {
    vendorCode:          r.vendorCode          ?? '',
    vendorNameMatched:   r.vendorNameMatched   ?? '',
    glCode:              r.glCode              ?? '',
    glLabel:             r.glLabel             ?? '',
    date:                r.date ? r.date.slice(0, 10) : '',
    documentDescription: r.documentDescription ?? '',
    documentCategory:    r.documentCategory    ?? '',
    invoiceNumber:       r.invoiceNumber       ?? '',
    cnNumber:            r.cnNumber            ?? '',
    debit:               r.debit  != null ? String(r.debit)  : '',
    credit:              r.credit != null ? String(r.credit) : '',
    outletCode:          r.outletCode          ?? '',
    pageNumber:          r.pageNumber != null  ? String(r.pageNumber) : '',
    extractionRemarks:   r.extractionRemarks   ?? '',
  }
}

function isEditValid(edit) {
  return Boolean(
    edit.vendorCode.trim() &&
    edit.vendorNameMatched.trim() &&
    edit.glCode.trim() &&
    edit.glLabel.trim()
  )
}

function EditableCell({ value, onChange, highlight, placeholder }) {
  return (
    <input
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={`w-full bg-transparent border rounded px-2 py-1 text-xs font-mono text-white placeholder-white/20 focus:outline-none focus:border-accent transition-colors min-w-[100px] ${
        highlight
          ? 'border-amber-500/60 bg-amber-500/8'
          : 'border-surface-border hover:border-white/20 focus:border-accent'
      }`}
    />
  )
}

function DocumentPanel({ jobId, pageNumber, onPageChange, onDeleteBroken }) {
  const [fileUrl, setFileUrl] = useState(null)
  const [error, setError]     = useState(null)
  const [numPages, setNumPages]     = useState(null)
  const [scale, setScale]           = useState(1)
  const [isPanning, setIsPanning]   = useState(false)
  const viewerRef = useRef(null)

  // Click-and-drag panning for zoomed PDFs (native scrollbars alone are fiddly at high zoom)
  function handlePanStart(e) {
    if (e.button !== 0) return
    const el = viewerRef.current
    if (!el) return
    e.preventDefault()

    const start = { x: e.clientX, y: e.clientY, scrollLeft: el.scrollLeft, scrollTop: el.scrollTop }
    setIsPanning(true)

    function onMove(ev) {
      el.scrollLeft = start.scrollLeft - (ev.clientX - start.x)
      el.scrollTop = start.scrollTop - (ev.clientY - start.y)
    }
    function onUp() {
      setIsPanning(false)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  useEffect(() => {
    let objectUrl = null
    let cancelled  = false

    getJobFileUrl(jobId)
      .then((url) => {
        if (cancelled) { URL.revokeObjectURL(url); return }
        objectUrl = url
        setFileUrl(url)
      })
      .catch((err) => !cancelled && setError(err.message || 'Failed to load document'))

    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [jobId])

  return (
    <div className="w-2/5 flex flex-col bg-surface-card border border-surface-border rounded-lg overflow-hidden">
      {/* Viewer toolbar */}
      <div className="flex items-center justify-between gap-3 px-3 py-2 border-b border-surface-border bg-surface-raised/40 flex-shrink-0">
        <div className="flex items-center gap-2">
          <button
            onClick={() => onPageChange(Math.max(1, pageNumber - 1))}
            disabled={pageNumber <= 1}
            className="text-white/50 hover:text-white disabled:opacity-20 disabled:cursor-not-allowed transition-colors text-xs px-2 py-1 rounded bg-surface-raised"
          >
            ‹
          </button>
          <span className="text-xs text-white/40 font-mono whitespace-nowrap">
            Page {pageNumber}{numPages ? ` / ${numPages}` : ''}
          </span>
          <button
            onClick={() => onPageChange(Math.min(numPages ?? pageNumber, pageNumber + 1))}
            disabled={!numPages || pageNumber >= numPages}
            className="text-white/50 hover:text-white disabled:opacity-20 disabled:cursor-not-allowed transition-colors text-xs px-2 py-1 rounded bg-surface-raised"
          >
            ›
          </button>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setScale((s) => Math.max(0.5, +(s - 0.2).toFixed(1)))}
            className="text-white/50 hover:text-white transition-colors text-xs px-2 py-1 rounded bg-surface-raised"
          >
            −
          </button>
          <span className="text-xs text-white/40 font-mono w-10 text-center">{Math.round(scale * 100)}%</span>
          <button
            onClick={() => setScale((s) => Math.min(3, +(s + 0.2).toFixed(1)))}
            className="text-white/50 hover:text-white transition-colors text-xs px-2 py-1 rounded bg-surface-raised"
          >
            +
          </button>
        </div>
      </div>

      {/* Viewer body */}
      <div
        ref={viewerRef}
        onMouseDown={handlePanStart}
        className={`flex-1 overflow-auto bg-black/20 p-4 select-none ${isPanning ? 'cursor-grabbing' : 'cursor-grab'}`}
      >
        <div className="w-fit mx-auto">
          {error ? (
            <div className="mt-8 flex flex-col items-center gap-3">
              <p className="text-red-400 text-sm">{error}</p>
              {onDeleteBroken && (
                <button
                  onClick={onDeleteBroken}
                  className="text-xs font-medium px-3 py-1.5 rounded bg-red-500/10 border border-red-500/30 text-red-400 hover:bg-red-500/20 transition-colors"
                >
                  Delete this file
                </button>
              )}
            </div>
          ) : !fileUrl ? (
            <div className="loader mt-8" />
          ) : (
            <Document
              file={fileUrl}
              onLoadSuccess={({ numPages }) => setNumPages(numPages)}
              onLoadError={(err) => setError(err.message || 'Failed to render PDF')}
              loading={<div className="loader mt-8" />}
            >
              <Page pageNumber={pageNumber} scale={scale} renderAnnotationLayer={false} renderTextLayer={false} />
            </Document>
          )}
        </div>
      </div>
    </div>
  )
}

function AddRecordModal({ defaultPageNumber, vendorOptions, vendorOptionsLoading, glOptions, glOptionsLoading, onClose, onCreated }) {
  const [form, setForm] = useState({
    outletCode: '',
    date: '',
    documentCategory: 'INVOICE',
    documentDescription: '',
    vendorNameRaw: '',
    invoiceNumber: '',
    cnNumber: '',
    debit: '',
    credit: '',
    vendorCode: '',
    vendorNameMatched: '',
    glCode: '',
    glLabel: '',
    pageNumber: String(defaultPageNumber ?? 1),
    extractionRemarks: '',
  })
  const [saving, setSaving] = useState(false)
  const [activePicker, setActivePicker] = useState(null) // 'vendor' | 'account' | null

  function set(field, value) {
    setForm((prev) => {
      const next = { ...prev, [field]: value }
      // Typing a code that matches this client's master data auto-fills the paired label.
      if (field === 'glCode') {
        const match = glOptions.find((g) => g.glCode === value)
        if (match) next.glLabel = match.glLabel
      }
      if (field === 'vendorCode') {
        const match = vendorOptions.find((v) => v.vendorCode === value)
        if (match) next.vendorNameMatched = match.vendorName
      }
      return next
    })
  }

  function setFields(fields) {
    setForm((prev) => ({ ...prev, ...fields }))
  }

  const isValid = Boolean(
    form.outletCode.trim() &&
    form.date.trim() &&
    form.documentDescription.trim() &&
    form.documentCategory.trim() &&
    form.vendorNameRaw.trim()
  )

  async function handleSubmit(e) {
    e.preventDefault()
    if (!isValid || saving) return
    setSaving(true)
    try {
      await onCreated({
        ...form,
        pageNumber: form.pageNumber ? Number(form.pageNumber) : undefined,
        debit: form.debit || null,
        credit: form.credit || null,
      })
    } finally {
      setSaving(false)
    }
  }

  const inputClass = "w-full bg-transparent border border-surface-border rounded px-2.5 py-1.5 text-xs text-white placeholder-white/20 focus:outline-none focus:border-accent transition-colors"
  const labelClass = "text-[10px] text-white/40 uppercase tracking-wider mb-1 block"

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
        className="bg-surface-card border border-surface-border rounded-lg w-full max-w-2xl max-h-[85vh] overflow-auto flex flex-col"
      >
        <div className="px-5 py-4 border-b border-surface-border flex items-center justify-between flex-shrink-0">
          <h2 className="text-sm font-medium text-white">Add Record</h2>
          <button type="button" onClick={onClose} className="text-white/40 hover:text-white transition-colors text-lg leading-none">×</button>
        </div>

        <div className="px-5 py-4 grid grid-cols-2 gap-3 overflow-auto">
          <div>
            <label className={labelClass}>Outlet Code *</label>
            <input className={inputClass} value={form.outletCode} onChange={(e) => set('outletCode', e.target.value)} placeholder="F5063" required />
          </div>
          <div>
            <label className={labelClass}>Doc Category *</label>
            <select className={inputClass} value={form.documentCategory} onChange={(e) => set('documentCategory', e.target.value)}>
              <option value="INVOICE">INVOICE</option>
              <option value="SOA">SOA</option>
              <option value="CN">CN</option>
              <option value="PAYMENT">PAYMENT</option>
            </select>
          </div>
          <div>
            <label className={labelClass}>Date *</label>
            <input type="date" className={inputClass} value={form.date} onChange={(e) => set('date', e.target.value)} required />
          </div>
          <div>
            <label className={labelClass}>Page Number</label>
            <input type="number" min="1" className={inputClass} value={form.pageNumber} onChange={(e) => set('pageNumber', e.target.value)} />
          </div>
          <div>
            <label className={labelClass}>Invoice #</label>
            <input className={inputClass} value={form.invoiceNumber} onChange={(e) => set('invoiceNumber', e.target.value)} />
          </div>
          <div>
            <label className={labelClass}>CN #</label>
            <input className={inputClass} value={form.cnNumber} onChange={(e) => set('cnNumber', e.target.value)} />
          </div>
          <div className="col-span-2">
            <label className={labelClass}>Description *</label>
            <input className={inputClass} value={form.documentDescription} onChange={(e) => set('documentDescription', e.target.value)} required />
          </div>
          <div>
            <label className={labelClass}>Vendor Name (raw) *</label>
            <input className={inputClass} value={form.vendorNameRaw} onChange={(e) => set('vendorNameRaw', e.target.value)} required />
          </div>
          <div>
            <label className={labelClass}>Vendor Name (matched)</label>
            <input className={inputClass} value={form.vendorNameMatched} onChange={(e) => set('vendorNameMatched', e.target.value)} />
          </div>
          <div>
            <label className={labelClass}>Vendor Code</label>
            <div className="flex items-center gap-1.5">
              <input className={inputClass} value={form.vendorCode} onChange={(e) => set('vendorCode', e.target.value)} placeholder="4000/I01" />
              <button
                type="button"
                onClick={() => setActivePicker('vendor')}
                title="Map vendor code"
                className="flex-shrink-0 text-[10px] font-medium px-2 py-1.5 rounded bg-accent/10 border border-accent/30 text-accent hover:bg-accent/20 transition-colors"
              >
                Map
              </button>
            </div>
          </div>
          <div>
            <label className={labelClass}>Account Code</label>
            <div className="flex items-center gap-1.5">
              <input className={inputClass} value={form.glCode} onChange={(e) => set('glCode', e.target.value)} placeholder="6011/000" />
              <button
                type="button"
                onClick={() => setActivePicker('account')}
                title="Map account code"
                className="flex-shrink-0 text-[10px] font-medium px-2 py-1.5 rounded bg-accent/10 border border-accent/30 text-accent hover:bg-accent/20 transition-colors"
              >
                Map
              </button>
            </div>
          </div>
          <div className="col-span-2">
            <label className={labelClass}>Account Description</label>
            <input className={inputClass} value={form.glLabel} onChange={(e) => set('glLabel', e.target.value)} />
          </div>
          <div>
            <label className={labelClass}>Debit</label>
            <input className={inputClass} value={form.debit} onChange={(e) => set('debit', e.target.value)} placeholder="0.00" />
          </div>
          <div>
            <label className={labelClass}>Credit</label>
            <input className={inputClass} value={form.credit} onChange={(e) => set('credit', e.target.value)} placeholder="0.00" />
          </div>
          <div className="col-span-2">
            <label className={labelClass}>Extraction Remarks</label>
            <input className={inputClass} value={form.extractionRemarks} onChange={(e) => set('extractionRemarks', e.target.value)} />
          </div>
        </div>

        <div className="px-5 py-3 border-t border-surface-border flex items-center justify-end gap-2 flex-shrink-0">
          <button type="button" onClick={onClose} className="text-xs font-medium px-3 py-1.5 rounded bg-white/5 border border-white/10 text-white/60 hover:bg-white/10 transition-colors">
            Cancel
          </button>
          <button type="submit" disabled={!isValid || saving} className="text-xs font-medium px-3 py-1.5 rounded bg-accent hover:bg-accent/90 disabled:opacity-40 disabled:cursor-not-allowed text-white transition-colors">
            {saving ? 'Saving…' : 'Add Record'}
          </button>
        </div>
      </form>

      {activePicker && (
        <MappingPickerModal
          title={activePicker === 'vendor' ? 'Select Vendor Code' : 'Select Account Code'}
          isLoading={activePicker === 'vendor' ? vendorOptionsLoading : glOptionsLoading}
          items={
            activePicker === 'vendor'
              ? vendorOptions.map((v) => ({ id: v.id, code: v.vendorCode, label: v.vendorName }))
              : glOptions.map((g) => ({ id: g.id, code: g.glCode, label: g.glLabel }))
          }
          onSelect={(item) => {
            setFields(
              activePicker === 'vendor'
                ? { vendorCode: item.code, vendorNameMatched: item.label }
                : { glCode: item.code, glLabel: item.label }
            )
          }}
          onClose={() => setActivePicker(null)}
        />
      )}
    </div>
  )
}

export default function JobDetails() {
  const { clientId, jobId }  = useParams()
  const navigate   = useNavigate()
  const queryClient = useQueryClient()
  const [searchParams] = useSearchParams()

  const [filter, setFilter] = useState(() => searchParams.get('filter') || '')
  const [search, setSearch] = useState('')
  const [pageNumber, setPageNumber] = useState(1)
  const [pageFilterOn, setPageFilterOn] = useState(true)
  const [edits, setEdits]   = useState({})
  const [saving, setSaving] = useState(new Set())
  const [editingIds, setEditingIds] = useState(new Set())
  const [deletingIds, setDeletingIds] = useState(new Set())
  const [showAddModal, setShowAddModal] = useState(false)
  const [confirmAction, setConfirmAction] = useState(null) // { title, message, run } | null

  const { data: job, isLoading: jobLoading } = useQuery({
    queryKey: ['job', jobId],
    queryFn:  () => getJobStatus(jobId),
  })

  const { data: rows = [], isLoading: rowsLoading } = useQuery({
    queryKey: ['job-rows', jobId, filter],
    queryFn:  () => getJobRows(jobId, filter),
    staleTime: 0,
  })

  const { data: allRows = [] } = useQuery({
    queryKey: ['job-rows', jobId, ''],
    queryFn:  () => getJobRows(jobId),
    staleTime: 0,
  })

  const { data: reviewSummary } = useQuery({
    queryKey: ['review-summary', jobId],
    queryFn:  () => getReviewSummary(jobId),
    enabled:  job?.status === 'pending_review',
    staleTime: 0,
  })

  // This client's vendor/GL master lists, used for the "Map Vendor"/"Map Account" pickers
  // and to auto-fill the paired label when a reviewer types a known code by hand.
  const { data: vendorOptions = [], isLoading: vendorOptionsLoading } = useQuery({
    queryKey: ['vendors', clientId],
    queryFn:  () => getVendors(clientId),
  })

  const { data: glOptions = [], isLoading: glOptionsLoading } = useQuery({
    queryKey: ['glCodes', clientId],
    queryFn:  () => getGLCodes(clientId),
  })

  const [mappingPicker, setMappingPicker] = useState(null) // { type: 'vendor' | 'account', row }
  const openVendorPicker  = (row) => setMappingPicker({ type: 'vendor', row })
  const openAccountPicker = (row) => setMappingPicker({ type: 'account', row })

  // Seed edit state for any needs_review row we haven't started editing yet,
  // without clobbering edits already in progress.
  useEffect(() => {
    setEdits((prev) => {
      let changed = false
      const next = { ...prev }
      for (const r of allRows) {
        if (r.status === 'needs_review' && !next[r.id]) {
          next[r.id] = initialEdit(r)
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [allRows])

  function getEdit(row) {
    return edits[row.id] ?? initialEdit(row)
  }

  function updateEdit(row, field, value) {
    setEdits((prev) => {
      const current = prev[row.id] ?? initialEdit(row)
      const next = { ...current, [field]: value }
      // Typing a code that matches this client's master data auto-fills the paired label.
      if (field === 'glCode') {
        const match = glOptions.find((g) => g.glCode === value)
        if (match) next.glLabel = match.glLabel
      }
      if (field === 'vendorCode') {
        const match = vendorOptions.find((v) => v.vendorCode === value)
        if (match) next.vendorNameMatched = match.vendorName
      }
      return { ...prev, [row.id]: next }
    })
  }

  function updateEditFields(row, fields) {
    setEdits((prev) => ({
      ...prev,
      [row.id]: { ...(prev[row.id] ?? initialEdit(row)), ...fields },
    }))
  }

  async function invalidateAfterApprove() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['job-rows', jobId] }),
      queryClient.invalidateQueries({ queryKey: ['review-summary', jobId] }),
      queryClient.invalidateQueries({ queryKey: ['job', jobId] }),
    ])
  }

  async function handleApproveRow(row) {
    const edit = getEdit(row)
    if (!isEditValid(edit)) return
    setSaving((prev) => new Set(prev).add(row.id))
    try {
      await approveRow(jobId, row.id, edit)
      toast.success('Row approved')
      await invalidateAfterApprove()
    } catch (err) {
      toast.error(err.message || 'Failed to save row')
    } finally {
      setSaving((prev) => { const n = new Set(prev); n.delete(row.id); return n })
    }
  }

  function startEdit(row) {
    setEdits((prev) => ({ ...prev, [row.id]: prev[row.id] ?? initialEdit(row) }))
    setEditingIds((prev) => new Set(prev).add(row.id))
  }

  function cancelEdit(row) {
    setEditingIds((prev) => { const n = new Set(prev); n.delete(row.id); return n })
    setEdits((prev) => { const n = { ...prev }; delete n[row.id]; return n })
  }

  async function handleSaveManualEdit(row) {
    const edit = getEdit(row)
    if (!isEditValid(edit)) return
    setSaving((prev) => new Set(prev).add(row.id))
    try {
      await updateRowFields(jobId, row.id, edit)
      toast.success('Row updated')
      setEditingIds((prev) => { const n = new Set(prev); n.delete(row.id); return n })
      await invalidateAfterApprove()
    } catch (err) {
      toast.error(err.message || 'Failed to save row')
    } finally {
      setSaving((prev) => { const n = new Set(prev); n.delete(row.id); return n })
    }
  }

  function handleDeleteRow(row) {
    setConfirmAction({
      title: 'Delete this record?',
      message: 'This cannot be undone.',
      run: async () => {
        setDeletingIds((prev) => new Set(prev).add(row.id))
        try {
          await deleteRow(jobId, row.id)
          toast.success('Row deleted')
          await invalidateAfterApprove()
        } catch (err) {
          toast.error(err.message || 'Failed to delete row')
        } finally {
          setDeletingIds((prev) => { const n = new Set(prev); n.delete(row.id); return n })
        }
      },
    })
  }

  async function handleAddRecord(data) {
    try {
      await createRow(jobId, data)
      toast.success('Record added')
      setShowAddModal(false)
      await invalidateAfterApprove()
    } catch (err) {
      toast.error(err.message || 'Failed to add record')
    }
  }

  function handleDeleteJob() {
    setConfirmAction({
      title: 'Delete this file?',
      message: 'This will remove the file and all its extracted records. This cannot be undone.',
      run: async () => {
        try {
          await deleteJob(jobId)
          toast.success('Job deleted')
          navigate(`/clients/${clientId}/dashboard`)
        } catch (err) {
          toast.error(err.message || 'Failed to delete job')
        }
      },
    })
  }

  const needsReviewRows = allRows.filter((r) => r.status === 'needs_review')
  const validPendingRows = needsReviewRows.filter((r) => isEditValid(getEdit(r)))

  async function handleApproveAllValid() {
    if (validPendingRows.length === 0) return
    setSaving(new Set(validPendingRows.map((r) => r.id)))

    const results = await Promise.allSettled(
      validPendingRows.map((r) => approveRow(jobId, r.id, getEdit(r)).then(() => r.id))
    )

    let failCount = 0
    for (const result of results) if (result.status === 'rejected') failCount++

    setSaving(new Set())
    await invalidateAfterApprove()

    if (failCount > 0) toast.error(`${failCount} row(s) failed to save`)
    else toast.success(`All ${results.length} rows approved!`)
  }

  // Filter to the page currently open in the PDF viewer, unless toggled off
  const pageScoped = pageFilterOn ? rows.filter(r => r.pageNumber === pageNumber) : rows

  // Client-side search across multiple fields
  const searchTerm = search.trim().toLowerCase()
  const filtered = searchTerm
    ? pageScoped.filter(r =>
        [
          r.documentDescription,
          r.documentCategory,
          r.vendorNameRaw,
          r.vendorNameMatched,
          r.vendorCode,
          r.invoiceNumber,
          r.cnNumber,
          r.glCode,
          r.glLabel,
          r.outletCode,
          r.companyName,
          r.originalFilename,
          r.extractionRemarks,
        ].some(v => v?.toLowerCase().includes(searchTerm))
      )
    : pageScoped

  const isLoading = jobLoading || rowsLoading

  const rowStats = {
    total:       allRows.length,
    approved:    allRows.filter(r => r.status === 'approved').length,
    reviewed:    allRows.filter(r => r.status === 'reviewed').length,
    needsReview: allRows.filter(r => r.status === 'needs_review').length,
    raw:         allRows.filter(r => r.status === 'raw').length,
  }

  return (
    <div className="h-full flex flex-col gap-2 min-h-0">
      {/* Header row */}
      <div className="flex items-center justify-between gap-3 flex-shrink-0 flex-wrap">
        <div className="flex items-center gap-3 min-w-0 flex-wrap">
          <button
            onClick={() => navigate(`/clients/${clientId}/dashboard`)}
            className="text-xs text-white/30 hover:text-white/60 transition-colors flex items-center gap-1 flex-shrink-0"
          >
            ← Dashboard
          </button>
          <h1 className="text-sm font-medium text-white truncate max-w-md">
            {job?.originalFilename ?? 'Loading…'}
          </h1>
          {job?.outletCode && (
            <span className="text-[10px] font-mono text-white/40 bg-surface-raised px-1.5 py-0.5 rounded flex-shrink-0">
              {job.outletCode}
            </span>
          )}
          {job && <span className="flex-shrink-0"><StatusBadge status={job.status} /></span>}
          {job?.createdAt && (
            <span className="text-[10px] text-white/30 flex-shrink-0">
              {new Date(job.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
            </span>
          )}

          {/* Row stats, inline */}
          <div className="flex items-center gap-2.5 pl-2 ml-1 border-l border-surface-border flex-shrink-0">
            {[
              { label: 'Total',   value: rowStats.total,       color: 'text-white' },
              { label: 'Appr.',   value: rowStats.approved,    color: 'text-green-400' },
              { label: 'Rev.',    value: rowStats.reviewed,    color: 'text-accent' },
              { label: 'Needs Review', value: rowStats.needsReview, color: 'text-amber-400' },
              { label: 'Raw',     value: rowStats.raw,         color: 'text-white/40' },
            ].map(({ label, value, color }) => (
              <span key={label} className="text-[10px] text-white/30 whitespace-nowrap">
                {label} <span className={`font-mono font-semibold ${color}`}>{value}</span>
              </span>
            ))}
          </div>
        </div>

        {/* Action buttons */}
        <div className="flex items-center gap-2 flex-shrink-0">
          {job?.status === 'pending_review' && reviewSummary && (
            <div className="flex items-center gap-1 mr-1">
              {Object.entries(reviewSummary.byReason)
                .filter(([, count]) => count > 0)
                .map(([key, count]) => {
                  const meta = REVIEW_REASON_META[key]
                  return meta ? (
                    <span
                      key={key}
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium border ${meta.bg} ${meta.color}`}
                    >
                      <span className={`w-1 h-1 rounded-full ${meta.dot}`} />
                      {meta.label} ({count})
                    </span>
                  ) : null
                })}
            </div>
          )}
          {job?.status === 'pending_review' && filter !== 'needs_review' && (
            <button
              onClick={() => setFilter('needs_review')}
              className="flex items-center gap-1.5 bg-amber-500 hover:bg-amber-400 text-black text-xs font-medium px-2.5 py-1.5 rounded-md transition-colors"
            >
              <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
              </svg>
              Start Review
            </button>
          )}
          <button
            onClick={() => navigate(`/clients/${clientId}/jobs/${jobId}/export`)}
            className="flex items-center gap-1.5 bg-accent hover:bg-accent/90 text-white text-xs font-medium px-2.5 py-1.5 rounded-md transition-colors"
          >
            <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
            </svg>
            Export to Excel
          </button>
        </div>
      </div>

      {/* Split screen: uploaded document (left) | extraction results (right) */}
      <div className="flex gap-3 flex-1 min-h-0">
        <DocumentPanel key={jobId} jobId={jobId} pageNumber={pageNumber} onPageChange={setPageNumber} onDeleteBroken={handleDeleteJob} />

        <div className="w-3/5 flex flex-col gap-2 min-h-0">

      {/* Table toolbar */}
      <div className="flex items-center justify-between gap-4 flex-shrink-0">
        {/* Status filter tabs */}
        <div className="flex items-center gap-1 bg-surface-card border border-surface-border rounded-lg p-1">
          {STATUS_FILTERS.map(f => (
            <button
              key={f.value}
              onClick={() => setFilter(f.value)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                filter === f.value
                  ? 'bg-surface-raised text-white'
                  : 'text-white/40 hover:text-white/70'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setPageFilterOn(v => !v)}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap border ${
              pageFilterOn
                ? 'bg-accent/15 border-accent/30 text-accent'
                : 'bg-surface-card border-surface-border text-white/40 hover:text-white/70'
            }`}
            title={pageFilterOn ? 'Showing only records on this PDF page' : 'Showing records from all pages'}
          >
            {pageFilterOn ? `Page ${pageNumber} only` : 'All pages'}
          </button>

          <button
            onClick={() => setShowAddModal(true)}
            className="text-xs font-medium px-2.5 py-1.5 rounded-lg bg-surface-card border border-surface-border text-white/60 hover:text-white hover:border-white/20 transition-colors whitespace-nowrap"
          >
            + Add Record
          </button>

          {filter === 'needs_review' && needsReviewRows.length > 0 && (
            <button
              onClick={handleApproveAllValid}
              disabled={validPendingRows.length === 0}
              className="bg-accent hover:bg-accent/90 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium px-3 py-2 rounded-lg text-xs transition-colors whitespace-nowrap"
            >
              Approve All Valid ({validPendingRows.length})
            </button>
          )}

          {/* Search */}
          <div className="relative w-72">
            <svg className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-white/30" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search description, vendor, account code…"
              className="w-full bg-surface-card border border-surface-border rounded-lg pl-8 pr-3 py-2 text-xs text-white placeholder-white/20 focus:outline-none focus:border-accent/50 transition-colors"
            />
          </div>
        </div>
      </div>

      {/* Transactions table */}
      <div className="bg-surface-card border border-surface-border rounded-lg overflow-hidden flex-1 min-h-0 flex flex-col">
        {isLoading ? (
          <div className="flex items-center justify-center py-20">
            <div className="loader" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <svg className="h-10 w-10 text-white/20 mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
            <p className="text-white/40 text-sm font-medium">No rows found</p>
            <p className="text-white/20 text-xs mt-1">
              Try changing the filter, clearing the search{pageFilterOn ? ', or turning off the page filter' : ''}
            </p>
          </div>
        ) : (
          <>
          <div className="overflow-auto flex-1 min-h-0">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-surface-border bg-surface-raised sticky top-0 z-10">
                  <th className="sticky left-0 z-20 bg-surface-raised border-r border-surface-border text-center text-white/40 font-medium px-3 py-3 w-12">#</th>
                  <th className="text-left text-white/40 font-medium px-4 py-3 whitespace-nowrap">Company</th>
                  <th className="text-left text-white/40 font-medium px-4 py-3 whitespace-nowrap">Outlet Code</th>
                  <th className="text-left text-white/40 font-medium px-4 py-3 whitespace-nowrap">Doc Category</th>
                  <th className="text-left text-white/40 font-medium px-4 py-3 whitespace-nowrap">Date</th>
                  <th className="text-left text-white/40 font-medium px-4 py-3 whitespace-nowrap">Invoice #</th>
                  <th className="text-left text-white/40 font-medium px-4 py-3 whitespace-nowrap">CN #</th>
                  <th className="text-left text-white/40 font-medium px-4 py-3 min-w-[200px]">Description</th>
                  <th className="text-left text-white/40 font-medium px-4 py-3 whitespace-nowrap">Vendor Code</th>
                  <th className="text-left text-white/40 font-medium px-4 py-3 min-w-[140px]">Vendor Name</th>
                  <th className="text-left text-white/40 font-medium px-4 py-3 whitespace-nowrap">Account Code</th>
                  <th className="text-left text-white/40 font-medium px-4 py-3 min-w-[140px]">Account Desc.</th>
                  <th className="text-right text-white/40 font-medium px-4 py-3 whitespace-nowrap">Debit</th>
                  <th className="text-right text-white/40 font-medium px-4 py-3 whitespace-nowrap">Credit</th>
                  <th className="text-left text-white/40 font-medium px-4 py-3 whitespace-nowrap">Page</th>
                  <th className="text-left text-white/40 font-medium px-4 py-3 min-w-[160px]">File Name</th>
                  <th className="text-left text-white/40 font-medium px-4 py-3 min-w-[160px]">Extraction Remarks</th>
                  <th className="text-left text-white/40 font-medium px-4 py-3 whitespace-nowrap">Status</th>
                  <th className="text-left text-white/40 font-medium px-4 py-3 whitespace-nowrap">Review Reason</th>
                  <th className="text-left text-white/40 font-medium px-4 py-3 whitespace-nowrap">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-border">
                {filtered.map((row, rowIdx) => {
                  const isEditing  = row.status === 'needs_review' || editingIds.has(row.id)
                  const edit       = getEdit(row)
                  const isValid    = isEditValid(edit)
                  const isSaving   = saving.has(row.id)
                  const isDeleting = deletingIds.has(row.id)
                  const vendorFlag = row.reviewReason === 'vendor_unmatched' || row.reviewReason === 'low_confidence'
                  const glFlag     = row.reviewReason === 'gl_unmatched'     || row.reviewReason === 'low_confidence'

                  const cell = (field, staticContent, { placeholder = '', highlight = false } = {}) =>
                    isEditing ? (
                      <EditableCell
                        value={edit[field]}
                        onChange={(v) => updateEdit(row, field, v)}
                        highlight={highlight && !edit[field].trim()}
                        placeholder={placeholder}
                      />
                    ) : staticContent

                  return (
                  <tr
                    key={row.id}
                    onClick={() => setPageNumber(row.pageNumber || 1)}
                    className={`transition-colors cursor-pointer ${
                      isEditing ? 'bg-amber-500/[0.03] hover:bg-amber-500/[0.06]' : 'hover:bg-surface-raised/20'
                    } ${pageNumber === row.pageNumber ? 'bg-accent/[0.06]' : ''}`}
                  >

                    {/* Row number */}
                    <td className="sticky left-0 z-[1] bg-surface-raised border-r border-surface-border text-center font-mono tabular-nums text-white/30 px-3 py-3">
                      {rowIdx + 1}
                    </td>

                    {/* Company Name */}
                    <td className="px-4 py-3 text-white/50 whitespace-nowrap">
                      {row.companyName ?? '—'}
                    </td>

                    {/* Outlet Code */}
                    <td className="px-4 py-3 font-mono text-white/50 whitespace-nowrap">
                      {cell('outletCode', row.outletCode
                        ? <span className="bg-surface-raised px-1.5 py-0.5 rounded">{row.outletCode}</span>
                        : '—', { placeholder: 'F5063' })}
                    </td>

                    {/* Document Category */}
                    <td className="px-4 py-3 whitespace-nowrap">
                      {cell('documentCategory', row.documentCategory
                        ? <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-mono font-medium bg-surface-raised text-white/50">{row.documentCategory}</span>
                        : '—', { placeholder: 'INVOICE' })}
                    </td>

                    {/* Date */}
                    <td className="px-4 py-3 text-white/50 whitespace-nowrap">
                      {cell('date', row.date
                        ? new Date(row.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
                        : '—', { placeholder: 'YYYY-MM-DD' })}
                    </td>

                    {/* Invoice Number */}
                    <td className="px-4 py-3 font-mono text-white/50 whitespace-nowrap">
                      {cell('invoiceNumber', row.invoiceNumber ?? '—', { placeholder: 'INV-001' })}
                    </td>

                    {/* CN Number */}
                    <td className="px-4 py-3 font-mono text-white/50 whitespace-nowrap">
                      {cell('cnNumber', row.cnNumber ?? '—', { placeholder: 'CN-001' })}
                    </td>

                    {/* Document Description */}
                    <td className="px-4 py-3 text-white/70 max-w-xs">
                      {cell('documentDescription',
                        <p className="truncate" title={row.documentDescription}>{row.documentDescription ?? '—'}</p>,
                        { placeholder: 'Description' })}
                    </td>

                    {/* Vendor Code */}
                    <td className="px-4 py-3 font-mono whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        {cell('vendorCode', row.vendorCode
                          ? <span className="text-white/60">{row.vendorCode}</span>
                          : <span className="text-amber-400/60">—</span>, { placeholder: '4000/I01', highlight: vendorFlag })}
                        {isEditing && (
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); openVendorPicker(row) }}
                            title="Map vendor code"
                            className="flex-shrink-0 text-[10px] font-medium px-1.5 py-0.5 rounded bg-accent/10 border border-accent/30 text-accent hover:bg-accent/20 transition-colors"
                          >
                            Map
                          </button>
                        )}
                      </div>
                    </td>

                    {/* Vendor Name */}
                    <td className="px-4 py-3 max-w-[160px]">
                      {cell('vendorNameMatched', (
                        <>
                          <p className="text-white/70 truncate" title={row.vendorNameMatched ?? row.vendorNameRaw}>
                            {row.vendorNameMatched ?? row.vendorNameRaw ?? '—'}
                          </p>
                          {row.vendorNameMatched && row.vendorNameRaw !== row.vendorNameMatched && (
                            <p className="text-white/25 truncate mt-0.5 text-[10px]" title={row.vendorNameRaw}>
                              raw: {row.vendorNameRaw}
                            </p>
                          )}
                        </>
                      ), { placeholder: 'Vendor name', highlight: vendorFlag })}
                    </td>

                    {/* Account Code (GL Code) */}
                    <td className="px-4 py-3 font-mono whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        {cell('glCode', row.glCode
                          ? <span className="text-white/60">{row.glCode}</span>
                          : <span className="text-amber-400/60">—</span>, { placeholder: '6011/000', highlight: glFlag })}
                        {isEditing && (
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); openAccountPicker(row) }}
                            title="Map account code"
                            className="flex-shrink-0 text-[10px] font-medium px-1.5 py-0.5 rounded bg-accent/10 border border-accent/30 text-accent hover:bg-accent/20 transition-colors"
                          >
                            Map
                          </button>
                        )}
                      </div>
                    </td>

                    {/* Account Description (GL Label) */}
                    <td className="px-4 py-3 text-white/40 max-w-[160px]">
                      {cell('glLabel',
                        <p className="truncate text-[11px]" title={row.glLabel}>{row.glLabel ?? '—'}</p>,
                        { placeholder: 'Account description', highlight: glFlag })}
                    </td>

                    {/* Debit */}
                    <td className="px-4 py-3 font-mono text-right whitespace-nowrap text-red-400">
                      {cell('debit', row.debit != null ? `RM ${Number(row.debit).toFixed(2)}` : '—', { placeholder: '0.00' })}
                    </td>

                    {/* Credit */}
                    <td className="px-4 py-3 font-mono text-right whitespace-nowrap text-green-400">
                      {cell('credit', row.credit != null ? `RM ${Number(row.credit).toFixed(2)}` : '—', { placeholder: '0.00' })}
                    </td>

                    {/* Page Number */}
                    <td className="px-4 py-3 font-mono text-white/30">
                      {cell('pageNumber', row.pageNumber ?? '—', { placeholder: '1' })}
                    </td>

                    {/* File Name */}
                    <td className="px-4 py-3 font-mono text-white/30 max-w-[160px]">
                      <p className="truncate text-[10px]" title={row.originalFilename}>{row.originalFilename ?? '—'}</p>
                    </td>

                    {/* Extraction Remarks */}
                    <td className="px-4 py-3 text-amber-400/70 max-w-[160px]">
                      {cell('extractionRemarks',
                        <p className="truncate text-[10px]" title={row.extractionRemarks}>{row.extractionRemarks ?? '—'}</p>,
                        { placeholder: 'Remarks' })}
                    </td>

                    {/* Status */}
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap ${ROW_STATUS_STYLES[row.status] ?? 'bg-white/5 text-white/30 border border-white/10'}`}>
                        <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${ROW_STATUS_DOT[row.status] ?? 'bg-white/30'}`} />
                        {ROW_STATUS_LABELS[row.status] ?? row.status}
                      </span>
                    </td>

                    {/* Review Reason */}
                    <td className="px-4 py-3">
                      {row.reviewReason ? (() => {
                        const meta = REVIEW_REASON_META[row.reviewReason]
                        return meta ? (
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border ${meta.bg} ${meta.color}`}>
                            <span className={`w-1 h-1 rounded-full flex-shrink-0 ${meta.dot}`} />
                            {meta.label}
                          </span>
                        ) : (
                          <span className="text-white/30 text-[10px] font-mono">{row.reviewReason}</span>
                        )
                      })() : (
                        <span className="text-white/20">—</span>
                      )}
                    </td>

                    {/* Action */}
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        {row.status === 'needs_review' ? (
                          <>
                            <button
                              onClick={(e) => { e.stopPropagation(); handleApproveRow(row) }}
                              disabled={!isValid || isSaving}
                              className="text-[11px] font-medium px-3 py-1 rounded bg-green-500/10 border border-green-500/30 text-green-400 hover:bg-green-500/20 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                            >
                              {isSaving ? '…' : 'Approve'}
                            </button>
                            <button
                              onClick={(e) => { e.stopPropagation(); handleDeleteRow(row) }}
                              disabled={isDeleting}
                              className="text-[11px] font-medium px-2.5 py-1 rounded bg-red-500/10 border border-red-500/30 text-red-400 hover:bg-red-500/20 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                            >
                              {isDeleting ? '…' : 'Delete'}
                            </button>
                          </>
                        ) : editingIds.has(row.id) ? (
                          <>
                            <button
                              onClick={(e) => { e.stopPropagation(); handleSaveManualEdit(row) }}
                              disabled={!isValid || isSaving}
                              className="text-[11px] font-medium px-2.5 py-1 rounded bg-green-500/10 border border-green-500/30 text-green-400 hover:bg-green-500/20 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                            >
                              {isSaving ? '…' : 'Save'}
                            </button>
                            <button
                              onClick={(e) => { e.stopPropagation(); cancelEdit(row) }}
                              className="text-[11px] font-medium px-2.5 py-1 rounded bg-white/5 border border-white/10 text-white/50 hover:bg-white/10 transition-colors"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              onClick={(e) => { e.stopPropagation(); startEdit(row) }}
                              className="text-[11px] font-medium px-2.5 py-1 rounded bg-accent/10 border border-accent/30 text-accent hover:bg-accent/20 transition-colors"
                            >
                              Edit
                            </button>
                            <button
                              onClick={(e) => { e.stopPropagation(); handleDeleteRow(row) }}
                              disabled={isDeleting}
                              className="text-[11px] font-medium px-2.5 py-1 rounded bg-red-500/10 border border-red-500/30 text-red-400 hover:bg-red-500/20 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                            >
                              {isDeleting ? '…' : 'Delete'}
                            </button>
                          </>
                        )}
                      </div>
                    </td>

                  </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* Table footer */}
          <div className="border-t border-surface-border px-4 py-3 flex items-center justify-between flex-shrink-0">
            <p className="text-xs text-white/30">
              Showing <span className="text-white/50">{filtered.length}</span> of{' '}
              <span className="text-white/50">{pageScoped.length}</span> rows
              {filter && (
                <span className="text-white/30">
                  {' '}· filtered by <span className="text-accent/70">{filter}</span>
                </span>
              )}
              {pageFilterOn && (
                <span className="text-white/30">
                  {' '}· page <span className="text-accent/70">{pageNumber}</span> only
                </span>
              )}
            </p>
            <button
              onClick={() => navigate(`/clients/${clientId}/jobs/${jobId}/export`)}
              className="text-xs text-accent hover:underline font-medium"
            >
              Export all to Excel →
            </button>
          </div>
          </>
        )}
      </div>

        </div>
      </div>

      {showAddModal && (
        <AddRecordModal
          defaultPageNumber={pageNumber}
          vendorOptions={vendorOptions}
          vendorOptionsLoading={vendorOptionsLoading}
          glOptions={glOptions}
          glOptionsLoading={glOptionsLoading}
          onClose={() => setShowAddModal(false)}
          onCreated={handleAddRecord}
        />
      )}

      {mappingPicker && (
        <MappingPickerModal
          title={mappingPicker.type === 'vendor' ? 'Select Vendor Code' : 'Select Account Code'}
          isLoading={mappingPicker.type === 'vendor' ? vendorOptionsLoading : glOptionsLoading}
          items={
            mappingPicker.type === 'vendor'
              ? vendorOptions.map((v) => ({ id: v.id, code: v.vendorCode, label: v.vendorName }))
              : glOptions.map((g) => ({ id: g.id, code: g.glCode, label: g.glLabel }))
          }
          onSelect={(item) => {
            updateEditFields(
              mappingPicker.row,
              mappingPicker.type === 'vendor'
                ? { vendorCode: item.code, vendorNameMatched: item.label }
                : { glCode: item.code, glLabel: item.label }
            )
          }}
          onClose={() => setMappingPicker(null)}
        />
      )}

      {confirmAction && (
        <ConfirmModal
          title={confirmAction.title}
          message={confirmAction.message}
          onConfirm={() => { const { run } = confirmAction; setConfirmAction(null); run() }}
          onCancel={() => setConfirmAction(null)}
        />
      )}
    </div>
  )
}
