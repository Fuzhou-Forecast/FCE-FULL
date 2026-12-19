/* 新功能 E2E：活动模块恢复 + 状态/席位 + 标志位 + 取消申请 */
const CID = 1234, PASS = 'newpass456', BASE = 'http://localhost:5280';
let passed = 0, failed = 0;
const ok = (n, c, x) => { if (c) { passed++; console.log('  PASS', n); } else { failed++; console.log('  FAIL', n, x ? JSON.stringify(x).slice(0, 180) : ''); } };

async function api(p, opts = {}, token) {
  const res = await fetch(BASE + p, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 120) }; }
  return { status: res.status, body };
}

(async () => {
  const login = await api('/api/users/sessions', { method: 'POST', body: { username: 'TestPilot', password: PASS } });
  const tk = login.body?.data?.token;
  ok('登录', !!tk, login.body);

  console.log('== 活动模块（含恢复的创建接口） ==');
  const create = await api('/api/admin/activities', { method: 'POST', body: {
    date: '2026-12-01', time: '20:00', title: 'E2E 活动', dep: 'ZBAA', arr: 'ZSPD',
    route: 'A593', distance: '1100km', notams: 'N1',
    seats: [{ callsign: 'ZBAA_TWR', freq: '118.500', minRating: 3, programTower: true }],
  } }, tk);
  ok('发布活动成功', create.body?.status === 'SUCCESS', create.body);
  const actId = create.body?.data?.id;
  ok('默认状态报名中', create.body?.data?.status === '报名中', create.body?.data);
  ok('席位已写入', create.body?.data?.seats?.[0]?.callsign === 'ZBAA_TWR' && create.body?.data?.seats?.[0]?.programTower === true, create.body?.data?.seats);
  ok('发布者CID记录', create.body?.data?.publisherCid === 1234, create.body?.data?.publisherCid);

  const list = await api('/api/activities');
  ok('活动列表接口正常', (list.body?.data || []).some((a) => a.id === actId), list.body?.data?.length);

  const upd = await api(`/api/admin/activities/${actId}`, { method: 'PATCH', body: { status: '已开始', title: 'E2E 活动改' } }, tk);
  ok('编辑+改状态', upd.body?.data?.status === '已开始' && upd.body?.data?.title === 'E2E 活动改', upd.body);

  const upd2 = await api(`/api/admin/activities/${actId}`, { method: 'PATCH', body: { seats: [{ callsign: 'ZBAA_APP', freq: '120.300', minRating: 4, programTower: false }] } }, tk);
  ok('编辑席位', upd2.body?.data?.seats?.[0]?.callsign === 'ZBAA_APP' && upd2.body?.data?.seats?.[0]?.minRating === 4, upd2.body?.data?.seats);

  const signup = await api(`/api/activities/${actId}/signup`, { method: 'POST', body: { role: 'atc', callsign: 'ZBAA_APP', position: 'ZBAA_APP' } }, tk);
  ok('席位报名', signup.body?.status === 'SUCCESS', signup.body);

  console.log('== 飞控标志位 ==');
  const flags = await api('/api/admin/users/1860/flags', { method: 'PATCH', body: { solo: true, um: true, programTower: true } }, tk);
  ok('设置 solo/um/程序塔', flags.body?.data?.solo === true && flags.body?.data?.um === true && flags.body?.data?.programTower === true, flags.body);
  const me2 = await api('/api/admin/users?page=1&size=10', {}, tk);
  const u1860 = (me2.body?.data?.list || []).find((u) => u.cid === 1860);
  ok('列表带出标志位', u1860?.solo === true && u1860?.um === true, u1860);
  const reset = await api('/api/admin/users/1860/flags', { method: 'PATCH', body: { solo: false, um: false, programTower: false } }, tk);
  ok('复位标志位', reset.body?.data?.solo === false, reset.body);

  console.log('== 取消申请 ==');
  const app1 = await api('/api/atc-application', { method: 'POST', body: { reason: 'E2E理由', experience: '无' } }, tk);
  ok('提交申请', app1.body?.status === 'SUCCESS', app1.body);
  const cancel = await api('/api/my/atc-application/cancel', { method: 'POST' }, tk);
  ok('取消申请', cancel.body?.status === 'SUCCESS', cancel.body);
  const mine = await api('/api/my/atc-application', {}, tk);
  ok('状态 cancelled', mine.body?.data?.status === 'cancelled', mine.body?.data?.status);
  const cancel2 = await api('/api/my/atc-application/cancel', { method: 'POST' }, tk);
  ok('重复取消被拒', cancel2.body?.status === 'NO_PENDING', cancel2.body);

  // 清理
  await api(`/api/admin/activities/${actId}`, { method: 'DELETE' }, tk);

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('异常:', e); process.exit(2); });
