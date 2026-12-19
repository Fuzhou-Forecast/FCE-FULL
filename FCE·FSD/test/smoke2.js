/* 全功能冒烟：$FP 同步 / 报名 / adminperms / 管制室人数 */
const net = require('net');
const CID = 1234, PASS = 'newpass456';
let passed = 0, failed = 0;
const ok = (n, c, x) => { if (c) { passed++; console.log('  PASS', n); } else { failed++; console.log('  FAIL', n, x ? JSON.stringify(x).slice(0, 180) : ''); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(p, opts = {}, token) {
  const res = await fetch(`http://localhost:5280${p}`, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return res.json().catch(() => null);
}

(async () => {
  const login = await api('/api/users/sessions', { method: 'POST', body: { username: 'TestPilot', password: PASS } });
  const tk = login?.data?.token;
  ok('登录', !!tk);
  const me = await api('/api/me', {}, tk);
  ok('平台 ID = 1', me?.data?.platformId === 1, me?.data);

  console.log('== FSD 客户端 + 飞行计划 ==');
  const sock = net.createConnection({ host: '127.0.0.1', port: 6809 });
  await new Promise((r) => sock.on('connect', r));
  sock.write(`#APCES7381:SERVER:${CID}:${PASS}:1:9:16:冒烟测试\r\n`);
  await sleep(500);
  // $FP: [0]cs [1]SERVER [2]I [3]H/A320/L [4]474 [5]ZSFZ [6]1115 [7] [8]FL371? — 按注释: data[4]=机型 data[6]=起飞 data[10]=目的地 data[17]=航路
  sock.write(`$FPCES7381:SERVER:I:H/A320/L:474:ZSFZ:1115::3400:ZSWH::1:18::2:26:ZYCC:/V/:SEL/AHFL VENOS A588 W206\r\n`);
  await sleep(400);
  sock.write(`@S:CES7381:1234:1:26.0800:119.3000:34000:470:2.30:0:0\r\n`);
  await sleep(12000);
  const online = await api('/api/online');
  const p = (online?.data?.pilots || []).find((x) => x.callsign === 'CES7381');
  ok('在线列表含机型 A320', p?.aircraft === 'A320', p);
  ok('起飞机场 ZSFZ', p?.dep === 'ZSFZ', p);
  ok('目的地 ZSWH', p?.arr === 'ZSWH', p);

  console.log('== 断开 → 连线记录带航线 ==');
  sock.destroy();
  await sleep(12000);
  const hist = await api('/api/users/history', {}, tk);
  const rec = (hist?.data?.pilotRecent || []).find((h) => h.callsign === 'CES7381');
  ok('记录含 dep/arr', rec?.dep === 'ZSFZ' && rec?.arr === 'ZSWH', rec);
  ok('记录含机型', rec?.aircraft === 'A320', rec);
  ok('route 字段 "ZSFZ - ZSWH"', rec?.route === 'ZSFZ - ZSWH', rec);

  console.log('== 活动 + 报名 ==');
  const act = await api('/api/admin/activities', { method: 'POST', body: { date: '2026-12-20', time: '20:00', title: '冒烟活动', dep: 'ZSPH', arr: 'ZBAD', route: 'VENOS W12', distance: '800km', notams: '测试NOTAM' } }, tk);
  ok('活动创建', act?.status === 'SUCCESS', act);
  const su = await api(`/api/activities/${act?.data?.id}/signup`, { method: 'POST', body: { role: 'pilot', callsign: 'CES7381', aircraft: 'A320' } }, tk);
  ok('飞行员报名', su?.status === 'SUCCESS', su);
  const su2 = await api(`/api/activities/${act?.data?.id}/signup`, { method: 'POST', body: { role: 'pilot', callsign: 'CES7382', aircraft: 'B738' } }, tk);
  ok('重复报名被拒', su2?.status === 'ALREADY_SIGNED', su2);

  console.log('== 管理权限 ==');
  const st = await api('/api/stats');
  ok('管制室人数=1（S1+）', st?.data?.atcRoom === 1, st?.data);
  const users = await api('/api/admin/users?page=1&size=10', {}, tk);
  const target = (users?.data?.list || []).find((u) => u.cid === 1860);
  ok('列表含 adminPerms', typeof target?.adminPerms === 'number', target);
  const setPerm = await api(`/api/admin/users/1860/adminperms`, { method: 'PATCH', body: { perms: 8191 } }, tk);
  ok('adminperms 写入', setPerm?.status === 'SUCCESS', setPerm);
  const bad = await api(`/api/admin/users/1860/adminperms`, { method: 'PATCH', body: { perms: 999999 } }, tk);
  ok('越界 perms 被拒', bad?.status === 'ILLEGAL_PARAM', bad);

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('异常:', e); process.exit(2); });
