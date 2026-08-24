import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { getClients, createClient } from '../lib/api'

export default function SelectClient() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const isAdmin = localStorage.getItem('role') === 'admin'

  const [newName, setNewName] = useState('')
  const [creating, setCreating] = useState(false)

  const { data: clients = [], isLoading } = useQuery({
    queryKey: ['clients'],
    queryFn: getClients,
  })

  async function handleCreate(e) {
    e.preventDefault()
    if (!newName.trim()) return
    setCreating(true)
    try {
      const client = await createClient(newName.trim())
      toast.success(`Client "${client.name}" created`)
      setNewName('')
      await queryClient.invalidateQueries({ queryKey: ['clients'] })
      navigate(`/clients/${client.id}/dashboard`)
    } catch (err) {
      toast.error(err.message || 'Failed to create client')
    } finally {
      setCreating(false)
    }
  }

  return (
    <div className="h-full bg-surface flex items-center justify-center">
      <div className="w-full max-w-2xl space-y-8">
        <div className="text-center">
          <span className="font-mono text-2xl text-accent font-medium">DocuExtract</span>
          <p className="text-white/40 text-sm mt-1">Select a client to continue</p>
        </div>

        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <div className="loader" />
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {clients.map((client) => (
              <button
                key={client.id}
                onClick={() => navigate(`/clients/${client.id}/dashboard`)}
                className="flex items-center gap-3 bg-surface-card border border-surface-border rounded-xl p-5 text-left hover:border-accent/50 hover:bg-surface-raised/30 transition-colors"
              >
                <span className="w-9 h-9 rounded-full bg-surface-raised flex items-center justify-center text-xs font-mono text-white/60 flex-shrink-0">
                  {client.name.slice(0, 2).toUpperCase()}
                </span>
                <span className="text-sm text-white font-medium truncate">{client.name}</span>
              </button>
            ))}
            {clients.length === 0 && (
              <p className="col-span-2 text-center text-white/30 text-sm py-8">No clients yet</p>
            )}
          </div>
        )}

        {isAdmin && (
          <div className="bg-surface-card border border-surface-border rounded-xl p-6">
            <label htmlFor="new-client-name" className="block text-sm text-white/60 mb-3">Create a new client</label>
            <form onSubmit={handleCreate} className="flex gap-2">
              <input
                id="new-client-name"
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Client name"
                className="flex-1 bg-surface-raised border border-surface-border rounded-lg px-3 py-2.5 text-sm text-white placeholder-white/20 focus:outline-none focus:border-accent transition-colors"
              />
              <button
                type="submit"
                disabled={creating || !newName.trim()}
                className="bg-accent hover:bg-accent/90 disabled:opacity-50 text-white rounded-lg px-5 py-2.5 text-sm font-medium transition-colors"
              >
                {creating ? 'Creating…' : 'Create'}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  )
}
