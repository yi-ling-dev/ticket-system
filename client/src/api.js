const BASE = '/api';

function token() {
  return localStorage.getItem('ticket_token') || '';
}

async function request(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token()}`,
      ...(options.headers || {})
    }
  });
  let data;
  try { data = await res.json(); } catch { data = {}; }
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
  return data;
}

export const api = {
  login: (email, password) => request('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  me: () => request('/auth/me'),
  switchTenant: (tenantId) => request('/auth/switch-tenant', { method: 'POST', body: JSON.stringify({ tenantId }) }),
  stats: () => request('/stats'),
  analytics: () => request('/analytics'),
  batchUpdate: (body) => request('/tickets/batch', { method: 'POST', body: JSON.stringify(body) }),
  staff: () => request('/staff'),
  kbList: (params = {}) => {
    const q = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => { if (v && v !== 'all') q.set(k, v); });
    return request(`/kb?${q}`);
  },
  kbCreate: (body) => request('/kb', { method: 'POST', body: JSON.stringify(body) }),
  kbUpdate: (id, body) => request(`/kb/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  kbDelete: (id) => request(`/kb/${id}`, { method: 'DELETE' }),
  customers: (q) => request(`/customers${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  customerCreate: (body) => request('/customers', { method: 'POST', body: JSON.stringify(body) }),
  customerDetail: (id) => request(`/customers/${id}`),
  customerUpdate: (id, body) => request(`/customers/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  customerDelete: (id) => request(`/customers/${id}`, { method: 'DELETE' }),
  members: () => request('/members'),
  updateMemberRole: (id, role) => request(`/members/${id}/role`, { method: 'PATCH', body: JSON.stringify({ role }) }),
  getSla: () => request('/settings/sla'),
  updateSla: (body) => request('/settings/sla', { method: 'PATCH', body: JSON.stringify(body) }),
  reports: (days = 30) => request(`/reports?days=${days}`),
  platformOverview: () => request('/platform/overview'),
  listTickets: (params = {}) => {
    const q = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') q.set(k, v); });
    return request(`/tickets?${q}`);
  },
  createTicket: (body) => request('/tickets', { method: 'POST', body: JSON.stringify(body) }),
  getTicket: (id) => request(`/tickets/${id}`),
  updateStatus: (id, body) => request(`/tickets/${id}/status`, { method: 'PATCH', body: JSON.stringify(body) }),
  addComment: (id, body) => request(`/tickets/${id}/comments`, { method: 'POST', body: JSON.stringify(body) })
};
