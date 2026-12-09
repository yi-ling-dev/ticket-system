const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'tickets.db'));

db.exec(`
CREATE TABLE IF NOT EXISTS tenants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  plan TEXT NOT NULL DEFAULT 'starter',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'general',
  priority TEXT NOT NULL DEFAULT 'normal',
  status TEXT NOT NULL DEFAULT 'new',
  creator_id INTEGER NOT NULL,
  assignee_id INTEGER,
  customer_id INTEGER,
  sla_due_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ticket_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL,
  ticket_id INTEGER NOT NULL,
  author_id INTEGER NOT NULL,
  content TEXT NOT NULL,
  is_internal INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ticket_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL,
  ticket_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  detail TEXT,
  actor_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS kb_articles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  status TEXT NOT NULL DEFAULT 'published',
  author_id INTEGER NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  company TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sla_policies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL,
  priority TEXT NOT NULL,
  response_hours INTEGER NOT NULL,
  resolve_hours INTEGER NOT NULL,
  UNIQUE(tenant_id, priority)
);
`);

// 历史工单按「创建人邮箱 = 客户邮箱」回填关联
function linkTicketsToCustomers() {
  db.prepare(`UPDATE tickets SET customer_id = (
      SELECT c.id FROM customers c
      JOIN users u ON u.email = c.email
      WHERE u.id = tickets.creator_id AND c.tenant_id = tickets.tenant_id
    ) WHERE customer_id IS NULL`).run();
  // 内部员工提交的工单在客户表里没有对应记录，关联不上属于正常情况
  const linked = Number(db.prepare('SELECT COUNT(*) n FROM tickets WHERE customer_id IS NOT NULL').get().n);
  const total = Number(db.prepare('SELECT COUNT(*) n FROM tickets').get().n);
  console.log(`[migrate] 工单关联客户：${linked}/${total}（其余为内部员工提交，客户表中无对应记录）`);
}

// 迁移：CREATE TABLE IF NOT EXISTS 不会给已存在的表补列，因此单独处理
function migrate() {
  const cols = db.prepare('PRAGMA table_info(tickets)').all().map(c => c.name);
  if (!cols.includes('customer_id')) {
    db.exec('ALTER TABLE tickets ADD COLUMN customer_id INTEGER');
    console.log('[migrate] tickets.customer_id 已添加');
  }

  // 每个租户都要有四档 SLA 策略：缺失会导致建单时算不出截止时间，也会让设置页出现空输入框
  const DEFAULT_SLA = { urgent: [1, 2], high: [2, 8], normal: [8, 24], low: [24, 72] };
  const insSla = db.prepare('INSERT OR IGNORE INTO sla_policies (tenant_id, priority, response_hours, resolve_hours) VALUES (?, ?, ?, ?)');
  let slaAdded = 0;
  for (const t of db.prepare('SELECT id FROM tenants').all()) {
    for (const [p, [rh, sh]] of Object.entries(DEFAULT_SLA)) {
      slaAdded += Number(insSla.run(t.id, p, rh, sh).changes);
    }
  }
  // 清理历史脏数据：时限必须是不小于 1 的整数，且响应时限不大于解决时限
  const fixedSla = db.prepare(`UPDATE sla_policies SET
      response_hours = MAX(1, MIN(response_hours, resolve_hours)),
      resolve_hours = MAX(1, resolve_hours)
    WHERE response_hours < 1 OR resolve_hours < 1 OR response_hours > resolve_hours`).run();
  if (slaAdded) console.log(`[migrate] 补齐 SLA 策略：${slaAdded} 条`);
  if (fixedSla.changes) console.log(`[migrate] 修正非法 SLA 时限：${fixedSla.changes} 条`);

  linkTicketsToCustomers();

  // 清理悬空引用：历史上手工删过客户，工单 customer_id 仍指向已不存在的记录
  const dangling = db.prepare(`UPDATE tickets SET customer_id = NULL
    WHERE customer_id IS NOT NULL
      AND customer_id NOT IN (SELECT id FROM customers)`).run();
  if (dangling.changes) console.log(`[migrate] 清理悬空客户引用：${dangling.changes} 条工单`);

  // 唯一索引要求同租户内邮箱不重复，先清理历史重复数据（保留最早的一条）
  const dupes = db.prepare(`SELECT tenant_id, email, MIN(id) keep_id, COUNT(*) n
    FROM customers GROUP BY tenant_id, email HAVING n > 1`).all();
  for (const d of dupes) {
    const removed = db.prepare('DELETE FROM customers WHERE tenant_id = ? AND email = ? AND id != ?')
      .run(d.tenant_id, d.email, d.keep_id);
    // 被删除客户名下的工单改挂到保留的那条
    db.prepare('UPDATE tickets SET customer_id = ? WHERE tenant_id = ? AND customer_id NOT IN (SELECT id FROM customers WHERE tenant_id = ?)')
      .run(d.keep_id, d.tenant_id, d.tenant_id);
    console.log(`[migrate] 清理重复客户 ${d.email}（${removed.changes} 条）`);
  }

  normalizeTimestamps();

  // 索引放在迁移之后创建：旧库的 tickets 表可能还没有 customer_id 列
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_tickets_tenant_status ON tickets(tenant_id, status);
    CREATE INDEX IF NOT EXISTS idx_tickets_tenant_updated ON tickets(tenant_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_tickets_tenant_assignee ON tickets(tenant_id, assignee_id);
    CREATE INDEX IF NOT EXISTS idx_tickets_tenant_creator ON tickets(tenant_id, creator_id);
    CREATE INDEX IF NOT EXISTS idx_tickets_tenant_customer ON tickets(tenant_id, customer_id);
    CREATE INDEX IF NOT EXISTS idx_tickets_overdue ON tickets(tenant_id, status, sla_due_at);
    CREATE INDEX IF NOT EXISTS idx_comments_ticket ON ticket_comments(tenant_id, ticket_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_events_ticket ON ticket_events(tenant_id, ticket_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_kb_tenant ON kb_articles(tenant_id, category);
    CREATE INDEX IF NOT EXISTS idx_customers_tenant ON customers(tenant_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_tenant_email ON customers(tenant_id, email);
  `);
}

// 全库时间戳统一为 ISO 8601（YYYY-MM-DDTHH:MM:SS.sssZ，固定 24 字符）。
// 历史原因：表默认值 datetime('now') 写入 19 字符的空格格式，而 JS 用 toISOString() 写入 24 字符的 ISO 格式。
// 两种格式混在一起做字符串比较时 'T'(0x54) > ' '(0x20)，会让排序、超时判定、SLA 达成率全部出错；
// 长度不同（19 vs 24）也会让字典序与时间序不一致。统一成等长 ISO 后，字典序即时间序。
const TIME_COLUMNS = [
  ['tenants', 'created_at'], ['users', 'created_at'],
  ['tickets', 'created_at'], ['tickets', 'updated_at'], ['tickets', 'sla_due_at'],
  ['ticket_comments', 'created_at'], ['ticket_events', 'created_at'],
  ['kb_articles', 'created_at'], ['kb_articles', 'updated_at'],
  ['customers', 'created_at'],
];

function normalizeTimestamps() {
  let total = 0;
  for (const [table, col] of TIME_COLUMNS) {
    const info = db.prepare(`UPDATE ${table} SET ${col} = CASE
        WHEN length(${col}) = 19 THEN substr(${col}, 1, 10) || 'T' || substr(${col}, 12, 8) || '.000Z'
        WHEN length(${col}) = 20 THEN substr(${col}, 1, 19) || '.000Z'
        ELSE ${col}
      END
      WHERE ${col} IS NOT NULL AND length(${col}) IN (19, 20)`).run();
    total += Number(info.changes);
  }
  if (total) console.log(`[migrate] 时间戳已统一为 ISO 8601：${total} 处`);
}

migrate();

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  try {
    const [salt, hash] = stored.split(':');
    const computed = crypto.scryptSync(password, salt, 64).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(computed, 'hex'));
  } catch {
    return false;
  }
}

function seed() {
  const count = Number(db.prepare('SELECT COUNT(*) AS n FROM tenants').get().n);
  if (count > 0) return false;

  const now = new Date().toISOString();
  const insertTenant = db.prepare('INSERT INTO tenants (name, slug, plan, created_at) VALUES (?, ?, ?, ?)');
  const t1 = Number(insertTenant.run('Acme 科技', 'acme', 'pro', now).lastInsertRowid);
  const t2 = Number(insertTenant.run('BlueCorp', 'bluecorp', 'starter', now).lastInsertRowid);

  const pw = hashPassword('123456');
  const insertUser = db.prepare('INSERT INTO users (tenant_id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  insertUser.run(null, 'admin@platform.com', '平台管理员', pw, 'platform_admin', now);
  const u1 = Number(insertUser.run(t1, 'admin@acme.com', '张管理', pw, 'tenant_admin', now).lastInsertRowid);
  const u2 = Number(insertUser.run(t1, 'agent@acme.com', '李客服', pw, 'agent', now).lastInsertRowid);
  const u3 = Number(insertUser.run(t1, 'user@acme.com', '王用户', pw, 'user', now).lastInsertRowid);
  insertUser.run(t2, 'admin@bluecorp.com', '赵管理', pw, 'tenant_admin', now);
  const u5 = Number(insertUser.run(t2, 'agent@bluecorp.com', '钱客服', pw, 'agent', now).lastInsertRowid);

  const insertTicket = db.prepare(`INSERT INTO tickets
    (tenant_id, title, description, category, priority, status, creator_id, assignee_id, sla_due_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insertEvent = db.prepare('INSERT INTO ticket_events (tenant_id, ticket_id, action, detail, actor_id, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  const insertComment = db.prepare('INSERT INTO ticket_comments (tenant_id, ticket_id, author_id, content, is_internal, created_at) VALUES (?, ?, ?, ?, ?, ?)');

  function addTicket(tenant, title, desc, category, priority, status, creator, assignee, hours, createdHoursAgo) {
    const created = new Date(Date.now() - createdHoursAgo * 3600 * 1000).toISOString();
    const due = new Date(Date.now() + hours * 3600 * 1000).toISOString();
    const id = Number(insertTicket.run(tenant, title, desc, category, priority, status, creator, assignee, due, created, created).lastInsertRowid);
    insertEvent.run(tenant, id, 'created', '工单创建', creator, created);
    return id;
  }

  const a1 = addTicket(t1, '无法登录后台系统', '输入正确密码后提示验证码错误，已尝试多次。', 'account', 'high', 'in_progress', u3, u2, 8, 5);
  addTicket(t1, '发票开具申请', '需要开具上个月的增值税专用发票，请协助处理。', 'billing', 'normal', 'new', u3, null, 24, 2);
  const a3 = addTicket(t1, 'API 接口返回 500', '调用 /api/orders 接口偶发 500 错误，附日志。', 'technical', 'urgent', 'pending', u1, u2, 2, 1);
  addTicket(t1, '功能建议：批量导出', '希望能批量导出工单数据为 Excel。', 'feature', 'low', 'closed', u3, u2, 72, 48);
  const b1 = addTicket(t2, '账单金额不一致', '本月账单金额与合同不符，请核对。', 'billing', 'high', 'unassigned', u5, null, 8, 3);
  addTicket(t2, '如何重置密码？', '忘记密码，请问如何重置？', 'account', 'low', 'closed', u5, u5, 72, 24);

  insertComment.run(t1, a1, u2, '您好，我们已定位到验证码服务的问题，正在修复中，预计 1 小时内恢复。', 0, now);
  insertComment.run(t1, a1, u2, '内部备注：验证码服务 Redis 连接池耗尽，已扩容。', 1, now);
  insertComment.run(t1, a3, u2, '已定位为数据库连接池问题，已回滚最近一次配置变更，请确认。', 0, now);
  insertComment.run(t2, b1, u5, '内部备注：需要财务确认合同条款。', 1, now);

  const insertKb = db.prepare(`INSERT INTO kb_articles (tenant_id, title, content, category, status, author_id, views, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const kbData = [
    ['如何重置账号密码？', '进入登录页点击「忘记密码」，输入注册邮箱后系统会发送重置链接，链接有效期 30 分钟。若未收到邮件请检查垃圾箱。', 'account', 'published', u2, 342],
    ['发票开具流程说明', '提交工单时选择「账单」分类并注明发票类型（普票/专票）、抬头与税号。财务会在 3 个工作日内开具并发送至邮箱。', 'billing', 'published', u1, 218],
    ['API 返回 500 错误排查步骤', '1. 检查请求头是否携带有效 Token；2. 确认接口路径与版本号；3. 查看响应体中的 error 字段；4. 若持续出现请附上 request_id 提交工单。', 'technical', 'published', u2, 576],
    ['数据导出功能使用指南', '在工单列表页勾选需要导出的工单，点击右上角「导出」即可生成 CSV 文件。单次最多导出 1000 条。', 'feature', 'draft', u2, 12]
  ];
  kbData.forEach(([title, content, cat, status, author, views], i) => {
    const t = new Date(Date.now() - (i + 1) * 86400000 * 3).toISOString();
    insertKb.run(t1, title, content, cat, status, author, views, t, t);
  });
  insertKb.run(t2, '账单金额核对指引', '请提供合同编号与账单月份，财务会在 2 个工作日内核对并回复。', 'billing', 'published', u5, 45, now, now);

  const insertCustomer = db.prepare(`INSERT INTO customers (tenant_id, name, email, company, phone, created_at) VALUES (?, ?, ?, ?, ?, ?)`);
  const custData = [
    [t1, '王用户', 'user@acme.com', 'Acme 科技', '138-0000-1234'],
    [t1, '李采购', 'purchase@partner.cn', '合作伙伴有限公司', '139-0000-5678'],
    [t1, '陈运维', 'ops@client.io', '客户科技', '137-0000-9012'],
    [t2, '孙用户', 'user@bluecorp.com', 'BlueCorp', '136-0000-3456']
  ];
  custData.forEach(([tenant, name, email, company, phone], i) => {
    insertCustomer.run(tenant, name, email, company, phone, new Date(Date.now() - (i + 2) * 86400000 * 5).toISOString());
  });

  const insertSla = db.prepare('INSERT INTO sla_policies (tenant_id, priority, response_hours, resolve_hours) VALUES (?, ?, ?, ?)');
  [['urgent', 1, 2], ['high', 2, 8], ['normal', 8, 24], ['low', 24, 72]].forEach(([p, r, s]) => {
    insertSla.run(t1, p, r, s);
    insertSla.run(t2, p, r, s);
  });
  return true;
}

const seeded = seed();
// 种子数据里客户晚于工单插入，只有新库才需要再回填一次关联
if (seeded) linkTicketsToCustomers();

module.exports = { db, hashPassword, verifyPassword };
