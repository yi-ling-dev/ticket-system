import React from 'react';
import { Icon, StatusBadge, PriorityTag, STATUS_LABEL, STATUS_ORDER, STATUS_TONE, CATEGORY_LABEL, isStaffRole, fmt, parseTime } from './shared.jsx';

export function Dashboard({ stats, analytics, tickets, user, onOpenTicket, onNavigate, onNew }) {
  const trendMax = Math.max(1, ...(analytics?.trend || []).map(d => d.count));
  const statusTotal = STATUS_ORDER.reduce((s, k) => s + (analytics?.byStatus?.[k] || 0), 0) || 1;
  const urgentList = tickets.filter(t => t.priority === 'urgent' || t.priority === 'high').slice(0, 5);
  // 统一按 UTC 解析后再比较，否则不同格式的时间戳会排出错误顺序
  const recent = [...tickets].sort((a, b) => (parseTime(b.updatedAt)?.getTime() || 0) - (parseTime(a.updatedAt)?.getTime() || 0)).slice(0, 5);
  const staff = isStaffRole(user.role);

  const kpis = [
    { label: staff ? '待处理' : '未关闭', value: stats.active, hint: staff ? '未关闭的工单' : '你未关闭的工单', icon: 'pulse', tone: 'teal', go: 'tickets' },
    { label: '超时告警', value: stats.overdue, hint: stats.overdue ? '需立即处理' : '全部按时', icon: 'alert', tone: stats.overdue ? 'red' : 'gray', go: 'overdue' },
    { label: '待客户确认', value: stats.pending, hint: '等待客户回复', icon: 'clock', tone: 'purple', go: 'tickets' },
    { label: 'SLA 达成率', value: analytics?.slaRate != null ? `${analytics.slaRate}%` : '-', hint: `${analytics?.resolved || 0} 单已解决`, icon: 'target', tone: 'indigo', go: staff ? 'reports' : 'tickets' }
  ];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>早安，{user.name}</h1>
          <p className="muted">{staff ? '这是今天的工单概况，点击卡片可直接跳转到对应视图' : '这是你提交的工单概况，点击卡片可直接跳转到对应视图'}</p>
        </div>
        <button className="btn-primary" onClick={onNew}><Icon name="plus" size={16} /> 新建工单</button>
      </div>

      <div className="kpi-grid">
        {kpis.map(k => (
          <button key={k.label} className={`kpi-card kpi-${k.tone}`} onClick={() => onNavigate(k.go)}>
            <div className="kpi-top">
              <span className="kpi-icon"><Icon name={k.icon} size={20} /></span>
              <span className="kpi-label">{k.label}</span>
            </div>
            <div className="kpi-value">{k.value}</div>
            <div className="kpi-hint">{k.hint} →</div>
          </button>
        ))}
      </div>

      <div className="dash-grid">
        <div className="panel dash-main">
          <div className="panel-head"><h3>近 7 天新建趋势</h3>{staff && <button className="link-btn" onClick={() => onNavigate('reports')}>查看报表 →</button>}</div>
          <div className="big-trend">
            {(analytics?.trend || []).map(d => (
              <div key={d.date} className="big-trend-col" title={`${d.date}: ${d.count} 单`}>
                <span className="big-trend-val">{d.count || ''}</span>
                <span className="big-trend-bar"><i style={{ height: `${(d.count / trendMax) * 100}%` }} /></span>
                <span className="big-trend-date">{d.date.slice(5)}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="panel dash-side">
          <div className="panel-head"><h3>状态分布</h3></div>
          <div className="donut-wrap">
            <div className="donut-box">
              <svg viewBox="0 0 42 42" className="donut">
                {(() => {
                  let offset = 25;
                  return STATUS_ORDER.map(k => {
                    const n = analytics?.byStatus?.[k] || 0;
                    const pct = (n / statusTotal) * 100;
                    const seg = <circle key={k} cx="21" cy="21" r="15.915" fill="transparent" stroke={`var(--tone-${STATUS_TONE[k]})`} strokeWidth="5" strokeDasharray={`${pct} ${100 - pct}`} strokeDashoffset={offset} />;
                    offset -= pct;
                    return seg;
                  });
                })()}
              </svg>
              {/* 中心数字用 HTML 层绝对居中，避免 SVG <text> 基线导致的上下偏移 */}
              <div className="donut-center">{STATUS_ORDER.reduce((s, k) => s + (analytics?.byStatus?.[k] || 0), 0)}</div>
            </div>
            <div className="donut-legend">
              {STATUS_ORDER.map(k => (
                <button key={k} className="legend-row" onClick={() => onNavigate('tickets')}>
                  <span className="legend-dot" style={{ background: `var(--tone-${STATUS_TONE[k]})` }} />
                  <span className="legend-name">{STATUS_LABEL[k]}</span>
                  <span className="legend-num">{analytics?.byStatus?.[k] || 0}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="dash-grid two">
        <div className="panel">
          <div className="panel-head"><h3>需要关注的高优先级工单</h3><button className="link-btn" onClick={() => onNavigate('tickets')}>全部 →</button></div>
          {urgentList.length === 0 ? <div className="empty-sm">暂无高优先级工单</div> : (
            <div className="watch-list">
              {urgentList.map(t => (
                <button key={t.id} className="watch-row" onClick={() => onOpenTicket(t.id)}>
                  <span className="watch-id">#{t.id}</span>
                  <span className="watch-title">{t.title}</span>
                  <PriorityTag p={t.priority} />
                  <StatusBadge status={t.status} label={t.statusLabel} />
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="panel">
          <div className="panel-head"><h3>最近更新</h3></div>
          {recent.length === 0 ? <div className="empty-sm">暂无动态</div> : (
            <div className="activity-list">
              {recent.map(t => (
                <button key={t.id} className="activity-row" onClick={() => onOpenTicket(t.id)}>
                  <span className="activity-dot" />
                  <div className="activity-body">
                    <div className="activity-title"><b>#{t.id}</b> {t.title}</div>
                    <div className="activity-meta">{t.assigneeName ? `${t.assigneeName} 处理中` : '未分派'} · {fmt(t.updatedAt)}</div>
                  </div>
                  <StatusBadge status={t.status} label={t.statusLabel} />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
