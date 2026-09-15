const BASE = import.meta.env.VITE_API_URL || '/api'

// The backend sometimes returns a JSON error body ({ error }/{ message }) and
// sometimes plain text/HTML. Never surface the raw response to the user —
// parse what we can, fall back to a generic message otherwise.
async function parseErrorMessage(res) {
  const text = await res.text()
  try {
    const body = JSON.parse(text)
    if (typeof body?.error === 'string') return body.error
    if (typeof body?.message === 'string') return body.message
  } catch {
    // not JSON — fall through
  }
  return text && text.length < 200 ? text : `Request failed (${res.status})`
}

function headers() {
  const token = localStorage.getItem('token')
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }
}

async function request(path, options = {}) {
  const merged = { ...headers(), ...options.headers }
  if (!options.body) delete merged['Content-Type']
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: merged,
  })
  if (res.status === 401) {
    localStorage.removeItem('token')
    window.location.href = '/login'
    throw new Error('Unauthorized')
  }
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return res.json()
}

// Auth
export const login = (email, password) =>
  request('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) })

// Public self-registration — backend always creates this as a reviewer account.
export const register = (email, password) =>
  request('/auth/register', { method: 'POST', body: JSON.stringify({ email, password }) })

// Users — admin only (create admin or reviewer accounts, list existing accounts)
export const getUsers = () => request('/users')

export const createUser = (email, password, role) =>
  request('/users', { method: 'POST', body: JSON.stringify({ email, password, role }) })

// Clients
export const getClients = () => request('/clients')

export const getClient = (clientId) => request(`/clients/${clientId}`)

export const createClient = (name) =>
  request('/clients', { method: 'POST', body: JSON.stringify({ name }) })

export const updateClient = (clientId, name) =>
  request(`/clients/${clientId}`, { method: 'PATCH', body: JSON.stringify({ name }) })

// Jobs — scoped to a single client
export const getJobs = (clientId) => request(`/clients/${clientId}/jobs`)

function uploadFile(path, file) {
  const form = new FormData()
  form.append('file', file)
  const token = localStorage.getItem('token')
  return fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  }).then((r) => {
    if (r.status === 401) {
      localStorage.removeItem('token')
      window.location.href = '/login'
      throw new Error('Unauthorized')
    }
    if (!r.ok) return parseErrorMessage(r).then((msg) => { throw new Error(msg) })
    return r.json()
  })
}

export const uploadPDF = (clientId, file) => uploadFile(`/clients/${clientId}/upload`, file)

export const getJobStatus = (jobId) => request(`/jobs/${jobId}/status`)

// Fetches the original uploaded PDF as a blob URL for in-browser viewing.
// Caller is responsible for calling URL.revokeObjectURL on the result when done.
export const getJobFileUrl = (jobId) =>
  fetch(`${BASE}/jobs/${jobId}/file`, {
    headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
  }).then((r) => {
    if (r.status === 401) {
      localStorage.removeItem('token')
      window.location.href = '/login'
      throw new Error('Unauthorized')
    }
    if (!r.ok) throw new Error('Failed to load document')
    return r.blob()
  }).then((blob) => URL.createObjectURL(blob))

export const retryJob = (jobId) =>
  request(`/jobs/${jobId}/retry`, { method: 'POST' })

// Delete a broken job (failed status or missing file) and its records
export const deleteJob = (jobId) =>
  request(`/jobs/${jobId}`, { method: 'DELETE' })

// All extracted rows for a job (optional status filter: raw | approved | needs_review | reviewed)
export const getJobRows = (jobId, status) =>
  request(`/jobs/${jobId}/rows${status ? `?status=${status}` : ''}`)

// Review — returns { total, rows }
export const getPendingRows = (jobId) => request(`/jobs/${jobId}/rows/pending`)

export const getReviewSummary = (jobId) => request(`/jobs/${jobId}/review-summary`)

export const approveRow = (jobId, rowId, data) =>
  request(`/jobs/${jobId}/rows/${rowId}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  })

export const bulkApproveRows = (jobId, data) =>
  request(`/jobs/${jobId}/rows/bulk-approve`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

// Manual row CRUD — add / edit / delete records directly from the review page
export const createRow = (jobId, data) =>
  request(`/jobs/${jobId}/rows`, { method: 'POST', body: JSON.stringify(data) })

export const updateRowFields = (jobId, rowId, data) =>
  request(`/jobs/${jobId}/rows/${rowId}`, { method: 'PUT', body: JSON.stringify(data) })

export const deleteRow = (jobId, rowId) =>
  request(`/jobs/${jobId}/rows/${rowId}`, { method: 'DELETE' })

// Export — backend only supports xlsx
export const downloadExport = (jobId) =>
  fetch(`${BASE}/jobs/${jobId}/export`, {
    headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
  }).then((r) => {
    if (r.status === 401) {
      localStorage.removeItem('token')
      window.location.href = '/login'
      throw new Error('Unauthorized')
    }
    if (!r.ok) throw new Error('Export failed')
    return r.blob()
  })

// Audit log
export const getAuditLogs = () => request('/audit-logs')

// Vendors — per-client vendor master list
export const getVendors = (clientId) => request(`/clients/${clientId}/vendors`)

export const createVendor = (clientId, data) =>
  request(`/clients/${clientId}/vendors`, { method: 'POST', body: JSON.stringify(data) })

export const updateVendor = (clientId, vendorId, data) =>
  request(`/clients/${clientId}/vendors/${vendorId}`, { method: 'PUT', body: JSON.stringify(data) })

export const deleteVendor = (clientId, vendorId) =>
  request(`/clients/${clientId}/vendors/${vendorId}`, { method: 'DELETE' })

export const bulkUploadVendors = (clientId, file) =>
  uploadFile(`/clients/${clientId}/vendors/bulk-upload`, file)

export const downloadVendorsExport = (clientId) =>
  fetch(`${BASE}/clients/${clientId}/vendors/export`, {
    headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
  }).then((r) => {
    if (r.status === 401) {
      localStorage.removeItem('token')
      window.location.href = '/login'
      throw new Error('Unauthorized')
    }
    if (!r.ok) throw new Error('Export failed')
    return r.blob()
  })

// GL Codes — per-client chart-of-account rules
export const getGLCodes = (clientId) => request(`/clients/${clientId}/gl-codes`)

export const createGLCode = (clientId, data) =>
  request(`/clients/${clientId}/gl-codes`, { method: 'POST', body: JSON.stringify(data) })

export const updateGLCode = (clientId, glId, data) =>
  request(`/clients/${clientId}/gl-codes/${glId}`, { method: 'PUT', body: JSON.stringify(data) })

export const deleteGLCode = (clientId, glId) =>
  request(`/clients/${clientId}/gl-codes/${glId}`, { method: 'DELETE' })

export const reorderGLCodes = (clientId, orderedIds) =>
  request(`/clients/${clientId}/gl-codes/reorder`, { method: 'POST', body: JSON.stringify({ orderedIds }) })

export const bulkUploadGLCodes = (clientId, file) =>
  uploadFile(`/clients/${clientId}/gl-codes/bulk-upload`, file)

export const downloadGLCodesExport = (clientId) =>
  fetch(`${BASE}/clients/${clientId}/gl-codes/export`, {
    headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
  }).then((r) => {
    if (r.status === 401) {
      localStorage.removeItem('token')
      window.location.href = '/login'
      throw new Error('Unauthorized')
    }
    if (!r.ok) throw new Error('Export failed')
    return r.blob()
  })
