/* STS 封禁链路验证：网站登入拒绝 / 会话失效 / FSD 拒绝连接 */
const net = require('net');
const fs = require('fs');
const CID = 1234, PASS = 'newpass456', BASE = 'http://localhost:5280';
const USERS = 'D:/Other/create/Flycleard平台开发/fsd/pilot/server/data/users.json';
let passed = 0, failed = 0;
const ok = (n, c, x) => { if (c) { passed++; console.log('  PASS', n); } else { failed++; console.log('  FAIL', n, x ? JSON.stringify(x).slice(0, 150) : ''); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function setRating(cid, rating) {
  const u = JSON.parse(fs.readFileSync(USERS, 'utf8'));
  const t = u.find((x) => x.cid === cid)
  t.rating = rating
  fs.writeFileSync(USERS, JSON.stringify(u, null, 2))
}

async function api(p, opts = {}) {
  const res = await fetch(BASE + p, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  })
  const text = await res.text()
  let body = null
  try { body = JSON.parse(text) } catch { body = { raw: text.slice(0, 80) } }
  return { status: res.status, body }
}

(async () => {
  const orig = JSON.parse(fs.readFileSync(USERS, 'utf8')).find((x) => x.cid === CID).rating
  console.log('== 1. 正常账号：登入 + FSD 连接 ==');
  const before = await api('/api/users/sessions', { method: 'POST', body: { username: 'TestPilot', password: PASS } });
  ok('正常登入成功', before.status === 200, before.body);
  const token = before.body?.data?.token;

  console.log('== 2. 设为 STS(-1) 后 ==');
  setRating(CID, -1);
  const login = await api('/api/users/sessions', { method: 'POST', body: { username: 'TestPilot', password: PASS } });
  ok('登入被拒 ACCOUNT_BANNED', login.status === 403 && login.body?.status === 'ACCOUNT_BANNED', login.body);
  const me = await api('/api/me', { token });
  ok('已有会话立即失效（强制退出）', me.status === 401, me.body);

  const sock = net.createConnection({ host: '127.0.0.1', port: 6809 });
  let lines = []
  let buf = ''
  sock.on('data', (d) => { buf += d.toString(); let i; while ((i = buf.indexOf('\r\n')) !== -1) { lines.push(buf.slice(0, i)); buf = buf.slice(i + 2) } })
  let closed = false
  sock.on('close', () => { closed = true })
  await new Promise((r) => sock.on('connect', r))
  sock.write(`#APCES1860:SERVER:${CID}:${PASS}:1:9:16:SCHINA\r\n`)
  await sleep(900)
  ok('FSD 拒绝封禁账号', lines.some((l) => l.startsWith('$ER') && l.includes('封禁')), lines.join('|'))
  ok('FSD 连接被断开', closed)
  sock.destroy()

  console.log('== 3. 恢复权限 ==');
  setRating(CID, orig);
  const after = await api('/api/users/sessions', { method: 'POST', body: { username: 'TestPilot', password: PASS } });
  ok('恢复后可正常登入', after.status === 200, after.body);

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('异常:', e); process.exit(2); });
