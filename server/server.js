const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { db, verifyPassword } = require('./db');
const { sign, verify } = require('./auth');

const PORT = process.env.PORT || 3001;
const CLIENT_DIR = path.join(__dirname, '..', 'client', 'dist');

const STATUS = {
  new: '新建', unassigned: '待分派', in_progress: '处理中', pending: '待客户确认', closed: '已关闭'
};
const TRANSITIONS = {
  new: ['unassigned', 'in_progress'],
  unassigned: ['in_progress'],
  in_progress: ['pending', 'closed'],
  pending: ['in_progress', 'closed'],
  closed: ['in_progress']
};
const STAFF_ROLES = ['agent', 'tenant_admin', 'platform_admin'];
const ADMIN_ROLES = ['tenant_admin', 'platform_admin'];
// 普通用户只能对自己的工单做「确认解决」与「重新打开」，其余流转由客服完成
const USER_TRANSITIONS = { pending: ['closed'], closed: ['in_progress'] };

// 跨域默认关闭：前端由本服务同源托管，无需 CORS。
// 需要前后端分离部署时用 ALLOWED_ORIGIN 指定可信来源（多个用逗号分隔）。
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGIN || '')
  .split(',').map(s => s.trim()).filter(Boolean);

function corsHeaders(req) {
  const origin = req.headers.origin;
  if (!origin || !ALLOWED_ORIGINS.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Vary': 'Origin'
  };
}

function send(res, status, data) {
  // res.req 是 Node 内置的原始请求引用，无需给每个调用点传 req
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...corsHeaders(res.req || {})
  });
  res.end(JSON.stringify(data));
}

// 请求体上限，防止超大报文耗尽内存
const MAX_BODY_BYTES = 1024 * 1024;

class BodyError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function readBody(req) {
  const declared = Number(req.headers['content-length'] || 0);
  if (declared > MAX_BODY_BYTES) throw new BodyError(413, '请求体过大');
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new BodyError(413, '请求体过大');
    chunks.push(chunk);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return {}; }
}

// 统一文本清洗与长度校验，避免把超长内容写进数据库
function text(value, max, field, { required = false } = {}) {
  const s = String(value ?? '').trim();
  if (required && !s) throw new BodyError(400, `${field}不能为空`);
  if (s.length > max) throw new BodyError(400, `${field}不能超过 ${max} 个字符`);
  return s;
}

const LIMITS = { title: 200, description: 5000, comment: 5000, kbTitle: 200, kbContent: 20000, name: 80, email: 120, company: 120, phone: 40 };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function email(value, field = '邮箱') {
  const s = text(value, LIMITS.email, field, { required: true }).toLowerCase();
  if (!EMAIL_RE.test(s)) throw new BodyError(400, `${field}格式不正确`);
  return s;
}

// 登录限流：按「IP + 邮箱」统计失败次数，连续失败过多则暂时锁定
const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const loginAttempts = new Map();

function loginKey(req, email) {
  const ip = req.socket.remoteAddress || 'unknown';
  return `${ip}|${email}`;
}

function checkLoginRate(req, email) {
  const key = loginKey(req, email);
  const rec = loginAttempts.get(key);
  if (!rec) return null;
  if (Date.now() - rec.first > LOGIN_WINDOW_MS) { loginAttempts.delete(key); return null; }
  if (rec.count < LOGIN_MAX_ATTEMPTS) return null;
  return Math.ceil((LOGIN_WINDOW_MS - (Date.now() - rec.first)) / 60000);
}

function recordLoginFailure(req, email) {
  const key = loginKey(req, email);
  const rec = loginAttempts.get(key);
  if (!rec || Date.now() - rec.first > LOGIN_WINDOW_MS) {
    loginAttempts.set(key, { count: 1, first: Date.now() });
  } else {
    rec.count += 1;
  }
}

function clearLoginFailures(req, email) {
  loginAttempts.delete(loginKey(req, email));
}

// 定期清理过期记录，避免 Map 无限增长
setInterval(() => {
  const now = Date.now();
  for (const [key, rec] of loginAttempts) {
    if (now - rec.first > LOGIN_WINDOW_MS) loginAttempts.delete(key);
  }
}, 5 * 60 * 1000).unref();

function authOf(req) {
  const header = req.headers.authorization || '';
  const token = header.replace(/^Bearer\s+/i, '');
  return verify(token);
}

function canSeeAll(user) {
  return STAFF_ROLES.includes(user.role);
}

// 全库时间戳统一为 ISO 8601（YYYY-MM-DDTHH:MM:SS.sssZ，固定 24 字符）。
// 绝不使用 SQLite 的 datetime('now')（19 字符、空格分隔）：两种格式混用会让字符串比较失真。
const nowIso = () => new Date().toISOString();

// 输出兜底：把历史遗留的其它格式规范成 ISO，避免前端解析成本地时间而偏移 8 小时
function iso(value) {
  if (!value) return value;
  const s = String(value);
  if (s.length === 24 && s.includes('T')) return s;
  if (s.length === 19) return `${s.slice(0, 10)}T${s.slice(11, 19)}.000Z`;
  if (s.length === 20 && s.endsWith('Z')) return `${s.slice(0, 19)}.000Z`;
  return s;
}

function isAdmin(user) {
  return ADMIN_ROLES.includes(user.role);
}

function isPlatform(user) {
  return user.role === 'platform_admin';
}

// 工单归属校验：非员工只能访问自己创建的工单
function canAccessTicket(user, row) {
  return canSeeAll(user) || row.creator_id === user.id;
}

function tenantGuard(req, res) {
  const payload = authOf(req);
  if (!payload) { send(res, 401, { error: '登录已过期，请重新登录' }); return null; }
  const user = resolveUser(payload);
  if (!user) { send(res, 401, { error: '账号不存在，请重新登录' }); return null; }
  return user;
}

// 每次请求都以数据库中的角色与租户为准，避免旧令牌保留已撤销的权限，
// 也避免令牌里的 tenant_id 指向不存在的租户（会导致前端租户下拉框空白）
function resolveUser(payload) {
  const row = db.prepare('SELECT id, email, name, role, tenant_id FROM users WHERE id = ?').get(payload.id);
  if (!row) return null;
  let tenantId = Number(row.tenant_id || 0);
  if (row.role === 'platform_admin') {
    // 平台管理员可在令牌中携带已切换的租户；无效或缺失时回落到第一个租户
    const wanted = Number(payload.tenant_id || 0);
    const exists = wanted && db.prepare('SELECT id FROM tenants WHERE id = ?').get(wanted);
    tenantId = exists ? wanted : Number(db.prepare('SELECT id FROM tenants ORDER BY id LIMIT 1').get()?.id || 0);
  }
  return { id: row.id, email: row.email, name: row.name, role: row.role, tenant_id: tenantId };
}

function logEvent(tenantId, ticketId, action, detail, actorId) {
  db.prepare('INSERT INTO ticket_events (tenant_id, ticket_id, action, detail, actor_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(tenantId, ticketId, action, detail, actorId, nowIso());
}

// SLA 策略以 sla_policies 表为准，设置页修改后立即对新建工单生效。
// 表里缺失某个优先级时按默认值补齐，避免老租户或异常数据导致建单失败。
const DEFAULT_SLA = { urgent: [1, 2], high: [2, 8], normal: [8, 24], low: [24, 72] };
const PRIORITIES = Object.keys(DEFAULT_SLA);

function slaPolicy(tenantId, priority) {
  let row = db.prepare('SELECT response_hours, resolve_hours FROM sla_policies WHERE tenant_id = ? AND priority = ?')
    .get(tenantId, priority);
  if (!row) {
    const [rh, sh] = DEFAULT_SLA[priority];
    db.prepare('INSERT OR IGNORE INTO sla_policies (tenant_id, priority, response_hours, resolve_hours) VALUES (?, ?, ?, ?)')
      .run(tenantId, priority, rh, sh);
    row = { response_hours: rh, resolve_hours: sh };
  }
  return { responseHours: Number(row.response_hours), resolveHours: Number(row.resolve_hours) };
}

function ticketView(row, user) {
  const now = Date.now();
  const isOverdue = row.sla_due_at && new Date(row.sla_due_at).getTime() < now && row.status !== 'closed';
  // 首次响应时限：创建后 response_hours 内必须有客服的公开回复
  const responseDueAt = row.created_at && row.response_hours != null
    ? new Date(new Date(row.created_at).getTime() + Number(row.response_hours) * 3600000).toISOString()
    : null;
  const isResponseOverdue = !!responseDueAt && !row.first_response_at
    && new Date(responseDueAt).getTime() < now && row.status !== 'closed';
  // 普通用户不能通过评论数推断出「存在隐藏的内部备注」，只统计公开回复
  const commentCount = canSeeAll(user) ? (row.comment_count ?? 0) : (row.public_comment_count ?? 0);
  return {
    id: row.id, title: row.title, description: row.description, category: row.category,
    priority: row.priority, status: row.status, statusLabel: STATUS[row.status] || row.status,
    tenantId: row.tenant_id, creatorId: row.creator_id, creatorName: row.creator_name,
    assigneeId: row.assignee_id, assigneeName: row.assignee_name,
    customerId: row.customer_id ?? null, customerName: row.customer_name ?? null,
    slaDueAt: iso(row.sla_due_at), isOverdue: !!isOverdue,
    responseDueAt, isResponseOverdue,
    commentCount,
    createdAt: iso(row.created_at), updatedAt: iso(row.updated_at)
  };
}

const TICKET_SELECT = `SELECT t.*, u.name AS creator_name, a.name AS assignee_name, cu.name AS customer_name,
  sp.response_hours AS response_hours,
  (SELECT COUNT(*) FROM ticket_comments c WHERE c.ticket_id = t.id) AS comment_count,
  (SELECT COUNT(*) FROM ticket_comments c WHERE c.ticket_id = t.id AND c.is_internal = 0) AS public_comment_count,
  (SELECT MIN(c.created_at) FROM ticket_comments c JOIN users cu2 ON cu2.id = c.author_id
     WHERE c.ticket_id = t.id AND c.is_internal = 0
       AND cu2.role IN ('agent','tenant_admin','platform_admin')) AS first_response_at
  FROM tickets t
  LEFT JOIN users u ON u.id = t.creator_id
  LEFT JOIN users a ON a.id = t.assignee_id
  LEFT JOIN customers cu ON cu.id = t.customer_id AND cu.tenant_id = t.tenant_id
  LEFT JOIN sla_policies sp ON sp.tenant_id = t.tenant_id AND sp.priority = t.priority`;

async function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;
  const method = req.method;

  if (method === 'OPTIONS') return send(res, 204, {});

  // 演示环境的身份卡：返回这些账号在数据库中的真实角色与姓名。
  // 登录页据此渲染标签，管理员改了成员角色后卡片会同步更新，不会再显示写死的旧角色。
  if (method === 'GET' && p === '/api/auth/demo-accounts') {
    const mails = ['admin@acme.com', 'agent@acme.com', 'user@acme.com', 'admin@platform.com'];
    const rows = db.prepare(`SELECT email, name, role FROM users WHERE email IN (${mails.map(() => '?').join(',')})`).all(...mails);
    const order = new Map(mails.map((m, i) => [m, i]));
    return send(res, 200, rows.sort((a, b) => order.get(a.email) - order.get(b.email)));
  }

  if (method === 'POST' && p === '/api/auth/login') {
    const { email: rawEmail, password } = await readBody(req);
    const mail = String(rawEmail || '').trim().toLowerCase();
    const waitMinutes = checkLoginRate(req, mail);
    if (waitMinutes) {
      return send(res, 429, { error: `登录失败次数过多，请 ${waitMinutes} 分钟后再试` });
    }
    const row = mail ? db.prepare('SELECT * FROM users WHERE email = ?').get(mail) : null;
    if (!row || !verifyPassword(String(password || ''), row.password_hash)) {
      if (mail) recordLoginFailure(req, mail);
      return send(res, 401, { error: '邮箱或密码错误' });
    }
    clearLoginFailures(req, mail);
    const tenantId = row.tenant_id ?? (row.role === 'platform_admin'
      ? Number(db.prepare('SELECT id FROM tenants ORDER BY id LIMIT 1').get()?.id || 0)
      : 0);
    const user = { id: row.id, email: row.email, name: row.name, role: row.role, tenant_id: tenantId };
    return send(res, 200, { token: sign(user), user: { ...user, tenantId } });
  }

  if (p.startsWith('/api/')) {
    const user = tenantGuard(req, res);
    if (!user) return;

    if (method === 'GET' && p === '/api/auth/me') {
      // 仅平台管理员可见全部租户，其余角色只看自己所属租户
      const tenants = isPlatform(user)
        ? db.prepare('SELECT id, name, slug, plan FROM tenants ORDER BY id').all()
        : db.prepare('SELECT id, name, slug, plan FROM tenants WHERE id = ?').all(user.tenant_id);
      // 回传刷新后的令牌，让前端与数据库中的角色/租户保持一致
      return send(res, 200, {
        user: { ...user, tenantId: user.tenant_id },
        tenants,
        canSwitch: isPlatform(user),
        token: sign(user)
      });
    }

    if (method === 'POST' && p === '/api/auth/switch-tenant') {
      if (user.role !== 'platform_admin') return send(res, 403, { error: '仅平台管理员可切换租户' });
      const { tenantId } = await readBody(req);
      const exists = db.prepare('SELECT id FROM tenants WHERE id = ?').get(Number(tenantId));
      if (!exists) return send(res, 404, { error: '租户不存在' });
      return send(res, 200, { token: sign({ ...user, tenant_id: Number(tenantId) }) });
    }

    if (method === 'GET' && p === '/api/stats') {
      const t = user.tenant_id;
      // 普通用户只统计自己提交的工单
      const own = canSeeAll(user) ? '' : ' AND creator_id = ?';
      const args = canSeeAll(user) ? [t] : [t, user.id];
      const rows = db.prepare(`SELECT status, COUNT(*) n FROM tickets WHERE tenant_id = ?${own} GROUP BY status`).all(...args);
      const counts = { all: 0, active: 0, overdue: 0, new: 0, unassigned: 0, in_progress: 0, pending: 0, closed: 0 };
      rows.forEach(r => {
        counts.all += r.n;
        if (r.status !== 'closed') counts.active += r.n;
        if (STATUS[r.status]) counts[r.status] = r.n;
      });
      counts.overdue = Number(db.prepare(`SELECT COUNT(*) n FROM tickets WHERE tenant_id = ?${own} AND status != 'closed' AND sla_due_at IS NOT NULL AND sla_due_at < ?`).get(...args, nowIso()).n);
      return send(res, 200, counts);
    }

    if (method === 'GET' && p === '/api/analytics') {
      const t = user.tenant_id;
      const own = canSeeAll(user) ? '' : ' AND creator_id = ?';
      const args = canSeeAll(user) ? [t] : [t, user.id];
      const byStatus = {};
      db.prepare(`SELECT status, COUNT(*) n FROM tickets WHERE tenant_id = ?${own} GROUP BY status`).all(...args)
        .forEach(r => { byStatus[r.status] = Number(r.n); });
      const byPriority = {};
      db.prepare(`SELECT priority, COUNT(*) n FROM tickets WHERE tenant_id = ?${own} GROUP BY priority`).all(...args)
        .forEach(r => { byPriority[r.priority] = Number(r.n); });
      const byCategory = {};
      db.prepare(`SELECT category, COUNT(*) n FROM tickets WHERE tenant_id = ?${own} GROUP BY category`).all(...args)
        .forEach(r => { byCategory[r.category] = Number(r.n); });
      const rawTrend = {};
      db.prepare(`SELECT substr(created_at, 1, 10) d, COUNT(*) n FROM tickets
        WHERE tenant_id = ?${own} AND created_at >= ? GROUP BY d`).all(...args, new Date(Date.now() - 6 * 86400000).toISOString())
        .forEach(r => { rawTrend[r.d] = Number(r.n); });
      const trend = [];
      for (let i = 6; i >= 0; i--) {
        const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
        trend.push({ date: d, count: rawTrend[d] || 0 });
      }
      const resolved = db.prepare(`SELECT COUNT(*) n FROM tickets WHERE tenant_id = ?${own} AND status = 'closed'`).get(...args).n;
      const onTime = db.prepare(`SELECT COUNT(*) n FROM tickets WHERE tenant_id = ?${own} AND status = 'closed' AND updated_at <= sla_due_at`).get(...args).n;
      return send(res, 200, {
        byStatus, byPriority, byCategory, trend,
        slaRate: resolved ? Math.round((Number(onTime) / Number(resolved)) * 100) : null,
        resolved: Number(resolved)
      });
    }

    if (method === 'POST' && p === '/api/tickets/batch') {
      const t = user.tenant_id;
      const b = await readBody(req);
      const ids = Array.isArray(b.ids) ? b.ids.map(Number).filter(Boolean).slice(0, 100) : [];
      if (!ids.length) return send(res, 400, { error: '请先选择工单' });
      if (!canSeeAll(user)) return send(res, 403, { error: '仅客服与管理员可批量处理工单' });
      const wantStatus = b.status && STATUS[b.status] ? b.status : null;
      if (b.status && !wantStatus) return send(res, 400, { error: '目标状态无效' });
      let assigneeId = null;
      if (b.assigneeId) {
        const staff = db.prepare("SELECT id FROM users WHERE id = ? AND tenant_id = ? AND role IN ('agent','tenant_admin')").get(Number(b.assigneeId), t);
        if (!staff) return send(res, 400, { error: '只能指派给本租户的客服坐席或管理员' });
        assigneeId = staff.id;
      }
      if (!wantStatus && !assigneeId) return send(res, 400, { error: '请选择要变更的状态或处理人' });
      const getRow = db.prepare('SELECT id, status FROM tickets WHERE id = ? AND tenant_id = ?');
      const updStatus = db.prepare('UPDATE tickets SET status = ?, assignee_id = COALESCE(?, assignee_id), updated_at = ? WHERE id = ? AND tenant_id = ?');
      const updAssign = db.prepare('UPDATE tickets SET assignee_id = ?, updated_at = ? WHERE id = ? AND tenant_id = ?');
      const ok = [], skipped = [];
      const stamp = nowIso();
      for (const id of ids) {
        const row = getRow.get(id, t);
        if (!row) { skipped.push({ id, reason: '工单不存在或无权访问' }); continue; }
        if (wantStatus && !TRANSITIONS[row.status].includes(wantStatus)) {
          skipped.push({ id, reason: `「${STATUS[row.status]}」不能直接变为「${STATUS[wantStatus]}」` });
          continue;
        }
        if (wantStatus) {
          updStatus.run(wantStatus, assigneeId, stamp, id, t);
          logEvent(t, id, 'status', `${STATUS[row.status]} → ${STATUS[wantStatus]}（批量）`, user.id);
        } else {
          updAssign.run(assigneeId, stamp, id, t);
          logEvent(t, id, 'assign', `批量指派处理人（批量）`, user.id);
        }
        ok.push(id);
      }
      return send(res, 200, { ok, skipped });
    }

    if (method === 'GET' && p === '/api/kb') {
      const t = user.tenant_id;
      const cat = url.searchParams.get('category');
      const q = (url.searchParams.get('q') || '').trim();
      let sql = `SELECT k.*, u.name AS author_name FROM kb_articles k LEFT JOIN users u ON u.id = k.author_id WHERE k.tenant_id = ?`;
      const params = [t];
      if (cat && cat !== 'all') { sql += ' AND k.category = ?'; params.push(cat); }
      if (q) { sql += ' AND (k.title LIKE ? OR k.content LIKE ?)'; params.push(`%${q}%`, `%${q}%`); }
      if (user.role === 'user') sql += " AND k.status = 'published'";
      sql += ' ORDER BY k.updated_at DESC';
      return send(res, 200, db.prepare(sql).all(...params).map(r => ({
        id: r.id, title: r.title, content: r.content, category: r.category,
        status: r.status, authorName: r.author_name || '系统', views: r.views,
        createdAt: iso(r.created_at), updatedAt: iso(r.updated_at)
      })));
    }

    if (method === 'POST' && p === '/api/kb') {
      if (!canSeeAll(user)) return send(res, 403, { error: '仅客服与管理员可创建文章' });
      const t = user.tenant_id;
      const b = await readBody(req);
      const title = text(b.title, LIMITS.kbTitle, '标题', { required: true });
      const content = text(b.content, LIMITS.kbContent, '内容', { required: true });
      const status = b.status === 'draft' ? 'draft' : 'published';
      const stamp = nowIso();
      const info = db.prepare(`INSERT INTO kb_articles (tenant_id, title, content, category, status, author_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(t, title, content, text(b.category || 'general', 40, '分类') || 'general', status, user.id, stamp, stamp);
      return send(res, 201, { id: Number(info.lastInsertRowid) });
    }

    const kbMatch = p.match(/^\/api\/kb\/(\d+)$/);
    if (kbMatch) {
      const t = user.tenant_id;
      const id = Number(kbMatch[1]);
      const row = db.prepare('SELECT * FROM kb_articles WHERE id = ? AND tenant_id = ?').get(id, t);
      if (!row) return send(res, 404, { error: '文章不存在' });
      if (!canSeeAll(user) && row.status !== 'published') return send(res, 404, { error: '文章不存在' });
      if (method === 'GET') {
        db.prepare('UPDATE kb_articles SET views = views + 1 WHERE id = ? AND tenant_id = ?').run(id, t);
        return send(res, 200, {
          ...row,
          createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
          authorName: db.prepare('SELECT name FROM users WHERE id = ?').get(row.author_id)?.name || '系统'
        });
      }
      if (method === 'PATCH') {
        if (!canSeeAll(user)) return send(res, 403, { error: '无权限编辑文章' });
        const b = await readBody(req);
        const title = b.title !== undefined ? text(b.title, LIMITS.kbTitle, '标题', { required: true }) : row.title;
        const content = b.content !== undefined ? text(b.content, LIMITS.kbContent, '内容', { required: true }) : row.content;
        const category = b.category !== undefined ? (text(b.category, 40, '分类') || row.category) : row.category;
        // 状态只允许 draft / published，非法值直接拒绝，避免写入脏数据导致文章对普通用户永久不可见
        if (b.status !== undefined && !['draft', 'published'].includes(b.status)) {
          return send(res, 400, { error: '文章状态只能是草稿或已发布' });
        }
        db.prepare(`UPDATE kb_articles SET title = ?, content = ?, category = ?, status = ?, updated_at = ? WHERE id = ? AND tenant_id = ?`)
          .run(title, content, category, b.status || row.status, nowIso(), id, t);
        return send(res, 200, { ok: true });
      }
      if (method === 'DELETE') {
        if (!canSeeAll(user)) return send(res, 403, { error: '无权限删除文章' });
        db.prepare('DELETE FROM kb_articles WHERE id = ? AND tenant_id = ?').run(id, t);
        return send(res, 200, { ok: true });
      }
    }

    if (method === 'GET' && p === '/api/customers') {
      if (!canSeeAll(user)) return send(res, 403, { error: '仅客服与管理员可查看客户资料' });
      const t = user.tenant_id;
      const q = (url.searchParams.get('q') || '').trim();
      let sql = `SELECT c.* FROM customers c WHERE c.tenant_id = ?`;
      const params = [t];
      if (q) { sql += ' AND (c.name LIKE ? OR c.company LIKE ? OR c.email LIKE ?)'; params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
      sql += ' ORDER BY c.created_at DESC';
      const rows = db.prepare(sql).all(...params);
      // 工单已通过 customer_id 外键关联，无需再按邮箱反查
      const stat = db.prepare(`SELECT
        COUNT(*) total,
        SUM(CASE WHEN status != 'closed' THEN 1 ELSE 0 END) open_n,
        SUM(CASE WHEN status = 'closed' THEN 1 ELSE 0 END) closed_n,
        MAX(updated_at) last_at
        FROM tickets WHERE tenant_id = ? AND customer_id = ?`);
      return send(res, 200, rows.map(r => {
        const s = stat.get(t, r.id) || {};
        return {
          id: r.id, name: r.name, email: r.email, company: r.company, phone: r.phone,
          ticketCount: Number(s.total || 0), openCount: Number(s.open_n || 0), closedCount: Number(s.closed_n || 0),
          lastActiveAt: iso(s.last_at) || null, createdAt: iso(r.created_at)
        };
      }));
    }

    if (method === 'GET' && /^\/api\/customers\/\d+$/.test(p)) {
      if (!canSeeAll(user)) return send(res, 403, { error: '仅客服与管理员可查看客户资料' });
      const t = user.tenant_id;
      const id = Number(p.split('/').pop());
      const c = db.prepare('SELECT * FROM customers WHERE id = ? AND tenant_id = ?').get(id, t);
      if (!c) return send(res, 404, { error: '客户不存在' });
      const tickets = db.prepare(`${TICKET_SELECT}
        WHERE t.tenant_id = ? AND t.customer_id = ?
        ORDER BY t.updated_at DESC`).all(t, c.id).map(r => ticketView(r, user));
      const byStatus = {};
      tickets.forEach(k => { byStatus[k.status] = (byStatus[k.status] || 0) + 1; });
      return send(res, 200, {
        customer: { id: c.id, name: c.name, email: c.email, company: c.company, phone: c.phone, createdAt: iso(c.created_at) },
        tickets, byStatus,
        summary: {
          total: tickets.length,
          open: tickets.filter(k => k.status !== 'closed').length,
          closed: tickets.filter(k => k.status === 'closed').length,
          overdue: tickets.filter(k => k.isOverdue).length
        }
      });
    }

    if (method === 'PATCH' && /^\/api\/customers\/\d+$/.test(p)) {
      if (!canSeeAll(user)) return send(res, 403, { error: '仅客服与管理员可编辑客户' });
      const t = user.tenant_id;
      const id = Number(p.split('/').pop());
      const c = db.prepare('SELECT * FROM customers WHERE id = ? AND tenant_id = ?').get(id, t);
      if (!c) return send(res, 404, { error: '客户不存在' });
      const b = await readBody(req);
      const name = text(b.name ?? c.name, LIMITS.name, '姓名', { required: true });
      const mail = email(b.email ?? c.email);
      const dup = db.prepare('SELECT id FROM customers WHERE tenant_id = ? AND email = ? AND id != ?').get(t, mail, id);
      if (dup) return send(res, 409, { error: '该邮箱已存在于本租户客户中' });
      db.prepare('UPDATE customers SET name = ?, email = ?, company = ?, phone = ? WHERE id = ? AND tenant_id = ?')
        .run(name, mail, text(b.company ?? c.company, LIMITS.company, '公司'), text(b.phone ?? c.phone, LIMITS.phone, '电话'), id, t);
      // 邮箱变更后，把该邮箱用户提交但尚未关联的工单补挂到这个客户
      db.prepare(`UPDATE tickets SET customer_id = ? WHERE tenant_id = ? AND customer_id IS NULL
        AND creator_id IN (SELECT id FROM users WHERE email = ?)`)
        .run(id, t, mail);
      return send(res, 200, { ok: true });
    }

    if (method === 'DELETE' && /^\/api\/customers\/\d+$/.test(p)) {
      if (!canSeeAll(user)) return send(res, 403, { error: '仅客服与管理员可删除客户' });
      const t = user.tenant_id;
      const id = Number(p.split('/').pop());
      const info = db.prepare('DELETE FROM customers WHERE id = ? AND tenant_id = ?').run(id, t);
      if (!info.changes) return send(res, 404, { error: '客户不存在' });
      // 解绑工单：customer_id 没有外键约束，不清掉会留下指向已删除客户的悬空引用，
      // 导致工单列表关联不到客户、报表按客户统计永久丢失归属
      const unlinked = db.prepare('UPDATE tickets SET customer_id = NULL WHERE tenant_id = ? AND customer_id = ?').run(t, id);
      return send(res, 200, { ok: true, unlinkedTickets: Number(unlinked.changes) });
    }


    if (method === 'POST' && p === '/api/customers') {
      if (!canSeeAll(user)) return send(res, 403, { error: '仅客服与管理员可新增客户' });
      const b = await readBody(req);
      const name = text(b.name, LIMITS.name, '姓名', { required: true });
      const mail = email(b.email);
      const dup = db.prepare('SELECT id FROM customers WHERE tenant_id = ? AND email = ?').get(user.tenant_id, mail);
      if (dup) return send(res, 409, { error: '该邮箱已存在于本租户客户中' });
      const info = db.prepare('INSERT INTO customers (tenant_id, name, email, company, phone, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(user.tenant_id, name, mail, text(b.company, LIMITS.company, '公司'), text(b.phone, LIMITS.phone, '电话'), nowIso());
      const id = Number(info.lastInsertRowid);
      // 新建客户时，把该邮箱用户已提交的工单关联过来
      db.prepare(`UPDATE tickets SET customer_id = ? WHERE tenant_id = ?
        AND customer_id IS NULL AND creator_id IN (SELECT id FROM users WHERE email = ?)`)
        .run(id, user.tenant_id, mail);
      return send(res, 201, { id });
    }

    if (method === 'GET' && p === '/api/members') {
      if (!isAdmin(user)) return send(res, 403, { error: '仅管理员可查看团队成员' });
      const rows = db.prepare('SELECT id, name, email, role, created_at FROM users WHERE tenant_id = ? ORDER BY id').all(user.tenant_id);
      return send(res, 200, rows.map(r => ({ id: r.id, name: r.name, email: r.email, role: r.role, createdAt: iso(r.created_at) })));
    }

    const memberRoleMatch = p.match(/^\/api\/members\/(\d+)\/role$/);
    if (memberRoleMatch && method === 'PATCH') {
      if (!isAdmin(user)) return send(res, 403, { error: '仅管理员可修改成员角色' });
      const id = Number(memberRoleMatch[1]);
      const b = await readBody(req);
      if (!['tenant_admin', 'agent', 'user'].includes(b.role)) return send(res, 400, { error: '角色不合法' });
      // 只有平台管理员可以授予或撤销租户管理员权限
      if (b.role === 'tenant_admin' && !isPlatform(user)) {
        return send(res, 403, { error: '仅平台管理员可授予租户管理员权限' });
      }
      if (id === user.id) return send(res, 400, { error: '不能修改自己的角色' });
      const target = db.prepare('SELECT id, role FROM users WHERE id = ? AND tenant_id = ?').get(id, user.tenant_id);
      if (!target) return send(res, 404, { error: '成员不存在' });
      if (target.role === 'tenant_admin' && !isPlatform(user)) {
        return send(res, 403, { error: '仅平台管理员可调整租户管理员' });
      }
      db.prepare('UPDATE users SET role = ? WHERE id = ? AND tenant_id = ?').run(b.role, id, user.tenant_id);
      return send(res, 200, { ok: true });
    }

    if (method === 'GET' && p === '/api/settings/sla') {
      if (!isAdmin(user)) return send(res, 403, { error: '仅管理员可查看 SLA 策略' });
      // 顺带补齐缺失的优先级行，前端表单不会出现空输入框
      PRIORITIES.forEach(pr => slaPolicy(user.tenant_id, pr));
      const rows = db.prepare('SELECT priority, response_hours, resolve_hours FROM sla_policies WHERE tenant_id = ?').all(user.tenant_id);
      const out = {};
      rows.forEach(r => { out[r.priority] = { responseHours: r.response_hours, resolveHours: r.resolve_hours }; });
      return send(res, 200, out);
    }

    if (method === 'PATCH' && p === '/api/settings/sla') {
      if (!isAdmin(user)) return send(res, 403, { error: '仅管理员可修改 SLA 策略' });
      const b = await readBody(req);
      const upd = db.prepare('UPDATE sla_policies SET response_hours = ?, resolve_hours = ? WHERE tenant_id = ? AND priority = ?');
      for (const [priority, v] of Object.entries(b)) {
        if (!PRIORITIES.includes(priority)) return send(res, 400, { error: `未知的优先级：${priority}` });
        const rh = Number(v?.responseHours), sh = Number(v?.resolveHours);
        if (!Number.isFinite(rh) || !Number.isFinite(sh)) return send(res, 400, { error: `${priority} 的时限必须为数字` });
        // 先取整再校验：0.4 这类小数通过 >0 判断后会被 Math.round 落成 0
        const r = Math.round(rh), s = Math.round(sh);
        if (r < 1 || s < 1) return send(res, 400, { error: `${priority} 的时限必须为不小于 1 的整数` });
        if (r > 720 || s > 8760) return send(res, 400, { error: `${priority} 的时限超出允许范围` });
        if (r > s) return send(res, 400, { error: `${priority} 的响应时限不能大于解决时限` });
        slaPolicy(user.tenant_id, priority); // 缺失时先补默认行，保证 UPDATE 命中
        upd.run(r, s, user.tenant_id, priority);
      }
      return send(res, 200, { ok: true });
    }

    if (method === 'GET' && p === '/api/reports') {
      if (!canSeeAll(user)) return send(res, 403, { error: '仅客服与管理员可查看运营报表' });
      const t = user.tenant_id;
      const days = Math.min(365, Math.max(1, Number(url.searchParams.get('days')) || 30));
      const now = nowIso();
      const since = new Date(Date.now() - days * 86400000).toISOString();
      const scope = `tk.tenant_id = ? AND tk.created_at >= ?`;
      const byAgent = db.prepare(`SELECT u.id, u.name,
        COUNT(*) n,
        SUM(CASE WHEN tk.status = 'closed' THEN 1 ELSE 0 END) closed_n,
        AVG(CASE WHEN tk.status = 'closed' THEN (julianday(tk.updated_at) - julianday(tk.created_at)) * 24 END) res_h,
        AVG((julianday((SELECT MIN(c.created_at) FROM ticket_comments c WHERE c.ticket_id = tk.id)) - julianday(tk.created_at)) * 24) fr_h
        FROM tickets tk JOIN users u ON u.id = tk.assignee_id
        WHERE ${scope} GROUP BY u.id ORDER BY n DESC`).all(t, since)
        .map(r => ({
          id: r.id, name: r.name, total: Number(r.n), closed: Number(r.closed_n),
          resolutionHours: r.res_h != null ? Math.round(Number(r.res_h) * 10) / 10 : null,
          firstResponseHours: r.fr_h != null ? Math.round(Number(r.fr_h) * 10) / 10 : null,
          closeRate: Number(r.n) ? Math.round((Number(r.closed_n) / Number(r.n)) * 100) : 0
        }));
      const byCategory = db.prepare(`SELECT category, COUNT(*) n FROM tickets tk WHERE ${scope} GROUP BY category ORDER BY n DESC`).all(t, since)
        .map(r => ({ category: r.category, count: Number(r.n) }));
      const byPriority = db.prepare(`SELECT priority, COUNT(*) n FROM tickets tk WHERE ${scope} GROUP BY priority`).all(t, since)
        .map(r => ({ priority: r.priority, count: Number(r.n) }));
      const byStatus = db.prepare(`SELECT status, COUNT(*) n FROM tickets tk WHERE ${scope} GROUP BY status`).all(t, since)
        .map(r => ({ status: r.status, count: Number(r.n) }));
      const resolution = db.prepare(`SELECT AVG(julianday(updated_at) - julianday(created_at)) h FROM tickets tk
        WHERE ${scope} AND tk.status = 'closed'`).get(t, since).h;
      const backlog = db.prepare(`SELECT COUNT(*) n FROM tickets tk WHERE tk.tenant_id = ? AND tk.status != 'closed'`).get(t).n;
      const overdue = db.prepare(`SELECT COUNT(*) n FROM tickets tk WHERE tk.tenant_id = ? AND tk.status != 'closed'
        AND tk.sla_due_at IS NOT NULL AND tk.sla_due_at < ?`).get(t, now).n;
      const firstResponse = db.prepare(`SELECT AVG((julianday((SELECT MIN(c.created_at) FROM ticket_comments c WHERE c.ticket_id = tk.id)) - julianday(tk.created_at)) * 24) h
        FROM tickets tk WHERE ${scope} AND EXISTS (SELECT 1 FROM ticket_comments c WHERE c.ticket_id = tk.id)`).get(t, since).h;
      const total = db.prepare(`SELECT COUNT(*) n FROM tickets tk WHERE ${scope}`).get(t, since).n;
      const closedTotal = db.prepare(`SELECT COUNT(*) n FROM tickets tk WHERE ${scope} AND tk.status = 'closed'`).get(t, since).n;
      const onTime = db.prepare(`SELECT COUNT(*) n FROM tickets tk WHERE ${scope} AND tk.status = 'closed' AND tk.updated_at <= tk.sla_due_at`).get(t, since).n;
      const rawTrend = {};
      db.prepare(`SELECT substr(created_at, 1, 10) d, COUNT(*) n FROM tickets tk WHERE ${scope} GROUP BY d`).all(t, since)
        .forEach(r => { rawTrend[r.d] = Number(r.n); });
      const rawClosed = {};
      db.prepare(`SELECT substr(updated_at, 1, 10) d, COUNT(*) n FROM tickets tk WHERE ${scope} AND tk.status = 'closed' GROUP BY d`).all(t, since)
        .forEach(r => { rawClosed[r.d] = Number(r.n); });
      const span = Math.min(days, 14);
      const trend = [];
      for (let i = span - 1; i >= 0; i--) {
        const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
        trend.push({ date: d, created: rawTrend[d] || 0, closed: rawClosed[d] || 0 });
      }
      const topCustomers = db.prepare(`SELECT c.id, c.name, c.company, COUNT(*) n
        FROM tickets tk JOIN customers c ON c.id = tk.customer_id AND c.tenant_id = tk.tenant_id
        WHERE ${scope} GROUP BY c.id ORDER BY n DESC LIMIT 8`).all(t, since)
        .map(r => ({ id: r.id, name: r.name, company: r.company, count: Number(r.n) }));
      return send(res, 200, {
        days, byAgent, byCategory, byPriority, byStatus, trend, topCustomers,
        backlog: Number(backlog), overdue: Number(overdue), total: Number(total), closedTotal: Number(closedTotal),
        closeRate: Number(total) ? Math.round((Number(closedTotal) / Number(total)) * 100) : 0,
        slaRate: Number(closedTotal) ? Math.round((Number(onTime) / Number(closedTotal)) * 100) : null,
        avgResolutionHours: resolution ? Math.round(Number(resolution) * 10) / 10 : null,
        avgFirstResponseHours: firstResponse ? Math.round(Number(firstResponse) * 10) / 10 : null
      });
    }

    if (method === 'GET' && p === '/api/staff') {
      // 普通用户不需要指派能力，不暴露坐席名单
      if (!canSeeAll(user)) return send(res, 200, []);
      const rows = db.prepare("SELECT id, name, role FROM users WHERE tenant_id = ? AND role IN ('agent','tenant_admin') ORDER BY id").all(user.tenant_id);
      return send(res, 200, rows);
    }

    if (method === 'GET' && p === '/api/tickets') {
      const t = user.tenant_id;
      const status = url.searchParams.get('status');
      const q = (url.searchParams.get('q') || '').trim();
      // 排序字段用白名单映射，绝不把前端输入直接拼进 SQL。
      // 必须用 Map：普通对象会命中 Object.prototype（constructor / __proto__ / toString 等），
      // 那些值会被拼进 SQL 造成 500。
      const SORT_COLUMNS = new Map([
        ['id', 't.id'], ['priority', 't.priority'], ['createdAt', 't.created_at'],
        ['updatedAt', 't.updated_at'], ['slaDueAt', 't.sla_due_at']
      ]);
      const requestedSort = url.searchParams.get('sort');
      const sortColumn = SORT_COLUMNS.get(requestedSort) || 't.updated_at';
      const sortDir = url.searchParams.get('dir') === 'asc' ? 'ASC' : 'DESC';
      let where = ' WHERE t.tenant_id = ?';
      const params = [t];
      if (status === 'overdue') {
        where += " AND t.status != 'closed' AND t.sla_due_at IS NOT NULL AND t.sla_due_at < ?";
        params.push(nowIso());
      } else if (status && STATUS[status]) { where += ' AND t.status = ?'; params.push(status); }
      if (!canSeeAll(user)) { where += ' AND t.creator_id = ?'; params.push(user.id); }
      if (q) { where += ' AND (t.title LIKE ? OR t.description LIKE ?)'; params.push(`%${q}%`, `%${q}%`); }

      // 不传 page 时保持返回完整数组，仪表盘/超时/报表等调用方无需改动
      const pageParam = url.searchParams.get('page');
      if (!pageParam) {
        const rows = db.prepare(`${TICKET_SELECT}${where} ORDER BY ${sortColumn} ${sortDir}`).all(...params);
        return send(res, 200, rows.map(r => ticketView(r, user)));
      }
      const pageSize = Math.min(100, Math.max(5, Number(url.searchParams.get('pageSize')) || 20));
      const total = Number(db.prepare(`SELECT COUNT(*) n FROM tickets t${where}`).get(...params).n);
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(totalPages, Math.max(1, Number(pageParam) || 1));
      const rows = db.prepare(`${TICKET_SELECT}${where} ORDER BY ${sortColumn} ${sortDir}, t.id DESC LIMIT ? OFFSET ?`)
        .all(...params, pageSize, (page - 1) * pageSize);
      return send(res, 200, {
        items: rows.map(r => ticketView(r, user)),
        total, page, pageSize, totalPages
      });
    }

    if (method === 'POST' && p === '/api/tickets') {
      const t = user.tenant_id;
      const b = await readBody(req);
      const title = text(b.title, LIMITS.title, '标题', { required: true });
      const description = text(b.description, LIMITS.description, '描述');
      const priority = PRIORITIES.includes(b.priority) ? b.priority : 'normal';
      const category = text(b.category || 'general', 40, '分类') || 'general';
      // SLA 截止时间来自租户自己的策略表，设置页改完立即对新建工单生效
      const policy = slaPolicy(t, priority);
      const due = new Date(Date.now() + policy.resolveHours * 3600 * 1000).toISOString();
      // 关联客户：优先用显式传入的 customerId，否则按创建人邮箱匹配本租户客户
      let customerId = null;
      if (b.customerId) {
        const c = db.prepare('SELECT id FROM customers WHERE id = ? AND tenant_id = ?').get(Number(b.customerId), t);
        if (!c) return send(res, 400, { error: '关联的客户不存在' });
        customerId = c.id;
      } else {
        customerId = db.prepare('SELECT id FROM customers WHERE tenant_id = ? AND email = ?').get(t, user.email)?.id ?? null;
      }
      const info = db.prepare(`INSERT INTO tickets
        (tenant_id, title, description, category, priority, status, creator_id, customer_id, sla_due_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 'new', ?, ?, ?, ?, ?)`)
        .run(t, title, description, category, priority, user.id, customerId, due, nowIso(), nowIso());
      const id = Number(info.lastInsertRowid);
      logEvent(t, id, 'created', '工单创建', user.id);
      return send(res, 201, { id });
    }

    const detailMatch = p.match(/^\/api\/tickets\/(\d+)$/);
    if (detailMatch && method === 'GET') {
      const t = user.tenant_id;
      const id = Number(detailMatch[1]);
      const row = db.prepare(`${TICKET_SELECT} WHERE t.id = ? AND t.tenant_id = ?`).get(id, t);
      if (!row || !canAccessTicket(user, row)) return send(res, 404, { error: '工单不存在或无权访问' });
      let comments = db.prepare(`SELECT c.*, u.name AS author_name, u.role AS author_role
        FROM ticket_comments c JOIN users u ON u.id = c.author_id
        WHERE c.ticket_id = ? AND c.tenant_id = ? ORDER BY c.created_at ASC`).all(id, t);
      if (!canSeeAll(user)) comments = comments.filter(c => !c.is_internal);
      let events = db.prepare(`SELECT e.*, u.name AS actor_name FROM ticket_events e
        JOIN users u ON u.id = e.actor_id WHERE e.ticket_id = ? AND e.tenant_id = ?
        ORDER BY e.created_at DESC`).all(id, t);
      // 普通用户不展示内部备注相关的操作痕迹
      if (!canSeeAll(user)) events = events.filter(e => e.action !== 'note');
      return send(res, 200, {
        ticket: ticketView(row, user),
        comments: comments.map(c => ({ ...c, createdAt: iso(c.created_at), isInternal: !!c.is_internal })),
        events: events.map(e => ({ ...e, createdAt: iso(e.created_at) }))
      });
    }

    const statusMatch = p.match(/^\/api\/tickets\/(\d+)\/status$/);
    if (statusMatch && method === 'PATCH') {
      const t = user.tenant_id;
      const id = Number(statusMatch[1]);
      const b = await readBody(req);
      const row = db.prepare('SELECT * FROM tickets WHERE id = ? AND tenant_id = ?').get(id, t);
      if (!row || !canAccessTicket(user, row)) return send(res, 404, { error: '工单不存在或无权访问' });
      const allowed = canSeeAll(user) ? TRANSITIONS[row.status] : (USER_TRANSITIONS[row.status] || []);
      if (!allowed.includes(b.status)) {
        return send(res, 403, { error: canSeeAll(user)
          ? `不能从「${STATUS[row.status]}」变更为「${STATUS[b.status] || b.status}」`
          : '你的工单由客服处理，你只能「确认解决」或「重新打开」' });
      }
      let assigneeId = row.assignee_id;
      if (b.assigneeId !== undefined && b.assigneeId !== null && b.assigneeId !== '') {
        if (!canSeeAll(user)) return send(res, 403, { error: '仅客服与管理员可指派处理人' });
        // 与批量接口保持一致：只能指派给坐席或管理员，普通用户不能成为处理人
        const staff = db.prepare("SELECT id FROM users WHERE id = ? AND tenant_id = ? AND role IN ('agent','tenant_admin')")
          .get(Number(b.assigneeId), t);
        if (!staff) return send(res, 400, { error: '只能指派给本租户的客服坐席或管理员' });
        assigneeId = staff.id;
      }
      db.prepare('UPDATE tickets SET status = ?, assignee_id = ?, updated_at = ? WHERE id = ? AND tenant_id = ?')
        .run(b.status, assigneeId, nowIso(), id, t);
      logEvent(t, id, 'status', `${STATUS[row.status]} → ${STATUS[b.status]}`, user.id);
      return send(res, 200, { ok: true });
    }

    const commentMatch = p.match(/^\/api\/tickets\/(\d+)\/comments$/);
    if (commentMatch && method === 'POST') {
      const t = user.tenant_id;
      const id = Number(commentMatch[1]);
      const b = await readBody(req);
      const content = text(b.content, LIMITS.comment, '回复内容', { required: true });
      const ticket = db.prepare('SELECT id, creator_id FROM tickets WHERE id = ? AND tenant_id = ?').get(id, t);
      if (!ticket || !canAccessTicket(user, ticket)) return send(res, 404, { error: '工单不存在或无权访问' });
      const isInternal = b.isInternal && canSeeAll(user) ? 1 : 0;
      const stamp = nowIso();
      db.prepare('INSERT INTO ticket_comments (tenant_id, ticket_id, author_id, content, is_internal, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(t, id, user.id, content, isInternal, stamp);
      if (isInternal) logEvent(t, id, 'note', '添加内部备注', user.id);
      else logEvent(t, id, 'comment', '添加回复', user.id);
      db.prepare('UPDATE tickets SET updated_at = ? WHERE id = ? AND tenant_id = ?').run(stamp, id, t);
      return send(res, 201, { ok: true });
    }

    if (method === 'GET' && p === '/api/platform/overview') {
      if (!isPlatform(user)) return send(res, 403, { error: '仅平台管理员可查看平台总览' });
      const tenants = db.prepare(`SELECT t.id, t.name, t.slug, t.plan,
        (SELECT COUNT(*) FROM users u WHERE u.tenant_id = t.id) AS member_count,
        (SELECT COUNT(*) FROM tickets k WHERE k.tenant_id = t.id) AS ticket_count,
        (SELECT COUNT(*) FROM tickets k WHERE k.tenant_id = t.id AND k.status != 'closed') AS open_count,
        (SELECT COUNT(*) FROM tickets k WHERE k.tenant_id = t.id AND k.status != 'closed'
          AND k.sla_due_at IS NOT NULL AND k.sla_due_at < ?) AS overdue_count
        FROM tenants t ORDER BY t.id`).all(nowIso());
      return send(res, 200, tenants.map(r => ({
        id: r.id, name: r.name, slug: r.slug, plan: r.plan,
        memberCount: Number(r.member_count), ticketCount: Number(r.ticket_count),
        openCount: Number(r.open_count), overdueCount: Number(r.overdue_count)
      })));
    }

    return send(res, 404, { error: '接口不存在' });
  }

  if (method === 'GET' && fs.existsSync(path.join(CLIENT_DIR, 'index.html'))) {
    const file = p === '/' ? '/index.html' : p;
    const target = path.join(CLIENT_DIR, path.normalize(file).replace(/^([/\\])+/, ''));
    if (target.startsWith(CLIENT_DIR) && fs.existsSync(target) && fs.statSync(target).isFile()) {
      const ext = path.extname(target);
      const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' }[ext] || 'application/octet-stream';
      // index.html 不缓存，保证重新构建后浏览器立刻拿到新的资源引用；带 hash 的 js/css 可长期缓存
      const cache = ext === '.html' ? 'no-cache, must-revalidate' : 'public, max-age=31536000, immutable';
      res.writeHead(200, { 'Content-Type': `${mime}; charset=utf-8`, 'Cache-Control': cache });
      return res.end(fs.readFileSync(target));
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache, must-revalidate' });
    return res.end(fs.readFileSync(path.join(CLIENT_DIR, 'index.html')));
  }

  send(res, 404, { error: 'Not found' });
}

http.createServer((req, res) => {
  handle(req, res).catch(err => {
    if (err instanceof BodyError) {
      if (!res.headersSent) send(res, err.status, { error: err.message });
      return;
    }
    console.error(err);
    if (!res.headersSent) send(res, 500, { error: '服务器内部错误' });
  });
}).listen(PORT, () => {
  console.log(`Ticket API running at http://localhost:${PORT}`);
});
