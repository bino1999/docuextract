import { Outlet, useLocation, matchPath } from 'react-router-dom'
import Sidebar from './Sidebar'

// Routes with no client context yet (or that need the full viewport for dense,
// split-panel review UIs) render without the client sidebar.
const NO_SIDEBAR_ROUTES = ['/select-client', '/clients/:clientId/jobs/:jobId/details']

// Of those, only the split-panel review UI also needs the compact/no-scroll main layout.
const COMPACT_MAIN_ROUTES = ['/clients/:clientId/jobs/:jobId/details']

export default function AppShell() {
  const location = useLocation()
  const hideSidebar = NO_SIDEBAR_ROUTES.some(pattern => matchPath(pattern, location.pathname))
  const compactMain = COMPACT_MAIN_ROUTES.some(pattern => matchPath(pattern, location.pathname))

  return (
    <div className="flex h-screen bg-surface text-white overflow-hidden">
      {!hideSidebar && <Sidebar />}
      <main className={compactMain ? 'flex-1 overflow-hidden p-3 flex flex-col' : 'flex-1 overflow-y-auto p-8'}>
        <Outlet />
      </main>
    </div>
  )
}
