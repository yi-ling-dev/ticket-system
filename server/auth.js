const crypto = require('node:crypto');

// 密钥必须来自环境变量。缺失时随机生成一个进程级密钥并告警：
// 绝不使用仓库里可见的固定默认值，否则任何人都能伪造任意身份的令牌。
let SECRET = process.env.JWT_SECRET;
if (!SECRET) {
  SECRET = crypto.randomBytes(32).toString('hex');
  console.warn('[warn] 未设置 JWT_SECRET，已随机生成进程级密钥。服务重启后所有登录状态会失效，生产环境请务必配置。');
}
if (SECRET.length < 16) {
  console.warn('[warn] JWT_SECRET 长度不足 16 位，建议使用至少 32 位的随机字符串。');
}

function b64url(input) {
  return Buffer.from(input).toString('base64url');
}

function sign(payload, expiresIn = 7 * 24 * 3600) {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const exp = Math.floor(Date.now() / 1000) + expiresIn;
  const body = b64url(JSON.stringify({ ...payload, exp }));
  const sig = crypto.createHmac('sha256', SECRET).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

function verify(token) {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = crypto.createHmac('sha256', SECRET).update(`${header}.${body}`).digest('base64url');
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

module.exports = { sign, verify };
