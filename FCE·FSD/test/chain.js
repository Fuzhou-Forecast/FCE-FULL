/* 全链路测试：FSD 客户端 → 网站后端接口（在线列表/踢出/消息） */
const net = require('net');
const fs = require('fs');

const SERVER_JS = 'D:/Other/create/Flycleard平台开发/fsd/pilot/server/server.js';
const FSD_PORT = 6809, NODE_PORT = 5280;
const CID = 1234, PASS = 'newpass456';

let passed = 0, failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  PASS ' + name); }
  else { failed++; console.log('  FAIL ' + name + (extra ? ' | ' + JSON.stringify(extra).slice(0, 200) : '')); }
}

/* 登录网站拿 token（TestPilot 是管理员 adminPerms=255） */
async function api(pathname, opts = {}, token) {
  const res = await fetch(`http://localhost:${NODE_PORT}${pathname}`, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

function mkFsdClient() {
  const c = { lines: [] };
  let buf = '';
  c.sock = net.createConnection({ host: '127.0.0.1', port: FSD_PORT }, () => {});
  c.sock.on('data', (d) => {
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\r\n')) !== -1) { c.lines.push(buf.slice(0, i)); buf = buf.slice(i + 2); }
  });
  c.send = (s) => c.sock.write(s + '\r\n');
  c.closed = false;
  c.sock.on('close', () => { c.closed = true; });
  return c;
}

(async () => {
  console.log('== 1. 网站登录 ==');
  const login = await api('/api/users/sessions', { method: 'POST', body: { username: 'TestPilot', password: PASS } });
  const token = login.body?.data?.token;
  ok('TestPilot 登录成功', !!token, login.body);

  console.log('== 2. FSD 无客户端时网站在线数据 ==');
  const empty = await api('/api/online');
  ok('/api/online 200', empty.status === 200, empty.body);
  ok('未接入/空态正常', Array.isArray(empty.body?.data?.pilots) && empty.body.data.pilots.length === 0);

  console.log('== 3. FSD 客户端上线 → 网站可见 ==');
  const atc = mkFsdClient();
  atc.send(`#AAZSPH_TWR:SERVER:全链路管制:${CID}:${PASS}:1:9:SWIFT:0:31.20:121.30`);
  await new Promise((r) => setTimeout(r, 600));
  const pilot = mkFsdClient();
  pilot.send(`#APCCA987:SERVER:${CID}:${PASS}:1:9:16:全链路飞行员`);
  await new Promise((r) => setTimeout(r, 600));
  pilot.send('@S:CCA987:2000:1:40.0799:116.6031:8000:400:2.30:0:0');
  await new Promise((r) => setTimeout(r, 400));

  const online = await api('/api/online');
  const d = online.body?.data || {};
  ok('网站看到 ATC ZSPH_TWR', (d.atc || []).some((a) => a.callsign === 'ZSPH_TWR'), d);
  ok('网站看到 pilot CCA987', (d.pilots || []).some((p) => p.callsign === 'CCA987'));
  ok('pilot 坐标 40.0799', Math.abs((d.pilots.find((p) => p.callsign === 'CCA987') || {}).lat - 40.0799) < 0.01, d.pilots);

  console.log('== 4. 管理后台在线管理 ==');
  const admin = await api('/api/admin/online', {}, token);
  ok('/api/admin/online linked=true', admin.body?.data?.linked === true, admin.body);
  ok('含 pilot CCA987', (admin.body?.data?.pilots || []).some((p) => p.callsign === 'CCA987'));

  console.log('== 5. 网站发起踢出 → FSD 断开 ==');
  const kill = await api('/api/admin/clients/CCA987/kill', { method: 'POST', body: { reason: '全链路测试踢出' } }, token);
  ok('/kill 返回 SUCCESS', kill.body?.status === 'SUCCESS', kill.body);
  await new Promise((r) => setTimeout(r, 800));
  ok('pilot 连接被 FSD 断开', pilot.closed);
  const gotKill = pilot.lines.some((l) => l.startsWith('$!!') && l.includes('全链路测试踢出'));
  ok('pilot 收到 $!! 原因文本', gotKill);

  console.log('== 6. 网站发起消息 → FSD 转发 ==');
  atc.lines.length = 0;
  const msg = await api('/api/admin/clients/ZSPH_TWR/message', { method: 'POST', body: { text: '网站转发的管理消息' } }, token);
  ok('/message 返回 SUCCESS', msg.body?.status === 'SUCCESS', msg.body);
  await new Promise((r) => setTimeout(r, 600));
  ok('ATC 收到 (CID) 私信', atc.lines.some((l) => l.startsWith('#TM(1234):') && l.includes('网站转发的管理消息')), atc.lines.slice(-3));

  console.log('== 7. /api/stats 在线数 ==');
  const stats = await api('/api/stats');
  ok('atcOnline=1（pilot 已被踢）', stats.body?.data?.atcOnline === 1, stats.body?.data);

  atc.sock.destroy();
  console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('异常:', e); process.exit(2); });
