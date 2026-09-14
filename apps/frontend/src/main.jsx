import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from 'react-hot-toast'
import './index.css'

import Login       from './pages/Login'
import Register    from './pages/Register'
import SelectClient from './pages/SelectClient'
import Dashboard   from './pages/Dashboard'
import JobStatus   from './pages/JobStatus'
import JobDetails  from './pages/JobDetails'
import Export      from './pages/Export'
import Vendors     from './pages/Vendors'
import GLCodes     from './pages/GLCodes'
import AuditLog    from './pages/AuditLog'
import Users       from './pages/Users'
import AppShell  from './components/AppShell'

const queryClient = new QueryClient()

const isLoggedIn = () => !!localStorage.getItem('token')
const isAdmin = () => localStorage.getItem('role') === 'admin'

function PrivateRoute({ children }) {
  return isLoggedIn() ? children : <Navigate to="/login" replace />
}

// Reviewers can't see or reach the Users admin page even via a direct URL —
// the nav link is hidden for them (Sidebar.jsx) and this guard backs that up.
function AdminRoute({ children }) {
  if (!isLoggedIn()) return <Navigate to="/login" replace />
  return isAdmin() ? children : <Navigate to="/select-client" replace />
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <Toaster
        position="top-right"
        toastOptions={{
          style: { background: '#1e1e2e', color: '#cdd6f4', border: '1px solid rgba(255,255,255,0.08)', fontSize: '13px' },
          success: { iconTheme: { primary: '#a6e3a1', secondary: '#1e1e2e' } },
          error:   { iconTheme: { primary: '#f38ba8', secondary: '#1e1e2e' } },
        }}
      />
      <BrowserRouter>
        <Routes>
          <Route path="/login"    element={<Login />} />
          <Route path="/register" element={<Register />} />

          <Route path="/" element={<PrivateRoute><AppShell /></PrivateRoute>}>
            <Route index element={<Navigate to="/select-client" replace />} />
            <Route path="select-client"                          element={<SelectClient />} />
            <Route path="clients/:clientId/dashboard"             element={<Dashboard />} />
            <Route path="clients/:clientId/jobs/:jobId"           element={<JobStatus />} />
            <Route path="clients/:clientId/jobs/:jobId/details"   element={<JobDetails />} />
            <Route path="clients/:clientId/jobs/:jobId/export"    element={<Export />} />
            <Route path="clients/:clientId/vendors"               element={<Vendors />} />
            <Route path="clients/:clientId/gl-codes"              element={<GLCodes />} />
            <Route path="audit-log"                                element={<AuditLog />} />
            <Route path="users"                                    element={<AdminRoute><Users /></AdminRoute>} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
