import { useQuery } from '@tanstack/react-query'
import { getAuditLogs } from '../lib/api'

const ACTION_LABELS = {
  upload_document: 'Upload Document',
  approve_row:     'Approve Row',
  complete_review: 'Complete Review',
  export_job:      'Export Job',
  retry_job:       'Retry Job',
}

const ACTION_COLORS = {
  upload_document: 'text-blue-400 bg-blue-400/10',
  approve_row:     'text-teal-400 bg-teal-400/10',
  complete_review: 'text-green-400 bg-green-400/10',
  export_job:      'text-purple-400 bg-purple-400/10',
  retry_job:       'text-amber-400 bg-amber-400/10',
}

function formatDateTime(iso) {
  const d = new Date(iso)
  return d.toLocaleString('en-US', {
    year:   'numeric',
    month:  'short',
    day:    'numeric',
    hour:   '2-digit',
    minute: '2-digit',
    hour12: true,
  })
}

export default function AuditLog() {
  const { data: logs = [], isLoading: loading, isError, error, refetch } = useQuery({
    queryKey: ['auditLogs'],
    queryFn:  getAuditLogs,
  })

  return (
    <div className="w-full space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-medium text-white">Audit Log</h1>
        <p className="text-white/40 text-sm mt-1">
          Track who did what and when — activity across every client, not just the one you're currently viewing.
        </p>
      </div>

      {loading && (
        <div className="flex items-center justify-center py-20">
          <div className="loader" />
        </div>
      )}

      {isError && (
        <div className="rounded-lg bg-red-500/10 border border-red-500/30 px-4 py-3 flex items-center justify-between gap-4">
          <p className="text-red-400 text-sm">{error?.message || 'Failed to load audit logs'}</p>
          <button
            onClick={() => refetch()}
            className="text-xs font-medium px-3 py-1.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 hover:bg-red-500/20 transition-colors flex-shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {!loading && !isError && logs.length === 0 && (
        <div className="text-center py-20">
          <p className="text-white/40 text-sm">No activity recorded yet</p>
        </div>
      )}

      {!loading && logs.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs text-white/40 uppercase tracking-wider font-medium">
              Recent Activity
            </p>
            <p className="text-xs text-white/30">{logs.length} entries</p>
          </div>

          <div className="bg-surface-card border border-surface-border rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-border bg-surface-raised/40">
                    <th className="sticky left-0 z-20 bg-surface-raised border-r border-surface-border text-center text-white/40 font-normal px-4 py-4 w-12">#</th>
                    <th className="text-left text-white/40 font-normal px-6 py-4">Date / Time</th>
                    <th className="text-left text-white/40 font-normal px-6 py-4">User</th>
                    <th className="text-left text-white/40 font-normal px-6 py-4">Action</th>
                    <th className="text-left text-white/40 font-normal px-6 py-4">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-border">
                  {logs.map((log, rowIdx) => (
                    <tr key={log.id} className="hover:bg-surface-raised/20 transition-colors">
                      <td className="sticky left-0 z-[1] bg-surface-raised border-r border-surface-border text-center font-mono tabular-nums text-xs text-white/30 px-4 py-4">
                        {rowIdx + 1}
                      </td>
                      <td className="px-6 py-4 font-mono text-xs text-white/50 whitespace-nowrap">
                        {formatDateTime(log.createdAt)}
                      </td>
                      <td className="px-6 py-4 text-xs text-white/70">
                        {log.userEmail}
                      </td>
                      <td className="px-6 py-4">
                        <span className={`inline-flex items-center px-2.5 py-1 rounded text-xs font-medium ${ACTION_COLORS[log.action] ?? 'text-white/50 bg-surface-raised'}`}>
                          {ACTION_LABELS[log.action] ?? log.action}
                        </span>
                      </td>
                      <td className="px-6 py-4 font-mono text-xs text-white/40 truncate max-w-xs" title={log.detail ?? undefined}>
                        {log.detail ?? '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
