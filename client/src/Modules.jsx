import React, { useState, useEffect, useCallback } from 'react';
import { api } from './api.js';
import { useToast, Icon, Badge, StatusBadge, PriorityTag, CATEGORY_LABEL, STATUS_LABEL, PRIORITY_LABEL, ROLE_LABEL, fmt } from './shared.jsx';

export function KnowledgeBase({ user }) {
  const toast = useToast();
  const [articles, setArticles] = useState([]);
  const [cat, setCat] = useState('all');
  const [q, setQ] = useState('');
  const [reading, setReading] = useState(null);
  const [editing, setEditing] = useState(null);
  const isStaff = ['agent', 'tenant_admin', 'platform_admin'].includes(user.role);

  const load = useCallback(() => {
    api.kbList({ category: cat, q }).then(setArticles).catch(err => toast(err.message, 'error'));
  }, [cat, q]);
  useEffect(() => { load(); }, [load]);

  async function openArticle(a) {
    try { setReading(await api.kbList({}).then(() => a)); } catch { setReading(a); }
  }
  async function save(e) {
    e.preventDefault();
    try {
      if (editing.id) await api.kbUpdate(editing.id, editing);
      else await api.kbCreate(editing);
      toast(editing.id ? '文章已更新' : '文章已创建', 'success');
      setEditing(null); load();
    } catch (err) { toast(err.message, 'error'); }
  }
  async function remove(id) {
    try { await api.kbDelete(id); toast('文章已删除', 'success'); setReading(null); load(); }
    catch (err) { toast(err.message, 'error'); }
  }

  const cats = ['all', 'account', 'billing', 'technical', 'feature', 'general'];

  return (
    <div className="page">
      <div className="page-head">
        <div><h1>知识库</h1><p className="muted">沉淀常见问题解答，帮助客户自助解决，也能作为回复话术参考</p></div>
        {isStaff && <button className="btn-primary" onClick={() => setEditing({ title: '', content: '', category: 'general', status: 'published' })}><Icon name="plus" size={16} /> 新建文章</button>}
      </div>

      <div className="kb-toolbar">
        <div className="search-box"><Icon name="search" size={17} /><input placeholder="搜索文章标题或内容..." value={q} onChange={e => setQ(e.target.value)} /></div>
        <div className="filter-tabs">
          {cats.map(c => <button key={c} className={cat === c ? 'tab active' : 'tab'} onClick={() => setCat(c)}>{c === 'all' ? '全部分类' : CATEGORY_LABEL[c]}</button>)}
        </div>
      </div>

      {articles.length === 0 ? <div className="panel empty"><div className="empty-ico"><Icon name="book" size={40} /></div><div>暂无文章</div></div> : (
        <div className="kb-grid">
          {articles.map(a => (
            <article key={a.id} className="kb-card" onClick={() => setReading(a)}>
              <div className="kb-card-top">
                <Badge tone="blue">{CATEGORY_LABEL[a.category] || a.category}</Badge>
                {a.status === 'draft' && <Badge tone="amber">草稿</Badge>}
              </div>
              <h3>{a.title}</h3>
              <p>{a.content}</p>
              <div className="kb-card-foot">
                <span><Icon name="eye" size={14} /> {a.views}</span>
                <span>{a.authorName}</span>
                <span>{fmt(a.updatedAt)}</span>
              </div>
            </article>
          ))}
        </div>
      )}

      {reading && !editing && (
        <div className="modal-mask" onClick={() => setReading(null)}>
          <div className="modal modal-wide" onClick={e => e.stopPropagation()}>
            <div className="modal-head">
              <div><Badge tone="blue">{CATEGORY_LABEL[reading.category] || reading.category}</Badge><h2 style={{ marginTop: 10 }}>{reading.title}</h2></div>
              <button className="icon-btn" onClick={() => setReading(null)}>×</button>
            </div>
            <div className="kb-article-meta">{reading.authorName} · 更新于 {fmt(reading.updatedAt)} · {reading.views} 次阅读</div>
            <div className="kb-article-body">{reading.content}</div>
            {isStaff && (
              <div className="modal-actions">
                <button className="btn-ghost" onClick={() => remove(reading.id)}><Icon name="trash" size={15} /> 删除</button>
                <button className="btn-primary" onClick={() => setEditing({ ...reading })}><Icon name="edit" size={15} /> 编辑</button>
              </div>
            )}
          </div>
        </div>
      )}

      {editing && (
        <div className="modal-mask" onClick={() => setEditing(null)}>
          <div className="modal modal-wide" onClick={e => e.stopPropagation()}>
            <div className="modal-head"><h2>{editing.id ? '编辑文章' : '新建文章'}</h2><button className="icon-btn" onClick={() => setEditing(null)}>×</button></div>
            <form onSubmit={save}>
              <label>标题</label>
              <input value={editing.title} onChange={e => setEditing({ ...editing, title: e.target.value })} placeholder="文章标题" />
              <label>内容</label>
              <textarea rows="8" value={editing.content} onChange={e => setEditing({ ...editing, content: e.target.value })} placeholder="支持纯文本，建议分步骤说明" />
              <div className="form-row">
                <div><label>分类</label><select value={editing.category} onChange={e => setEditing({ ...editing, category: e.target.value })}>{Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
                <div><label>状态</label><select value={editing.status} onChange={e => setEditing({ ...editing, status: e.target.value })}><option value="published">已发布</option><option value="draft">草稿</option></select></div>
              </div>
              <div className="modal-actions"><button type="button" className="btn-ghost" onClick={() => setEditing(null)}>取消</button><button className="btn-primary" disabled={!editing.title.trim() || !editing.content.trim()}>保存</button></div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export function Customers({ user, onOpenTicket }) {
  const toast = useToast();
  const [list, setList] = useState([]);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('recent');
  const [creating, setCreating] = useState(null);
  const [detail, setDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const isStaff = ['agent', 'tenant_admin', 'platform_admin'].includes(user.role);

  const load = useCallback(() => { api.customers(q).then(setList).catch(err => toast(err.message, 'error')); }, [q]);
  useEffect(() => { load(); }, [load]);

  async function save(e) {
    e.preventDefault();
    try {
      if (creating.id) await api.customerUpdate(creating.id, creating);
      else await api.customerCreate(creating);
      toast(creating.id ? '客户资料已更新' : '客户已添加', 'success');
      setCreating(null);
      if (detail && creating.id === detail.customer.id) openDetail(creating.id);
      load();
    } catch (err) { toast(err.message, 'error'); }
  }

  async function remove(c) {
    if (!window.confirm(`确定删除客户「${c.name}」？此操作不可撤销。`)) return;
    try { await api.customerDelete(c.id); toast('客户已删除', 'success'); setDetail(null); load(); }
    catch (err) { toast(err.message, 'error'); }
  }

  async function openDetail(id) {
    setLoadingDetail(true);
    try { setDetail(await api.customerDetail(id)); }
    catch (err) { toast(err.message, 'error'); }
    finally { setLoadingDetail(false); }
  }

  const sorted = [...list].sort((a, b) => {
    if (sort === 'tickets') return b.ticketCount - a.ticketCount;
    if (sort === 'open') return b.openCount - a.openCount;
    if (sort === 'name') return a.name.localeCompare(b.name, 'zh-CN');
    const at = a.lastActiveAt || a.createdAt || '';
    const bt = b.lastActiveAt || b.createdAt || '';
    return bt.localeCompare(at);
  });

  const totalTickets = list.reduce((s, c) => s + c.ticketCount, 0);
  const totalOpen = list.reduce((s, c) => s + c.openCount, 0);
  const activeCustomers = list.filter(c => c.ticketCount > 0).length;

  return (
    <div className="page">
      <div className="page-head">
        <div><h1>客户</h1><p className="muted">客户档案与工单历史，点击卡片查看该客户的全部工单</p></div>
        {isStaff && <button className="btn-primary" onClick={() => setCreating({ name: '', email: '', company: '', phone: '' })}><Icon name="plus" size={16} /> 新增客户</button>}
      </div>

      <div className="cust-kpis">
        <div className="cust-kpi"><div className="cust-kpi-label">客户总数</div><div className="cust-kpi-value">{list.length}</div></div>
        <div className="cust-kpi"><div className="cust-kpi-label">有工单的客户</div><div className="cust-kpi-value">{activeCustomers}</div></div>
        <div className="cust-kpi"><div className="cust-kpi-label">关联工单</div><div className="cust-kpi-value">{totalTickets}</div></div>
        <div className="cust-kpi"><div className="cust-kpi-label">未关闭工单</div><div className="cust-kpi-value">{totalOpen}</div></div>
      </div>

      <div className="kb-toolbar">
        <div className="search-box"><Icon name="search" size={17} /><input placeholder="搜索姓名、公司或邮箱..." value={q} onChange={e => setQ(e.target.value)} /></div>
        <div className="filter-tabs">
          {[['recent', '最近活跃'], ['tickets', '工单最多'], ['open', '待处理最多'], ['name', '按姓名']].map(([k, label]) => (
            <button key={k} className={sort === k ? 'tab active' : 'tab'} onClick={() => setSort(k)}>{label}</button>
          ))}
        </div>
      </div>

      {sorted.length === 0 ? <div className="panel empty"><div className="empty-ico"><Icon name="users" size={40} /></div><div>暂无客户</div></div> : (
        <div className="customer-grid">
          {sorted.map(c => (
            <div key={c.id} className="customer-card" onClick={() => openDetail(c.id)}>
              <div className="customer-top">
                <div className="customer-avatar">{c.name.slice(0, 1)}</div>
                <div className="customer-top-text">
                  <div className="customer-name">{c.name}</div>
                  <div className="customer-company">{c.company || '个人用户'}</div>
                </div>
                {c.openCount > 0 && <span className="cust-open-badge">{c.openCount} 待处理</span>}
              </div>
              <div className="customer-info">
                <div><Icon name="mail" size={15} /> {c.email}</div>
                {c.phone && <div><Icon name="phone" size={15} /> {c.phone}</div>}
              </div>
              <div className="customer-foot">
                <span className="customer-stat"><b>{c.ticketCount}</b> 个工单{c.closedCount > 0 && <em> · 已结 {c.closedCount}</em>}</span>
                <span className="muted">{c.lastActiveAt ? `活跃于 ${fmt(c.lastActiveAt)}` : `加入于 ${fmt(c.createdAt)}`}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {loadingDetail && <div className="modal-mask"><div className="modal"><div className="muted" style={{ padding: 20 }}>加载中...</div></div></div>}

      {detail && !loadingDetail && !creating && (
        <div className="modal-mask" onClick={() => setDetail(null)}>
          <div className="modal modal-wide" onClick={e => e.stopPropagation()}>
            <div className="modal-head">
              <div className="cust-detail-head">
                <div className="customer-avatar lg">{detail.customer.name.slice(0, 1)}</div>
                <div>
                  <h2>{detail.customer.name}</h2>
                  <div className="muted">{detail.customer.company || '个人用户'} · {detail.customer.email}{detail.customer.phone ? ` · ${detail.customer.phone}` : ''}</div>
                </div>
              </div>
              <button className="icon-btn" onClick={() => setDetail(null)}>×</button>
            </div>

            <div className="cust-detail-stats">
              <div><b>{detail.summary.total}</b><span>工单总数</span></div>
              <div><b>{detail.summary.open}</b><span>未关闭</span></div>
              <div><b>{detail.summary.closed}</b><span>已关闭</span></div>
              <div className={detail.summary.overdue ? 'danger' : ''}><b>{detail.summary.overdue}</b><span>超时</span></div>
            </div>

            <div className="cust-section-title">历史工单</div>
            {detail.tickets.length === 0 ? <div className="empty-sm">该客户还没有提交过工单</div> : (
              <div className="cust-ticket-list">
                {detail.tickets.map(t => (
                  <button key={t.id} className="cust-ticket-row" onClick={() => { setDetail(null); onOpenTicket(t.id); }}>
                    <span className="mono muted">#{t.id}</span>
                    <span className="cust-ticket-title">{t.title}</span>
                    <PriorityTag p={t.priority} />
                    <StatusBadge status={t.status} label={t.statusLabel} />
                    <span className="muted cust-ticket-time">{fmt(t.updatedAt)}</span>
                  </button>
                ))}
              </div>
            )}

            {isStaff && (
              <div className="modal-actions">
                <button className="btn-ghost" onClick={() => remove(detail.customer)}><Icon name="trash" size={15} /> 删除客户</button>
                <button className="btn-primary" onClick={() => setCreating({ ...detail.customer })}><Icon name="edit" size={15} /> 编辑资料</button>
              </div>
            )}
          </div>
        </div>
      )}

      {creating && (
        <div className="modal-mask" onClick={() => setCreating(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-head"><h2>{creating.id ? '编辑客户资料' : '新增客户'}</h2><button className="icon-btn" onClick={() => setCreating(null)}>×</button></div>
            <form onSubmit={save}>
              <label>姓名</label><input value={creating.name} onChange={e => setCreating({ ...creating, name: e.target.value })} />
              <label>邮箱</label><input type="email" value={creating.email} onChange={e => setCreating({ ...creating, email: e.target.value })} />
              <div className="form-row">
                <div><label>公司</label><input value={creating.company || ''} onChange={e => setCreating({ ...creating, company: e.target.value })} /></div>
                <div><label>电话</label><input value={creating.phone || ''} onChange={e => setCreating({ ...creating, phone: e.target.value })} /></div>
              </div>
              <div className="modal-actions"><button type="button" className="btn-ghost" onClick={() => setCreating(null)}>取消</button><button className="btn-primary" disabled={!creating.name.trim() || !creating.email.trim()}>保存</button></div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export function Reports({ analytics, tickets }) {
  const toast = useToast();
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api.reports(days).then(setData).catch(err => setError(err.message)).finally(() => setLoading(false));
  }, [days]);

  function exportCsv() {
    if (!data) return;
    const rows = [['指标', '数值']];
    rows.push(['统计范围(天)', data.days]);
    rows.push(['工单总量', data.total]);
    rows.push(['已关闭', data.closedTotal]);
    rows.push(['解决率', `${data.closeRate}%`]);
    rows.push(['SLA 达成率', data.slaRate != null ? `${data.slaRate}%` : '-']);
    rows.push(['平均首响(小时)', data.avgFirstResponseHours ?? '-']);
    rows.push(['平均解决(小时)', data.avgResolutionHours ?? '-']);
    rows.push(['待办积压', data.backlog]);
    rows.push(['超时工单', data.overdue]);
    rows.push([]);
    rows.push(['坐席', '工单数', '已结', '结案率', '平均首响(h)', '平均解决(h)']);
    data.byAgent.forEach(a => rows.push([a.name, a.total, a.closed, `${a.closeRate}%`, a.firstResponseHours ?? '-', a.resolutionHours ?? '-']));
    rows.push([]);
    rows.push(['分类', '数量']);
    data.byCategory.forEach(c => rows.push([CATEGORY_LABEL[c.category] || c.category, c.count]));
    const csv = '\uFEFF' + rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `工单报表_${days}天.csv`;
    a.click(); URL.revokeObjectURL(url);
    toast('报表已导出', 'success');
  }

  if (error) return <div className="page"><div className="error-box">{error}</div></div>;
  if (loading && !data) return <div className="page muted">加载中...</div>;
  if (!data) return <div className="page muted">暂无数据</div>;

  const maxAgent = Math.max(1, ...data.byAgent.map(a => a.total));
  const maxCat = Math.max(1, ...data.byCategory.map(c => c.count));
  const maxCust = Math.max(1, ...data.topCustomers.map(c => c.count));
  const trendMax = Math.max(1, ...data.trend.map(d => Math.max(d.created, d.closed)));
  const PRIORITY_RANK = { urgent: 0, high: 1, normal: 2, low: 3 };
  const priorities = [...data.byPriority].sort((a, b) => (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9));
  const priTotal = priorities.reduce((s, p) => s + p.count, 0) || 1;
  const PRIORITY_TONE = { urgent: 'red', high: 'coral', normal: 'blue', low: 'gray' };

  return (
    <div className="page">
      <div className="page-head">
        <div><h1>报表</h1><p className="muted">团队效率与工单构成分析，切换时间范围查看不同周期</p></div>
        <div className="report-actions">
          <div className="filter-tabs">
            {[[7, '近 7 天'], [30, '近 30 天'], [90, '近 90 天'], [365, '近一年']].map(([d, label]) => (
              <button key={d} className={days === d ? 'tab active' : 'tab'} onClick={() => setDays(d)}>{label}</button>
            ))}
          </div>
          <button className="btn-outline" onClick={exportCsv}><Icon name="download" size={15} /> 导出 CSV</button>
        </div>
      </div>

      <div className="report-kpis">
        <div className="report-kpi"><div className="report-kpi-label">工单总量</div><div className="report-kpi-value">{data.total}</div><div className="report-kpi-sub">已关闭 {data.closedTotal}</div></div>
        <div className="report-kpi"><div className="report-kpi-label">解决率</div><div className="report-kpi-value">{data.closeRate}%</div><div className="report-kpi-sub">周期内结案占比</div></div>
        <div className="report-kpi"><div className="report-kpi-label">SLA 达成率</div><div className="report-kpi-value">{data.slaRate != null ? `${data.slaRate}%` : '-'}</div><div className="report-kpi-sub">按时结案占比</div></div>
        <div className="report-kpi"><div className="report-kpi-label">平均首响</div><div className="report-kpi-value">{data.avgFirstResponseHours != null ? `${data.avgFirstResponseHours}h` : '-'}</div><div className="report-kpi-sub">首次回复耗时</div></div>
        <div className="report-kpi"><div className="report-kpi-label">平均解决</div><div className="report-kpi-value">{data.avgResolutionHours != null ? `${data.avgResolutionHours}h` : '-'}</div><div className="report-kpi-sub">创建到关闭</div></div>
        <div className="report-kpi"><div className="report-kpi-label">待办积压</div><div className="report-kpi-value">{data.backlog}</div><div className="report-kpi-sub">{data.overdue > 0 ? `其中 ${data.overdue} 个已超时` : '无超时'}</div></div>
      </div>

      <div className="panel rep-panel">
        <div className="panel-head"><h3>新建 vs 关闭趋势</h3><div className="rep-legend"><span className="rep-dot created" /> 新建 <span className="rep-dot closed" /> 关闭</div></div>
        {data.trend.length === 0 ? <div className="empty-sm">暂无数据</div> : (
          <div className="rep-trend">
            {data.trend.map(d => (
              <div key={d.date} className="rep-trend-col" title={`${d.date} 新建 ${d.created} / 关闭 ${d.closed}`}>
                <div className="rep-trend-bars">
                  <i className="created" style={{ height: `${(d.created / trendMax) * 100}%` }} />
                  <i className="closed" style={{ height: `${(d.closed / trendMax) * 100}%` }} />
                </div>
                <span className="rep-trend-date">{d.date.slice(5)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="dash-grid two">
        <div className="panel">
          <div className="panel-head"><h3>坐席工作量</h3></div>
          {data.byAgent.length === 0 ? <div className="empty-sm">暂无已分派工单</div> : (
            <div className="bar-list">
              {data.byAgent.map(a => (
                <div key={a.id || a.name} className="bar-row">
                  <span className="bar-name">{a.name}</span>
                  <span className="bar-track"><i style={{ width: `${(a.total / maxAgent) * 100}%` }} /></span>
                  <span className="bar-val">{a.total} <small>已结 {a.closed}</small></span>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="panel">
          <div className="panel-head"><h3>工单分类构成</h3></div>
          {data.byCategory.length === 0 ? <div className="empty-sm">暂无数据</div> : (
            <div className="bar-list">
              {data.byCategory.map(c => (
                <div key={c.category} className="bar-row">
                  <span className="bar-name">{CATEGORY_LABEL[c.category] || c.category}</span>
                  <span className="bar-track"><i className="bar-alt" style={{ width: `${(c.count / maxCat) * 100}%` }} /></span>
                  <span className="bar-val">{c.count}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="dash-grid two">
        <div className="panel">
          <div className="panel-head"><h3>优先级分布</h3></div>
          {priorities.length === 0 ? <div className="empty-sm">暂无数据</div> : (
            <>
              <div className="pri-stack">
                {priorities.map(p => (
                  <div key={p.priority} className={`pri-seg tone-${PRIORITY_TONE[p.priority] || 'gray'}`} style={{ width: `${(p.count / priTotal) * 100}%` }} title={`${PRIORITY_LABEL[p.priority]} ${p.count} 单`} />
                ))}
              </div>
              <div className="pri-legend">
                {priorities.map(p => (
                  <div key={p.priority} className="pri-legend-row">
                    <span className={`legend-dot tone-${PRIORITY_TONE[p.priority] || 'gray'}`} />
                    <span className="legend-name">{PRIORITY_LABEL[p.priority] || p.priority}</span>
                    <span className="legend-num">{p.count}</span>
                    <span className="muted">{Math.round((p.count / priTotal) * 100)}%</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
        <div className="panel">
          <div className="panel-head"><h3>工单量最多的客户</h3></div>
          {data.topCustomers.length === 0 ? <div className="empty-sm">暂无数据</div> : (
            <div className="bar-list">
              {data.topCustomers.map(c => (
                <div key={c.id} className="bar-row">
                  <span className="bar-name" title={c.company || ''}>{c.name}</span>
                  <span className="bar-track"><i className="bar-warm" style={{ width: `${(c.count / maxCust) * 100}%` }} /></span>
                  <span className="bar-val">{c.count}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="panel">
        <div className="panel-head"><h3>坐席效率明细</h3></div>
        {data.byAgent.length === 0 ? <div className="empty-sm">暂无数据</div> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>坐席</th><th>工单数</th><th>已结</th><th>结案率</th><th>平均首响</th><th>平均解决</th></tr></thead>
              <tbody>
                {data.byAgent.map(a => (
                  <tr key={a.id || a.name}>
                    <td><div className="member-cell"><div className="avatar sm">{a.name.slice(0, 1)}</div>{a.name}</div></td>
                    <td>{a.total}</td>
                    <td>{a.closed}</td>
                    <td><span className={`rate-pill ${a.closeRate >= 60 ? 'good' : a.closeRate >= 30 ? 'mid' : 'low'}`}>{a.closeRate}%</span></td>
                    <td className="muted">{a.firstResponseHours != null ? `${a.firstResponseHours}h` : '-'}</td>
                    <td className="muted">{a.resolutionHours != null ? `${a.resolutionHours}h` : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export function Settings({ user }) {
  const toast = useToast();
  const [tab, setTab] = useState('members');
  const [members, setMembers] = useState([]);
  const [sla, setSla] = useState({});
  const [overview, setOverview] = useState([]);
  const [saving, setSaving] = useState(false);
  const isAdmin = ['tenant_admin', 'platform_admin'].includes(user.role);
  const isPlatform = user.role === 'platform_admin';

  useEffect(() => {
    api.members().then(setMembers).catch(() => {});
    api.getSla().then(setSla).catch(() => {});
    if (isPlatform) api.platformOverview().then(setOverview).catch(() => {});
  }, [isPlatform]);

  async function changeRole(id, role) {
    const target = members.find(m => m.id === id);
    try {
      await api.updateMemberRole(id, role);
      setMembers(m => m.map(x => x.id === id ? { ...x, role } : x));
      toast(`${target?.name || '成员'}的角色已改为「${ROLE_LABEL[role] || role}」，该成员下次登录即生效`, 'success');
    } catch (err) { toast(err.message, 'error'); }
  }
  async function saveSla(e) {
    e.preventDefault(); setSaving(true);
    try { await api.updateSla(sla); toast('SLA 策略已保存', 'success'); }
    catch (err) { toast(err.message, 'error'); }
    finally { setSaving(false); }
  }

  return (
    <div className="page">
      <div className="page-head"><div><h1>设置</h1><p className="muted">管理团队成员、服务时限策略</p></div></div>
      <div className="settings-tabs">
        <button className={tab === 'members' ? 'stab active' : 'stab'} onClick={() => setTab('members')}><Icon name="users" size={16} /> 团队成员</button>
        <button className={tab === 'sla' ? 'stab active' : 'stab'} onClick={() => setTab('sla')}><Icon name="timer" size={16} /> SLA 策略</button>
        {isPlatform && <button className={tab === 'platform' ? 'stab active' : 'stab'} onClick={() => setTab('platform')}><Icon name="building" size={16} /> 平台租户</button>}
      </div>

      {tab === 'members' && (
        <div className="panel">
          <table className="settings-table">
            <thead><tr><th>成员</th><th>邮箱</th><th>角色</th><th>加入时间</th></tr></thead>
            <tbody>
              {members.map(m => {
                // 租户管理员不能授予或调整租户管理员权限，也不能改自己
                const editable = isAdmin && m.id !== user.id && (isPlatform || m.role !== 'tenant_admin');
                return (
                  <tr key={m.id}>
                    <td><div className="member-cell"><div className="avatar sm">{m.name.slice(0, 1)}</div>{m.name}</div></td>
                    <td className="muted">{m.email}</td>
                    <td>{editable ? (
                      <select className="role-select" value={m.role} onChange={e => changeRole(m.id, e.target.value)}>
                        {isPlatform && <option value="tenant_admin">租户管理员</option>}
                        <option value="agent">客服坐席</option><option value="user">普通用户</option>
                      </select>
                    ) : <Badge tone="blue">{ROLE_LABEL[m.role]}</Badge>}</td>
                    <td className="muted">{fmt(m.createdAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!isPlatform && <p className="hint" style={{ padding: '14px 20px 0' }}>租户管理员可调整坐席与普通用户；授予租户管理员权限需平台管理员操作。</p>}
        </div>
      )}

      {tab === 'sla' && (
        <form className="panel sla-form" onSubmit={saveSla}>
          <p className="muted" style={{ marginBottom: 18 }}>按优先级设置响应与解决时限，工单创建时据此计算 SLA 截止时间</p>
          {Object.keys(PRIORITY_LABEL).map(p => (
            <div key={p} className="sla-row">
              <div className="sla-priority"><Badge tone={{ urgent: 'red', high: 'coral', normal: 'blue', low: 'gray' }[p]}>{PRIORITY_LABEL[p]}</Badge></div>
              <div className="sla-field"><label>响应时限（小时）</label><input type="number" min="1" value={sla[p]?.responseHours ?? ''} onChange={e => setSla({ ...sla, [p]: { ...sla[p], responseHours: e.target.value } })} disabled={!isAdmin} /></div>
              <div className="sla-field"><label>解决时限（小时）</label><input type="number" min="1" value={sla[p]?.resolveHours ?? ''} onChange={e => setSla({ ...sla, [p]: { ...sla[p], resolveHours: e.target.value } })} disabled={!isAdmin} /></div>
            </div>
          ))}
          {isAdmin ? <div className="modal-actions"><button className="btn-primary" disabled={saving}>{saving ? '保存中...' : '保存策略'}</button></div> : <p className="hint" style={{ marginTop: 16 }}>仅管理员可修改 SLA 策略</p>}
        </form>
      )}

      {tab === 'platform' && isPlatform && (
        <div className="panel">
          <p className="muted" style={{ padding: '18px 20px 0' }}>平台内全部租户的运行概况。点击左侧「当前租户」可切换到任一租户视角。</p>
          <table className="settings-table">
            <thead><tr><th>租户</th><th>标识</th><th>套餐</th><th>成员</th><th>工单总数</th><th>未关闭</th><th>超时</th></tr></thead>
            <tbody>
              {overview.map(t => (
                <tr key={t.id}>
                  <td><div className="member-cell"><div className="avatar sm">{t.name.slice(0, 1)}</div>{t.name}</div></td>
                  <td className="mono muted">{t.slug}</td>
                  <td><Badge tone="blue">{t.plan}</Badge></td>
                  <td>{t.memberCount}</td>
                  <td>{t.ticketCount}</td>
                  <td>{t.openCount}</td>
                  <td>{t.overdueCount > 0 ? <Badge tone="red">{t.overdueCount} 单超时</Badge> : <span className="muted">0</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
