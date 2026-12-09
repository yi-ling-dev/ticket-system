const BASE = '/api';

// 常见 HTTP 状态的中文说明，避免把英文原文或裸状态码抛给用户
const STATUS_TEXT = {
  400: '请求参数有误',
  401: '登录已过期，请重新登录',
  403: '没有权限执行此操作',
  404: '请求的内容不存在',
  409: '数据冲突，请检查后重试',
  413: '提交的内容过大',
  429: '操作过于频繁，请稍后再试',
  500: '服务器内部错误',
  502: '服务暂时不可用',
  503: '服务暂时不可用',
  504: '服务响应超时',
};

function token() {
  return localStorage.getItem('ticket_token') || '';
}

async function request(path, options = {}) {
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token()}`,
        ...(options.headers || {})
      }
    });
  } catch {
    // fetch 抛错说明连不上服务（服务未启动、被重启或网络断开），浏览器原文是英文的 Failed to fetch
    throw new Error('网络连接失败，请确认服务正在运行后重试');
  }
  let data;
  try { data = await res.json(); } catch { data = {}; }
  if (!res.ok) {
    throw new Error(data.error || STATUS_TEXT[res.status] || `请求失败（状态码 ${res.status}）`);
  }
  return data;
}

export const api = {
  login: (email, password) => request('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  demoAccounts: () => request('/auth/demo-accounts'),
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
