import React, { createContext, useContext } from 'react';

export const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);

export const PRIORITY_LABEL = { urgent: '紧急', high: '高', normal: '普通', low: '低' };
export const PRIORITY_ORDER = { urgent: 0, high: 1, normal: 2, low: 3 };
export const CATEGORY_LABEL = { account: '账号问题', billing: '账单', technical: '技术问题', feature: '功能建议', general: '其他' };
export const STATUS_LABEL = { new: '新建', unassigned: '待分派', in_progress: '处理中', pending: '待客户确认', closed: '已关闭', overdue: '超时告警' };
export const STATUS_ORDER = ['new', 'unassigned', 'in_progress', 'pending', 'closed'];
export const STATUS_TONE = { new: 'blue', unassigned: 'amber', in_progress: 'teal', pending: 'purple', closed: 'gray' };
export const ROLE_LABEL = { platform_admin: '平台管理员', tenant_admin: '租户管理员', agent: '客服坐席', user: '普通用户' };
export const NEXT_STATUS = {
  new: [{ key: 'unassigned', label: '分派工单' }, { key: 'in_progress', label: '直接受理' }],
  unassigned: [{ key: 'in_progress', label: '开始处理' }],
  in_progress: [{ key: 'pending', label: '待客户确认' }, { key: 'closed', label: '关闭工单' }],
  pending: [{ key: 'in_progress', label: '重新处理' }, { key: 'closed', label: '确认关闭' }],
  closed: [{ key: 'in_progress', label: '重新打开' }]
};
// 普通用户只能对自己的工单「确认解决」或「重新打开」
export const USER_NEXT_STATUS = {
  pending: [{ key: 'closed', label: '确认解决' }],
  closed: [{ key: 'in_progress', label: '重新打开' }]
};
export const STAFF_ROLES = ['agent', 'tenant_admin', 'platform_admin'];
export const ADMIN_ROLES = ['tenant_admin', 'platform_admin'];
export const isStaffRole = role => STAFF_ROLES.includes(role);
export const isAdminRole = role => ADMIN_ROLES.includes(role);
export const isPlatformRole = role => role === 'platform_admin';
// 页面级访问控制：all 所有人可见，staff 客服及以上，admin 仅管理员
export const PAGE_ACCESS = {
  dashboard: 'all', tickets: 'all', overdue: 'all', kb: 'all',
  customers: 'staff', reports: 'staff', settings: 'admin'
};
export function canAccessPage(role, key) {
  const need = PAGE_ACCESS[key] || 'all';
  if (need === 'all') return true;
  if (need === 'staff') return isStaffRole(role);
  return isAdminRole(role);
}

// 后端统一返回 ISO 8601（带 Z 的 UTC）。这里做兜底：
// 若遇到历史遗留的空格格式或缺少时区标识的字符串，一律按 UTC 解析，
// 否则 new Date('2026-12-09 12:00:00') 会被当成本地时间，显示比实际早 8 小时。
export function parseTime(value) {
  if (!value) return null;
  const s = String(value).trim().replace(' ', 'T');
  const hasZone = /[Zz]$|[+-]\d{2}:?\d{2}$/.test(s);
  const d = new Date(hasZone ? s : `${s}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function fmt(iso) {
  const d = parseTime(iso);
  if (!d) return '-';
  return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function Icon({ name, size = 18 }) {
  const paths = {
    dashboard: <><rect x="3" y="3" width="8" height="9" rx="1.5"/><rect x="13" y="3" width="8" height="5" rx="1.5"/><rect x="13" y="10" width="8" height="11" rx="1.5"/><rect x="3" y="14" width="8" height="7" rx="1.5"/></>,
    grid: <><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></>,
    inbox: <><path d="M3 12h4l2 3h6l2-3h4"/><path d="M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"/></>,
    pulse: <path d="M3 12h4l3-8 4 16 3-8h4"/>,
    clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    check: <><circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/></>,
    alert: <><path d="M12 3L2 20h20L12 3z"/><path d="M12 9v5M12 17h.01"/></>,
    building: <><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2M10 21v-3h4v3"/></>,
    search: <><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></>,
    plus: <path d="M12 5v14M5 12h14"/>,
    chart: <><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></>,
    book: <><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></>,
    users: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></>,
    settings: <><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></>,
    logout: <><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5M21 12H9"/></>,
    chevron: <path d="M6 9l6 6 6-6"/>,
    back: <path d="M19 12H5M12 19l-7-7 7-7"/>,
    sort: <path d="M8 9l4-4 4 4M16 15l-4 4-4-4"/>,
    close: <path d="M18 6L6 18M6 6l12 12"/>,
    edit: <><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></>,
    trash: <><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></>,
    eye: <><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></>,
    mail: <><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M22 6l-10 7L2 6"/></>,
    phone: <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>,
    doc: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8"/></>,
    download: <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5M12 15V3"/></>,
    target: <><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/></>,
    timer: <><path d="M10 2h4M12 14l3-3"/><circle cx="12" cy="14" r="8"/></>
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

export function Badge({ tone, children }) { return <span className={`badge badge-${tone}`}>{children}</span>; }
export function StatusBadge({ status, label }) { return <Badge tone={STATUS_TONE[status] || 'gray'}>{label}</Badge>; }
export function PriorityTag({ p }) {
  const tone = { urgent: 'red', high: 'coral', normal: 'blue', low: 'gray' }[p] || 'gray';
  return <Badge tone={tone}>{PRIORITY_LABEL[p] || p}</Badge>;
}

export function ToastHost({ toasts }) {
  return <div className="toast-host">{toasts.map(t => <div key={t.id} className={`toast toast-${t.type}`}><span className="toast-icon">{t.type === 'success' ? '✓' : '!'}</span>{t.msg}</div>)}</div>;
}
