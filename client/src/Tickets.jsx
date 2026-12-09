import React, { useState, useEffect } from 'react';
import { api } from './api.js';
import { useToast, Icon, StatusBadge, PriorityTag, STATUS_LABEL, STATUS_ORDER, CATEGORY_LABEL, fmt } from './shared.jsx';

function BatchBar({ selected, staff, onClear, onDone }) {
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [loading, setLoading] = useState(false);
  const canApply = !!(status || assigneeId);

  async function run() {
    if (!canApply) { toast('请先选择要变更的状态或处理人', 'error'); return; }
    setLoading(true);
    try {
      const r = await api.batchUpdate({ ids: selected, status: status || undefined, assigneeId: assigneeId || undefined });
      if (r.ok.length) toast(`已成功处理 ${r.ok.length} 个工单`, 'success');
      if (r.skipped.length) toast(`${r.skipped.length} 个未变更：${r.skipped[0].reason}${r.skipped.length > 1 ? ' 等' : ''}`, 'error');
      onDone();
    } catch (err) { toast(err.message, 'error'); }
    finally { setLoading(false); }
  }
  return (
    <div className="batch-bar">
      <div className="batch-info">已选择 <b>{selected.length}</b> 个工单</div>
      <div className="batch-controls">
        <select value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">状态：不变更</option>
          {STATUS_ORDER.map(k => <option key={k} value={k}>状态 → {STATUS_LABEL[k]}</option>)}
        </select>
        <select value={assigneeId} onChange={e => setAssigneeId(e.target.value)}>
          <option value="">处理人：不变更</option>
          {staff.map(s => <option key={s.id} value={s.id}>指派 → {s.name}</option>)}
        </select>
        <button className="btn-primary sm" onClick={run} disabled={loading || !canApply}>{loading ? '处理中...' : '应用变更'}</button>
        <button className="btn-ghost sm" onClick={onClear}>取消选择</button>
      </div>
    </div>
  );
}

export function TicketList({ filter, setFilter, keyword, setKeyword, staff, onOpen, onNew, reloadKey, canBatch }) {
  const [sortKey, setSortKey] = useState('updatedAt');
  const [sortDir, setSortDir] = useState('desc');
  const [selected, setSelected] = useState([]);
  const [data, setData] = useState({ items: [], total: 0, page: 1, pageSize: 10, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [tick, setTick] = useState(0);

  // 搜索词变化时回到第一页，并做防抖，避免每个字符都打一次接口
  useEffect(() => { setPage(1); }, [filter, keyword, sortKey, sortDir]);
  useEffect(() => { setSelected([]); }, [filter, keyword, page, sortKey, sortDir]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(() => {
      api.listTickets({ status: filter, q: keyword, page, pageSize: 10, sort: sortKey, dir: sortDir })
        .then(d => { if (!cancelled) { setData(d); setError(''); } })
        .catch(err => { if (!cancelled) setError(err.message); })
        .finally(() => { if (!cancelled) setLoading(false); });
    }, keyword ? 250 : 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [filter, keyword, page, sortKey, sortDir, reloadKey, tick]);

  function toggleSort(key) {
    if (sortKey === key) setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
    else { setSortKey(key); setSortDir('desc'); }
  }

  const list = data.items || [];
  const allChecked = list.length > 0 && selected.length === list.length;
  const filterOptions = [{ key: '', label: '全部' }, ...STATUS_ORDER.map(k => ({ key: k, label: STATUS_LABEL[k] }))];

  return (
    <div className="page">
      <div className="page-head">
        <div><h1>工单列表</h1><p className="muted">{canBatch ? '当前租户的全部工单，支持筛选、搜索、排序与批量处理' : '你提交的工单，可筛选、搜索与排序；客服处理后可在详情中确认解决'}</p></div>
        <button className="btn-primary" onClick={onNew}><Icon name="plus" size={16} /> 新建工单</button>
      </div>

      {canBatch && selected.length > 0 && <BatchBar selected={selected} staff={staff} onClear={() => setSelected([])} onDone={() => { setSelected([]); setPage(1); setTick(x => x + 1); }} />}

      <div className="panel">
        <div className="toolbar">
          <div className="search-box"><Icon name="search" size={17} /><input placeholder="搜索标题或描述..." value={keyword} onChange={e => setKeyword(e.target.value)} /></div>
          <div className="filter-tabs">
            {filterOptions.map(s => <button key={s.key} className={filter === s.key ? 'tab active' : 'tab'} onClick={() => setFilter(s.key)}>{s.label}</button>)}
          </div>
          {sortKey !== 'updatedAt' && <button className="sort-clear" onClick={() => { setSortKey('updatedAt'); setSortDir('desc'); }}><Icon name="close" size={13} /> 清除排序</button>}
        </div>
        {error && <div className="error-box" style={{ margin: '0 20px 12px' }}>{error}</div>}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {canBatch && <th className="th-check"><input type="checkbox" checked={allChecked} onChange={() => setSelected(allChecked ? [] : list.map(t => t.id))} /></th>}
                <th className="sortable" onClick={() => toggleSort('id')}>编号 <Icon name="sort" size={13} /></th>
                <th>标题</th><th>分类</th>
                <th className="sortable" onClick={() => toggleSort('priority')}>优先级 <Icon name="sort" size={13} /></th>
                <th>状态</th><th>创建人</th><th>处理人</th>
                <th className="sortable" onClick={() => toggleSort('updatedAt')}>更新时间 <Icon name="sort" size={13} /></th>
              </tr>
            </thead>
            <tbody>
              {list.length === 0 && !loading && <tr><td colSpan={canBatch ? 9 : 8}><div className="empty"><div className="empty-ico"><Icon name="inbox" size={40} /></div><div>暂无符合条件的工单</div>{filter && <button className="btn-ghost sm" style={{ marginTop: 14 }} onClick={() => setFilter('')}>查看全部</button>}</div></td></tr>}
              {list.map(t => (
                <tr key={t.id} className={`clickable ${selected.includes(t.id) ? 'row-selected' : ''}`}>
                  {canBatch && <td className="td-check" onClick={e => e.stopPropagation()}><input type="checkbox" checked={selected.includes(t.id)} onChange={() => setSelected(s => s.includes(t.id) ? s.filter(x => x !== t.id) : [...s, t.id])} /></td>}
                  <td className="mono" onClick={() => onOpen(t.id)}>#{t.id}</td>
                  <td onClick={() => onOpen(t.id)}><div className="ticket-title">{t.title}</div>{t.isOverdue && <span className="overdue-tag">SLA 超时</span>}{!t.isOverdue && t.isResponseOverdue && <span className="overdue-tag">首响超时</span>}</td>
                  <td onClick={() => onOpen(t.id)}>{CATEGORY_LABEL[t.category] || t.category}</td>
                  <td onClick={() => onOpen(t.id)}><PriorityTag p={t.priority} /></td>
                  <td onClick={() => onOpen(t.id)}><StatusBadge status={t.status} label={t.statusLabel} /></td>
                  <td onClick={() => onOpen(t.id)}>{t.creatorName}</td>
                  <td onClick={() => onOpen(t.id)}>{t.assigneeName || <span className="muted">未分派</span>}</td>
                  <td className="muted" onClick={() => onOpen(t.id)}>{fmt(t.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="table-footer">
          <span>共 {data.total} 条{selected.length > 0 && ` · 已选 ${selected.length} 条`}{loading && ' · 加载中...'}</span>
          {data.totalPages > 1 && (
            <div className="pager">
              <button className="btn-ghost sm" disabled={page <= 1} onClick={() => setPage(1)}>首页</button>
              <button className="btn-ghost sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>上一页</button>
              <span className="pager-info">第 {data.page} / {data.totalPages} 页</span>
              <button className="btn-ghost sm" disabled={page >= data.totalPages} onClick={() => setPage(p => p + 1)}>下一页</button>
              <button className="btn-ghost sm" disabled={page >= data.totalPages} onClick={() => setPage(data.totalPages)}>末页</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function OverdueView({ tickets, staff, canAct, onOpen, onChanged }) {
  const toast = useToast();
  const [busy, setBusy] = useState(null);
  const overdue = tickets.filter(t => t.isOverdue);

  async function quickResolve(t, status) {
    setBusy(t.id);
    try {
      await api.updateStatus(t.id, { status });
      toast(`#${t.id} 已变更为「${STATUS_LABEL[status]}」`, 'success');
      onChanged();
    } catch (err) { toast(err.message, 'error'); }
    finally { setBusy(null); }
  }

  return (
    <div className="page">
      <div className="page-head">
        <div><h1>超时告警</h1><p className="muted">{canAct ? '这些工单已超出 SLA 时限，需要立即处理' : '你提交的工单中，以下已超出承诺处理时限'}</p></div>
      </div>
      {overdue.length === 0 ? (
        <div className="panel all-clear">
          <div className="all-clear-icon"><Icon name="check" size={48} /></div>
          <h2>全部按时</h2>
          <p className="muted">当前没有超出 SLA 时限的工单，继续保持</p>
        </div>
      ) : (
        <div className="overdue-cards">
          {overdue.map(t => (
            <div key={t.id} className="overdue-card">
              <div className="overdue-head">
                <span className="overdue-badge"><Icon name="alert" size={15} /> 超时</span>
                <span className="mono muted">#{t.id}</span>
                <PriorityTag p={t.priority} />
              </div>
              <h3 className="overdue-title" onClick={() => onOpen(t.id)}>{t.title}</h3>
              <p className="overdue-desc">{t.description || '（无描述）'}</p>
              <div className="overdue-meta">
                <span>截止 {fmt(t.slaDueAt)}</span>
                <span>·</span>
                <span>{t.assigneeName ? `处理人 ${t.assigneeName}` : '未分派'}</span>
              </div>
              <div className="overdue-actions">
                <button className="btn-outline" onClick={() => onOpen(t.id)}>查看详情</button>
                {canAct && t.status === 'in_progress' && <button className="btn-primary sm" disabled={busy === t.id} onClick={() => quickResolve(t, 'pending')}>标记待确认</button>}
                {canAct && t.status !== 'closed' && <button className="btn-ghost sm" disabled={busy === t.id} onClick={() => quickResolve(t, 'closed')}>直接关闭</button>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
