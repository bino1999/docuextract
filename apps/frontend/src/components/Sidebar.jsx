import { useEffect, useState } from 'react'
import { NavLink, useNavigate, useLocation } from 'react-router-dom'
import { getClient } from '../lib/api'

// Sidebar renders as a sibling of <Outlet> inside AppShell, not as a child route
// element itself — useParams() only sees params from the matched route branch that
// actually wraps a component, which doesn't include Sidebar. Parse clientId from the
// URL directly instead so it works regardless of route nesting.
function useClientIdFromPath() {
  const location = useLocation()
  const match = location.pathname.match(/^\/clients\/([^/]+)/)
  return match ? match[1] : null
}

export default function Sidebar() {
  const urlClientId = useClientIdFromPath()
  const [client, setClient] = useState(null)
  const [clientError, setClientError] = useState(false)
  const navigate = useNavigate()

  // Remember the last client the user was working in so the logo/home link and
  // nav still know where "home" is on client-agnostic pages like Audit Log.
  useEffect(() => {
    if (urlClientId) localStorage.setItem('lastClientId', urlClientId)
  }, [urlClientId])

  const clientId = urlClientId ?? localStorage.getItem('lastClientId')

  useEffect(() => {
    if (!clientId) return
    let cancelled = false
    getClient(clientId)
      .then((c) => { if (!cancelled) { setClient(c); setClientError(false) } })
      .catch(() => { if (!cancelled) { setClient(null); setClientError(true) } })
    return () => { cancelled = true }
  }, [clientId])

  const userEmail = localStorage.getItem('email')
  const userRole = localStorage.getItem('role')

  function handleLogout() {
    localStorage.removeItem('token')
    localStorage.removeItem('role')
    localStorage.removeItem('email')
    navigate('/login')
  }

  const navLinkClass = ({ isActive }) =>
    `flex items-center gap-2 px-3 py-2 rounded-lg text-sm transition-colors ${
      isActive
        ? 'bg-accent-muted text-accent'
        : 'text-white/60 hover:bg-surface-raised hover:text-white'
    }`

  return (
    <aside className="w-56 bg-surface-card border-r border-surface-border flex flex-col">
      {/* Logo */}
      <div className="p-5 border-b border-surface-border">
        <NavLink to={clientId ? `/clients/${clientId}/dashboard` : '/select-client'} className="font-mono text-accent font-medium tracking-tight hover:text-accent/80 transition-colors">
          DocuExtract
        </NavLink>
      </div>

      {/* Current client */}
      <div className="p-3 border-b border-surface-border">
        <p className="text-xs text-white/40 uppercase tracking-wider px-2 mb-2">Client</p>
        <div className="flex items-center gap-2 px-2 py-1.5">
          <span className="w-6 h-6 rounded-full bg-surface-raised flex items-center justify-center text-[10px] font-mono text-white/60 flex-shrink-0">
            {client?.name ? client.name.slice(0, 2).toUpperCase() : '··'}
          </span>
          <span className="text-sm text-white truncate">
            {clientError ? 'Unable to load' : (client?.name ?? 'Loading…')}
          </span>
        </div>
        <NavLink to="/select-client" className="block px-2 mt-1 text-xs text-accent hover:text-accent/80 transition-colors">
          Switch client →
        </NavLink>
      </div>

      {/* Nav — falls back to Select Client whenever there's no known clientId yet
          (e.g. a direct deep link to /audit-log before ever visiting a client page),
          so these never render as literal "/clients/null/..." links. */}
      <nav className="flex-1 overflow-y-auto p-3 space-y-1">
        <NavLink to={clientId ? `/clients/${clientId}/dashboard` : '/select-client'} className={navLinkClass}>
          <span>Dashboard</span>
        </NavLink>
        <NavLink to={clientId ? `/clients/${clientId}/vendors` : '/select-client'} className={navLinkClass}>
          <span>Vendors</span>
        </NavLink>
        <NavLink to={clientId ? `/clients/${clientId}/gl-codes` : '/select-client'} className={navLinkClass}>
          <span>Account Codes</span>
        </NavLink>
      </nav>

      {/* Audit Log + Users (Users is admin-only — reviewers never see this link) */}
      <nav className="p-3 border-t border-surface-border space-y-1">
        <NavLink to="/audit-log" className={navLinkClass}>
          <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01" />
          </svg>
          <span>Audit Log</span>
        </NavLink>
        {userRole === 'admin' && (
          <NavLink to="/users" className={navLinkClass}>
            <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M17 20h5v-2a4 4 0 00-3-3.87M9 20H4v-2a4 4 0 013-3.87m6-2.13a4 4 0 100-8 4 4 0 000 8zm6 4v-1a4 4 0 00-3-3.87m-9.5 0a4 4 0 00-3 3.87v1" />
            </svg>
            <span>Users</span>
          </NavLink>
        )}
      </nav>

      {/* Logged-in user + Logout */}
      <div className="p-3 border-t border-surface-border">
        {userEmail && (
          <div className="flex items-center gap-2 px-3 py-1.5 mb-1">
            <span className="w-6 h-6 rounded-full bg-surface-raised flex items-center justify-center text-[10px] font-mono text-white/60 flex-shrink-0">
              {userEmail.slice(0, 2).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="text-xs text-white/70 truncate">{userEmail}</p>
              {userRole && <p className="text-[10px] text-white/30 capitalize">{userRole}</p>}
            </div>
          </div>
        )}
        <button
          onClick={handleLogout}
          className="w-full text-left px-3 py-2 rounded-lg text-sm text-white/40 hover:text-white hover:bg-surface-raised transition-colors"
        >
          Sign out
        </button>
      </div>
    </aside>
  )
}
