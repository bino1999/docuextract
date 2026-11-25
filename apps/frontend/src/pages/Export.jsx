import { useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { getJobStatus, downloadExport } from '../lib/api'

const EXPORTABLE = ['complete', 'pending_review']

export default function Export() {
  const { clientId, jobId } = useParams()
  const navigate  = useNavigate()
  const [downloading, setDownloading] = useState(false)

  const { data: job, isLoading, isError } = useQuery({
    queryKey: ['job', jobId],
    queryFn:  () => getJobStatus(jobId),
  })

  const isReady = job && EXPORTABLE.includes(job.status)

  async function handleDownload() {
    if (downloading) return
    setDownloading(true)
    try {
      const blob     = await downloadExport(jobId)
      const url      = URL.createObjectURL(blob)
      const a        = document.createElement('a')
      a.href         = url
      a.download     = `export_${job?.outletCode ?? jobId}_${new Date().toISOString().split('T')[0]}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      toast.error(err.message || 'Download failed. Please try again.')
    } finally {
      setDownloading(false)
    }
  }

  const approvedRows = job?.approvedRows ?? 0
  const totalRows    = job?.totalRows ?? 0
  const reviewRows   = job?.reviewRows ?? 0
  const autoRate     = totalRows > 0 ? Math.round((approvedRows / totalRows) * 100) : 0
  const hoursSaved   = totalRows > 0 ? ((totalRows / 20) * 0.5).toFixed(1) : '—'

  return (
    <div className="max-w-lg space-y-8">
      {/* Header */}
      <div>
        <p className="text-white/40 text-sm mb-1">
          {isLoading ? 'Loading…' : isReady ? 'Processing complete' : 'Not ready yet'}
        </p>
        <h1 className="text-xl font-medium text-white">
          {isLoading ? '' : isReady ? 'Ready to export' : `Job is currently ${job?.status ?? 'unknown'}`}
        </h1>
        {job?.originalFilename && (
          <p className="text-white/30 text-xs font-mono mt-1 truncate">
            {job.originalFilename}
          </p>
        )}
      </div>

      {isError && (
        <div className="rounded-lg bg-red-500/10 border border-red-500/30 px-4 py-3">
          <p className="text-red-400 text-sm">Couldn't load this job. It may have been deleted.</p>
        </div>
      )}

      {!isLoading && !isError && !isReady && (
        <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-4 py-3">
          <p className="text-amber-400 text-sm">
            This job hasn't finished processing yet — nothing to export until it reaches Complete or Needs Review.
          </p>
        </div>
      )}

      {/* Stats */}
      {isLoading ? (
        <div className="flex items-center justify-center py-16">
          <div className="loader" />
        </div>
      ) : isError ? null : (
        <div className="grid grid-cols-2 gap-3">
          {[
            { label: 'Total transactions',   value: totalRows },
            { label: 'Auto-approved',        value: `${autoRate}%` },
            { label: 'Human reviewed',       value: reviewRows },
            { label: 'Estimated time saved', value: `${hoursSaved} hrs` },
          ].map(({ label, value }) => (
            <div
              key={label}
              className="bg-surface-card border border-surface-border rounded-xl p-4"
            >
              <p className="text-white/40 text-xs mb-1">{label}</p>
              <p className="font-mono text-2xl font-medium text-white">{value}</p>
            </div>
          ))}
        </div>
      )}

      {/* Download — xlsx only (server only generates xlsx) */}
      <div className="bg-surface-card border border-surface-border rounded-xl p-6 space-y-3">
        <p className="text-sm text-white/40 mb-4">Download your export</p>
        <button
          onClick={handleDownload}
          className="w-full bg-accent hover:bg-accent/90 text-white text-sm font-medium py-2.5 rounded-lg transition-colors disabled:opacity-50"
          disabled={isLoading || isError || !isReady || downloading}
        >
          {downloading ? 'Downloading…' : 'Download Excel (.xlsx)'}
        </button>
        <p className="text-xs text-white/20 text-center">
          Contains all transactions with their current status — rows still needing review are included and marked
        </p>
      </div>

      <button
        onClick={() => navigate(`/clients/${clientId}/dashboard`)}
        className="text-sm text-white/30 hover:text-white/60 transition-colors"
      >
        ← Back to dashboard
      </button>
    </div>
  )
}
