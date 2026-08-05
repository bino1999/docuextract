import { Outlet, useLocation, matchPath } from 'react-router-dom'
import Sidebar from './Sidebar'

// Routes that need the full viewport for dense, split-panel review UIs.
const NO_SIDEBAR_ROUTES = ['/jobs/:jobId/details']

export default function AppShell() {
  const location = useLocation()
  const hideSidebar = NO_SIDEBAR_ROUTES.some(pattern => matchPath(pattern, location.pathname))

  return (
    <div className="flex h-screen bg-surface text-white overflow-hidden">
      {!hideSidebar && <Sidebar />}
      <main className={hideSidebar ? 'flex-1 overflow-hidden p-3 flex flex-col' : 'flex-1 overflow-y-auto p-8'}>
        <Outlet />
      </main>
    </div>
  )
}
