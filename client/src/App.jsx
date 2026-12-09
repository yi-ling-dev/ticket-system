import React, { useEffect, useState, useCallback } from 'react';
import { api } from './api.js';
import { ToastCtx, useToast, ToastHost, Icon, StatusBadge, PriorityTag, CATEGORY_LABEL, STATUS_LABEL, NEXT_STATUS, USER_NEXT_STATUS, ROLE_LABEL, canAccessPage, isStaffRole, isPlatformRole, fmt } from './shared.jsx';
import { Dashboard } from './Dashboard.jsx';
import { TicketList, OverdueView } from './Tickets.jsx';
import { KnowledgeBase, Customers, Reports, Settings } from './Modules.jsx';

function Login({ onLogin }) {
  const toast = useToast();
  const [email, setEmail] = useState('admin@acme.com');
  const [password, setPassword] = useState('123456');
  const [loading, setLoading] = useState(false);
  const [accounts, setAccounts] = useState([]);
  async function doLogin(mail) {
    setLoading(true);
    try {
      const data = await api.login(mail, '123456');
      localStorage.setItem('ticket_token', data.token);
      toast(`欢迎回来，${data.user.name}`, 'success');
      onLogin(data.user);
    } catch (err) { toast(err.message, 'error'); }
    finally { setLoading(false); }
  }
  // 演示身份卡的角色以数据库为准：管理员改了成员角色后，这里会同步显示新角色
  useEffect(() => { api.demoAccounts().then(setAccounts).catch(() => {}); }, []);
  const ROLE_CARD = {
    platform_admin: { label: '平台管理员', desc: '可切换租户视角', cls: 'platform', ch: '平' },
    tenant_admin: { label: '租户管理员', desc: '查看租户全部工单', cls: 'admin', ch: '管' },
    agent: { label: '客服坐席', desc: '处理工单与内部备注', cls: 'agent', ch: '客' },
    user: { label: '普通用户', desc: '仅看自己提交的工单', cls: 'user', ch: '用' },
  };
  const identities = accounts.length
    ? accounts.map(a => ({ mail: a.email, name: a.name, ...(ROLE_CARD[a.role] || ROLE_CARD.user) }))
    : [
      { mail: 'admin@acme.com', label: '租户管理员', desc: '查看租户全部工单', cls: 'admin', ch: '管' },
      { mail: 'agent@acme.com', label: '客服坐席', desc: '处理工单与内部备注', cls: 'agent', ch: '客' },
      { mail: 'user@acme.com', label: '普通用户', desc: '仅看自己提交的工单', cls: 'user', ch: '用' },
      { mail: 'admin@platform.com', label: '平台管理员', desc: '可切换租户视角', cls: 'platform', ch: '平' }
    ];
  return (
    <div className="login-page">
      <div className="login-visual">
        <div className="login-brand"><div className="logo-mark">T</div><span>TicketHub</span></div>
        <div className="login-visual-copy">
          <div className="login-eyebrow">多租户工单协作平台</div>
          <h1>让每一个问题<br />都得到回应</h1>
          <p>把来自各个渠道的请求汇聚成清晰的工单，让团队协作更顺畅，让客户等待更安心。</p>
        </div>
        <div className="login-features">
          <div><span className="feature-num">01</span><span>统一工作台 · 状态一目了然</span></div>
          <div><span className="feature-num">02</span><span>SLA 计时 · 超时提前预警</span></div>
          <div><span className="feature-num">03</span><span>租户隔离 · 数据安全可控</span></div>
        </div>
        <div className="login-visual-footer">© 2026 TicketHub · 演示环境</div>
      </div>
      <div className="login-panel">
        <div className="login-form-wrap">
          <div className="login-mobile-brand"><div className="logo-mark">T</div><span>TicketHub</span></div>
          <h2>欢迎回来</h2>
          <p className="muted">登录你的工作台，或选择下方身份快速体验</p>
          <form onSubmit={e => { e.preventDefault(); doLogin(email); }}>
            <label>邮箱</label>
            <input value={email} onChange={e => setEmail(e.target.value)} type="email" placeholder="name@company.com" />
            <label>密码</label>
            <input value={password} onChange={e => setPassword(e.target.value)} type="password" placeholder="••••••" />
            <button className="btn-primary block lg" disabled={loading}>{loading ? '登录中...' : '登录工作台'}</button>
          </form>
          <div className="demo-section">
            <div className="demo-title">演示身份 · 点击直接进入</div>
            <div className="demo-grid">
              {identities.map(i => (
                <button key={i.mail} onClick={() => doLogin(i.mail)} disabled={loading}>
                  <span className={`demo-icon ${i.cls}`}>{i.ch}</span>
                  <span className="demo-text"><b>{i.label}</b><small>{i.name ? `${i.name} · ${i.desc}` : i.desc}</small></span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const NAV_GROUPS = [
  { group: '工作台', items: [
    { key: 'dashboard', label: '仪表盘', icon: 'dashboard' },
    { key: 'tickets', label: '工单', icon: 'grid', count: 'all' },
    { key: 'overdue', label: '超时告警', icon: 'alert', count: 'overdue', alert: true }
  ] },
  { group: '运营', items: [
    { key: 'kb', label: '知识库', icon: 'book' },
    { key: 'customers', label: '客户', icon: 'users' },
    { key: 'reports', label: '报表', icon: 'chart' }
  ] },
  { group: '系统', items: [
    { key: 'settings', label: '设置', icon: 'settings' }
  ] }
];

function Sidebar({ user, tenants, activeTenant, onSwitch, stats, page, setPage, onLogout, onNew }) {
  const toast = useToast();
  function handleSwitch(e) {
    const id = Number(e.target.value);
    if (user.role !== 'platform_admin') { toast('仅平台管理员可切换租户', 'error'); return; }
    onSwitch(id);
  }
  return (
    <aside className="sidebar">
      <div className="side-brand"><div className="logo-mark">T</div><span>TicketHub</span></div>
      <button className="new-ticket-btn" onClick={onNew}><Icon name="plus" size={17} /> 新建工单</button>
      <div className="side-tenant">
        <div className="side-tenant-label"><Icon name="building" size={15} /> 当前租户</div>
        {tenants.length === 0 ? (
          <div className="tenant-empty">未分配租户</div>
        ) : (
          <>
            <div className="tenant-switch-wrap" onClick={() => { if (user.role !== 'platform_admin') toast('仅平台管理员可切换租户', 'error'); }}>
              <select className="tenant-switch" value={activeTenant ?? ''} onChange={handleSwitch} disabled={user.role !== 'platform_admin'}>
                {tenants.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <span className="tenant-chevron"><Icon name="chevron" size={15} /></span>
            </div>
            {user.role !== 'platform_admin' && <div className="tenant-hint">仅平台管理员可切换</div>}
          </>
        )}
      </div>
      <nav className="side-nav">
        {NAV_GROUPS.map(g => {
          const items = g.items.filter(n => canAccessPage(user.role, n.key));
          if (!items.length) return null;
          return (
            <div key={g.group} className="nav-group">
              <div className="nav-group-label">{g.group}</div>
              {items.map(n => {
                const count = n.count ? stats[n.count] : 0;
                return (
                  <button key={n.key} className={`nav-item ${page === n.key ? 'active' : ''}`} onClick={() => setPage(n.key)}>
                    <Icon name={n.icon} size={17} />
                    <span className="nav-label">{n.label}</span>
                    {count > 0 && <span className={`nav-count ${n.alert ? 'alert' : ''}`}>{count}</span>}
                  </button>
                );
              })}
            </div>
          );
        })}
      </nav>
      <div className="side-bottom">
        <div className="side-user">
          <div className="avatar">{user.name.slice(0, 1)}</div>
          <div className="side-user-info"><div className="side-user-name">{user.name}</div><div className="side-user-role">{ROLE_LABEL[user.role]}</div></div>
        </div>
        <button className="side-logout" onClick={onLogout}><Icon name="logout" size={16} /> 退出登录</button>
      </div>
    </aside>
  );
}

function CreateModal({ onClose, onCreated }) {
  const toast = useToast();
  const [form, setForm] = useState({ title: '', description: '', category: 'general', priority: 'normal' });
  const [loading, setLoading] = useState(false);
  async function submit(e) {
    e.preventDefault(); setLoading(true);
    try { await api.createTicket(form); toast('工单创建成功', 'success'); onCreated(); }
    catch (err) { toast(err.message, 'error'); }
    finally { setLoading(false); }
  }
  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-head"><div><h2>新建工单</h2><p className="muted">填写问题信息，系统将自动计算 SLA 时限</p></div><button className="icon-btn" onClick={onClose}>×</button></div>
        <form onSubmit={submit}>
          <label>标题 <span className="required">*</span></label>
          <input value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="简要描述遇到的问题" />
          <label>问题描述</label>
          <textarea rows="4" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} placeholder="详细描述问题、复现步骤等" />
          <div className="form-row">
            <div><label>分类</label><select value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}>{Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            <div><label>优先级</label><select value={form.priority} onChange={e => setForm({ ...form, priority: e.target.value })}>{Object.entries({ urgent: '紧急', high: '高', normal: '普通', low: '低' }).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          </div>
          <div className="modal-actions"><button type="button" className="btn-ghost" onClick={onClose}>取消</button><button className="btn-primary" disabled={loading || !form.title.trim()}>{loading ? '提交中...' : '提交工单'}</button></div>
        </form>
      </div>
    </div>
  );
}

function TicketDetail({ id, user, onBack, onChanged }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [comment, setComment] = useState('');
  const [internal, setInternal] = useState(false);
  const [assignee, setAssignee] = useState('');
  const [staff, setStaff] = useState([]);
  const load = useCallback(() => {
    api.getTicket(id).then(d => { setData(d); setAssignee(d.ticket.assigneeId ? String(d.ticket.assigneeId) : ''); }).catch(err => setError(err.message));
  }, [id]);
  useEffect(() => { load(); api.staff().then(setStaff).catch(() => {}); }, [load]);
  async function changeStatus(key) {
    try {
      await api.updateStatus(id, { status: key, assigneeId: assignee ? Number(assignee) : undefined });
      toast(`状态已更新为「${STATUS_LABEL[key]}」`, 'success'); load(); onChanged();
    } catch (err) { toast(err.message, 'error'); }
  }
  async function submitComment(e) {
    e.preventDefault();
    try { await api.addComment(id, { content: comment, isInternal: internal }); toast(internal ? '内部备注已添加' : '回复已发送', 'success'); setComment(''); load(); onChanged(); }
    catch (err) { toast(err.message, 'error'); }
  }
  if (error && !data) return <div className="page"><div className="error-box">{error}</div><button className="btn-ghost" onClick={onBack} style={{ marginTop: 14 }}>返回</button></div>;
  if (!data) return <div className="page muted">加载中...</div>;
  const t = data.ticket;
  const isStaff = isStaffRole(user.role);
  const nextActions = isStaff ? (NEXT_STATUS[t.status] || []) : (USER_NEXT_STATUS[t.status] || []);
  return (
    <div className="page">
      <button className="btn-ghost back-btn" onClick={onBack}><Icon name="back" size={15} /> 返回</button>
      <div className="detail-layout">
        <div className="detail-main">
          <div className="panel detail-card">
            <div className="detail-head">
              <div><div className="mono muted">工单 #{t.id}</div><h1>{t.title}</h1></div>
              <StatusBadge status={t.status} label={t.statusLabel} />
            </div>
            <div className="meta-grid">
              <div><span>分类</span><b>{CATEGORY_LABEL[t.category] || t.category}</b></div>
              <div><span>优先级</span><b><PriorityTag p={t.priority} /></b></div>
              <div><span>创建人</span><b>{t.creatorName}</b></div>
              <div><span>处理人</span><b>{t.assigneeName || '未分派'}</b></div>
              <div><span>创建时间</span><b>{fmt(t.createdAt)}</b></div>
              <div><span>SLA 截止</span><b className={t.isOverdue ? 'danger-text' : ''}>{fmt(t.slaDueAt)}{t.isOverdue ? ' · 已超时' : ''}</b></div>
              <div><span>首次响应</span><b className={t.isResponseOverdue ? 'danger-text' : ''}>{fmt(t.responseDueAt)}{t.isResponseOverdue ? ' · 已超时' : ''}</b></div>
            </div>
            <div className="desc-block"><div className="side-label">问题描述</div><p>{t.description || '（无描述）'}</p></div>
          </div>
          <div className="panel comment-panel">
            <h3>沟通记录 <span className="count-pill">{data.comments.length}</span></h3>
            {data.comments.length === 0 && <p className="muted">暂无回复，来发第一条吧</p>}
            {data.comments.map(c => (
              <div key={c.id} className={`comment ${c.isInternal ? 'internal' : ''}`}>
                <div className="comment-head"><b>{c.author_name}</b><span className={`badge ${c.isInternal ? 'badge-amber' : 'badge-blue'}`}>{c.isInternal ? '内部备注' : '公开回复'}</span><span className="muted">{fmt(c.created_at)}</span></div>
                <p>{c.content}</p>
              </div>
            ))}
            <form className="comment-form" onSubmit={submitComment}>
              <textarea rows="3" placeholder="输入回复内容..." value={comment} onChange={e => setComment(e.target.value)} />
              <div className="comment-actions">
                {isStaff ? <label className="checkbox"><input type="checkbox" checked={internal} onChange={e => setInternal(e.target.checked)} /> 内部备注（客户不可见）</label> : <span className="hint">你的回复客服可见</span>}
                <button className="btn-primary" disabled={!comment.trim()}>发送回复</button>
              </div>
            </form>
          </div>
        </div>
        <div className="detail-side">
          <div className="panel action-panel">
            <h3>工单操作</h3>
            {isStaff ? (
              <>
                <div className="side-label">指派给</div>
                <select value={assignee} onChange={e => setAssignee(e.target.value)}>
                  <option value="">保持当前处理人</option>
                  {staff.map(s => <option key={s.id} value={s.id}>{s.name}（{s.role === 'agent' ? '坐席' : '管理员'}）</option>)}
                </select>
                <div className="side-label">变更状态</div>
                <div className="action-list">
                  {nextActions.map(s => <button key={s.key} className="btn-outline block" onClick={() => changeStatus(s.key)}>{s.label} → {STATUS_LABEL[s.key]}</button>)}
                </div>
                <p className="hint">同时选择指派人与状态时，变更会一并生效</p>
              </>
            ) : (
              <>
                <div className="side-label">处理人</div>
                <p className="muted" style={{ margin: '0 0 14px' }}>{t.assigneeName || '等待客服接单'}</p>
                {nextActions.length > 0 ? (
                  <>
                    <div className="side-label">你可以做的操作</div>
                    <div className="action-list">
                      {nextActions.map(s => <button key={s.key} className="btn-outline block" onClick={() => changeStatus(s.key)}>{s.label} → {STATUS_LABEL[s.key]}</button>)}
                    </div>
                  </>
                ) : (
                  <p className="hint">工单正由客服处理中，你可以继续补充回复；客服处理完成后可在此确认解决。</p>
                )}
              </>
            )}
          </div>
          <div className="panel timeline-panel">
            <h3>操作记录</h3>
            {data.events.map(ev => (
              <div key={ev.id} className="event-row"><span className="event-dot" /><div><div>{ev.actor_name} {ev.action === 'status' ? ev.detail : ({ created: '创建工单', comment: '添加回复', note: '添加内部备注' }[ev.action] || ev.action)}</div><div className="muted">{fmt(ev.created_at)}</div></div></div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState(null);
  const [tenants, setTenants] = useState([]);
  const [stats, setStats] = useState({ all: 0, active: 0, overdue: 0, new: 0, unassigned: 0, in_progress: 0, pending: 0, closed: 0 });
  const [analytics, setAnalytics] = useState(null);
  const [staff, setStaff] = useState([]);
  const [tickets, setTickets] = useState([]);
  const [listVersion, setListVersion] = useState(0);
  const [page, setPage] = useState(() => {
    const h = window.location.hash.replace('#', '');
    return NAV_GROUPS.some(g => g.items.some(i => i.key === h)) ? h : 'dashboard';
  });
  const [statusFilter, setStatusFilter] = useState('');
  const [keyword, setKeyword] = useState('');
  const [detailId, setDetailId] = useState(null);
  const [showCreate, setShowCreate] = useState(false);
  const [booting, setBooting] = useState(true);
  const [toasts, setToasts] = useState([]);

  const toast = useCallback((msg, type = 'success') => {
    const id = Date.now() + Math.random();
    setToasts(prev => [...prev, { id, msg, type }]);
    setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), 3200);
  }, []);

  const refresh = useCallback(async () => {
    try {
      // 仪表盘、超时告警与报表需要全量数据，不受工单列表的筛选条件影响
      const [s, t, a] = await Promise.all([api.stats(), api.listTickets(), api.analytics()]);
      setStats(s); setTickets(t); setAnalytics(a);
      setListVersion(v => v + 1);
    } catch (err) {
      if (err.message.includes('登录')) { localStorage.removeItem('ticket_token'); setUser(null); }
    }
  }, []);

  // 拉取身份与租户列表；服务端会回传刷新后的令牌（角色或租户可能已变更），及时覆盖本地旧令牌
  const loadMe = useCallback(() => api.me().then(d => {
    if (d.token) localStorage.setItem('ticket_token', d.token);
    setUser(d.user); setTenants(d.tenants);
    return d;
  }), []);

  useEffect(() => {
    const token = localStorage.getItem('ticket_token');
    if (!token) { setBooting(false); return; }
    loadMe()
      .catch(() => localStorage.removeItem('ticket_token')).finally(() => setBooting(false));
  }, [loadMe]);

  // 刚登录时也要拉一次，否则侧栏租户下拉会没有选项
  function handleLogin(u) {
    setUser(u);
    loadMe().catch(() => {});
  }

  useEffect(() => { if (user) { refresh(); api.staff().then(setStaff).catch(() => {}); } }, [user, refresh]);

  // 切换账号或直接改 hash 访问无权限页面时，退回仪表盘
  useEffect(() => {
    if (user && !canAccessPage(user.role, page)) { setPage('dashboard'); setDetailId(null); window.location.hash = 'dashboard'; }
  }, [user, page]);

  // 监听 hashchange：浏览器前进/后退、手动改地址栏都能正确切换页面。
  // 只在初始化时读一次 hash 的话，后退按钮会「没反应」。
  useEffect(() => {
    function onHashChange() {
      const h = window.location.hash.replace('#', '');
      setDetailId(null);
      if (NAV_GROUPS.some(g => g.items.some(i => i.key === h))) { setPage(h); return; }
      // 非法或空 hash：回落到仪表盘，并把地址栏同步改回来。
      // 用 replaceState 而不是直接改 location.hash：后者会新增一条历史记录并清空「前进」栈，
      // 导致用户后退到空 hash 后再也无法前进回去。
      setPage('dashboard');
      if (h !== 'dashboard') window.history.replaceState(null, '', '#dashboard');
    }
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  async function switchTenant(id) {
    try {
      const d = await api.switchTenant(id);
      localStorage.setItem('ticket_token', d.token);
      const me = await api.me(); setUser(me.user);
      toast(`已切换到「${me.tenants.find(t => t.id === me.user.tenantId)?.name}」`, 'success');
    } catch (err) { toast(err.message, 'error'); }
  }

  function go(p) { setPage(p); setDetailId(null); window.location.hash = p; }
  if (booting) return <div className="boot">加载中...</div>;

  const overdueTickets = tickets.filter(t => t.isOverdue);
  // 未登录时 user 为 null，必须先判空，否则读取 role 会抛错导致白屏
  const staffUser = user ? isStaffRole(user.role) : false;

  return (
    <ToastCtx.Provider value={toast}>
      <ToastHost toasts={toasts} />
      {!user ? <Login onLogin={handleLogin} /> : (
        <div className="app-shell">
          <Sidebar user={user} tenants={tenants} activeTenant={user.tenantId} onSwitch={switchTenant} stats={stats} page={page} setPage={go} onLogout={() => { localStorage.removeItem('ticket_token'); setUser(null); setDetailId(null); setPage('dashboard'); }} onNew={() => setShowCreate(true)} />
          <main className="main">
            {detailId ? <TicketDetail id={detailId} user={user} onBack={() => setDetailId(null)} onChanged={refresh} />
              : page === 'dashboard' ? <Dashboard stats={stats} analytics={analytics} tickets={tickets} user={user} onOpenTicket={setDetailId} onNavigate={go} onNew={() => setShowCreate(true)} />
              : page === 'tickets' ? <TicketList filter={statusFilter} setFilter={setStatusFilter} keyword={keyword} setKeyword={setKeyword} staff={staff} onOpen={setDetailId} onNew={() => setShowCreate(true)} reloadKey={listVersion} canBatch={staffUser} />
              : page === 'overdue' ? <OverdueView tickets={overdueTickets} staff={staff} canAct={staffUser} onOpen={setDetailId} onChanged={refresh} />
              : page === 'kb' ? <KnowledgeBase user={user} />
              : page === 'customers' && staffUser ? <Customers user={user} onOpenTicket={setDetailId} />
              : page === 'reports' && staffUser ? <Reports analytics={analytics} tickets={tickets} />
              : <Settings user={user} />}
          </main>
          {showCreate && <CreateModal onClose={() => setShowCreate(false)} onCreated={() => { setShowCreate(false); refresh(); }} />}
        </div>
      )}
    </ToastCtx.Provider>
  );
}
