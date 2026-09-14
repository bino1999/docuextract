import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { getUsers, createUser } from '../lib/api'

const emptyForm = { email: '', password: '', role: 'reviewer' }

function formatDateTime(iso) {
  const d = new Date(iso)
  return d.toLocaleString('en-US', {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true,
  })
}

export default function Users() {
  const queryClient = useQueryClient()
  const [showAddForm, setShowAddForm] = useState(false)
  const [form, setForm] = useState(emptyForm)
  const [saving, setSaving] = useState(false)

  const { data: users = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: ['users'],
    queryFn: getUsers,
  })

  async function handleAdd(e) {
    e.preventDefault()
    setSaving(true)
    try {
      await createUser(form.email.trim(), form.password, form.role)
      toast.success('Account created')
      setForm(emptyForm)
      setShowAddForm(false)
      await queryClient.invalidateQueries({ queryKey: ['users'] })
    } catch (err) {
      toast.error(err.message || 'Failed to create account')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="w-full space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-medium text-white">Users</h1>
          <p className="text-white/40 text-sm mt-1">
            Create and manage admin and reviewer accounts.
          </p>
        </div>
        <button
          onClick={() => setShowAddForm((v) => !v)}
          className="bg-accent hover:bg-accent/90 text-white text-sm font-medium px-4 py-2 rounded-lg transition-colors flex-shrink-0"
        >
          + Add User
        </button>
      </div>

      {showAddForm && (
        <form onSubmit={handleAdd} className="bg-surface-card border border-surface-border rounded-lg p-4 grid grid-cols-4 gap-3 items-end">
          <div>
            <label className="block text-xs text-white/40 mb-1.5">Email</label>
            <input
              type="email"
              required
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="w-full bg-surface-raised border border-surface-border rounded-lg px-3 py-2 text-sm text-white placeholder-white/20 focus:outline-none focus:border-accent transition-colors"
              placeholder="name@firm.com"
            />
          </div>
          <div>
            <label className="block text-xs text-white/40 mb-1.5">Password</label>
            <input
              type="password"
              required
              minLength={6}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              className="w-full bg-surface-raised border border-surface-border rounded-lg px-3 py-2 text-sm text-white placeholder-white/20 focus:outline-none focus:border-accent transition-colors"
              placeholder="••••••••"
            />
          </div>
          <div>
            <label className="block text-xs text-white/40 mb-1.5">Role</label>
            <select
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value })}
              className="w-full bg-surface-raised border border-surface-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-accent transition-colors"
            >
              <option value="reviewer">Reviewer</option>
              <option value="admin">Admin</option>
            </select>
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={saving}
              className="bg-accent hover:bg-accent/90 disabled:opacity-50 text-white text-sm font-medium px-4 py-2 rounded-lg transition-colors"
            >
              {saving ? 'Creating…' : 'Create'}
            </button>
            <button type="button" onClick={() => setShowAddForm(false)} className="text-white/40 hover:text-white text-sm px-2">
              Cancel
            </button>
          </div>
        </form>
      )}

      {isLoading && (
        <div className="flex items-center justify-center py-20">
          <div className="loader" />
        </div>
      )}

      {isError && (
        <div className="rounded-lg bg-red-500/10 border border-red-500/30 px-4 py-3 flex items-center justify-between gap-4">
          <p className="text-red-400 text-sm">{error?.message || 'Failed to load users'}</p>
          <button
            onClick={() => refetch()}
            className="text-xs font-medium px-3 py-1.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 hover:bg-red-500/20 transition-colors flex-shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {!isLoading && !isError && (
        <div className="bg-surface-card border border-surface-border rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-border bg-surface-raised/40">
                  <th className="text-left text-white/40 font-normal px-6 py-4">Email</th>
                  <th className="text-left text-white/40 font-normal px-6 py-4">Role</th>
                  <th className="text-left text-white/40 font-normal px-6 py-4">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-border">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-surface-raised/20 transition-colors">
                    <td className="px-6 py-4 text-white/80">{u.email}</td>
                    <td className="px-6 py-4">
                      <span className={`inline-flex items-center px-2.5 py-1 rounded text-xs font-medium capitalize ${
                        u.role === 'admin' ? 'text-purple-400 bg-purple-400/10' : 'text-blue-400 bg-blue-400/10'
                      }`}>
                        {u.role}
                      </span>
                    </td>
                    <td className="px-6 py-4 font-mono text-xs text-white/40 whitespace-nowrap">
                      {formatDateTime(u.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
