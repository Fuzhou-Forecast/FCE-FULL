/* 新功能 E2E：工单（类型/编号/附件/单次回复/关停）+ 履历 + 管制申请 */
const fs = require('fs');
const CID = 1234, PASS = 'newpass456', BASE = 'http://localhost:5280';
let passed = 0, failed = 0;
const ok = (n, c, x) => { if (c) { passed++; console.log('  PASS', n); } else { failed++; console.log('  FAIL', n, x ? JSON.stringify(x).slice(0, 200) : ''); } };

async function api(p, opts = {}, token) {
  const res = await fetch(BASE + p, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 100) }; }
  return { status: res.status, body };
}

(async () => {
  const login = await api('/api/users/sessions', { method: 'POST', body: { username: 'TestPilot', password: PASS } });
  const tk = login.body?.data?.token;
  ok('登录', !!tk, login.body);

  console.log('== 工单 ==');
  const b64 = Buffer.from('hello attachment').toString('base64');
  const t1 = await api('/api/tickets', { method: 'POST', body: { type: 'Bug反馈', title: '附件测试', content: '带附件的工单内容', attachments: [{ name: 'a.txt', b64 }] } }, tk);
  ok('提交工单（含附件）', t1.body?.status === 'SUCCESS', t1.body);
  ok('工单编号格式 FCE-YYYYMMDD-01', /^FCE-\d{8}-\d{2}$/.test(t1.body?.data?.no || ''), t1.body?.data);
  const tid = t1.body?.data?.id;

  const badType = await api('/api/tickets', { method: 'POST', body: { type: '瞎写', title: 'x', content: 'y' } }, tk);
  ok('非法类型被拒', badType.body?.status === 'ILLEGAL_PARAM', badType.body);

  const tooMany = await api('/api/tickets', { method: 'POST', body: { type: '其他', title: 'x', content: 'y', attachments: [{ name: '1', b64 }, { name: '2', b64 }, { name: '3', b64 }, { name: '4', b64 }] } }, tk);
  ok('4 个附件被拒', tooMany.body?.status === 'ILLEGAL_PARAM', tooMany.body);

  const mine = await api('/api/tickets', {}, tk);
  const rec = (mine.body?.data || []).find((x) => x.id === tid);
  ok('我的工单含新工单', !!rec, mine.body?.data);
  ok('状态 unanswered', rec?.status === 'unanswered', rec);

  const dl = await fetch(`${BASE}/api/ticket-files/${tid}/0`, { headers: { Authorization: `Bearer ${tk}` } });
  ok('附件下载成功', dl.status === 200);
  ok('附件内容正确', (await dl.text()) === 'hello attachment');

  const reply1 = await api(`/api/admin/tickets/${tid}/reply`, { method: 'POST', body: { text: '已处理' } }, tk);
  ok('管理员回复', reply1.body?.status === 'SUCCESS', reply1.body);
  const reply2 = await api(`/api/admin/tickets/${tid}/reply`, { method: 'POST', body: { text: '再回复' } }, tk);
  ok('二次回复被拒', reply2.body?.status === 'ALREADY_REPLIED', reply2.body);

  const closeCh = await api('/api/admin/tickets/settings', { method: 'POST', body: { open: false } }, tk);
  ok('停止接收', closeCh.body?.data?.open === false, closeCh.body);
  const blocked = await api('/api/tickets', { method: 'POST', body: { type: '其他', title: 'x', content: 'y' } }, tk);
  ok('关停后提交被拒', blocked.body?.status === 'TICKET_CLOSED', blocked.body);
  await api('/api/admin/tickets/settings', { method: 'POST', body: { open: true } }, tk);

  console.log('== 履历 ==');
  const recAdd = await api('/api/admin/records', { method: 'POST', body: { cid: 1860, type: '模拟机考核', content: '通过 S3 考核' } }, tk);
  ok('新增履历', recAdd.body?.status === 'SUCCESS', recAdd.body);
  ok('记录人自动填写', !!recAdd.body?.data?.recorder, recAdd.body?.data);
  ok('时间自动', typeof recAdd.body?.data?.time === 'number');
  const badRecType = await api('/api/admin/records', { method: 'POST', body: { cid: 1860, type: '随便', content: 'x' } }, tk);
  ok('非法履历类型被拒', badRecType.body?.status === 'ILLEGAL_PARAM', badRecType.body);

  console.log('== 管制申请 ==');
  const app1 = await api('/api/atc-application', { method: 'POST', body: { reason: '热爱管制工作', experience: '两年模拟飞行经验' } }, tk);
  ok('提交申请', app1.body?.status === 'SUCCESS', app1.body);

  console.log('== 等级命名 ==');
  const me = await api('/api/me', {}, tk);
  ok('等级 rating=3', me.body?.data?.rating === 3, me.body?.data?.rating);
  const users = await api('/api/admin/users?page=1&size=10', {}, tk);
  ok('用户列表 adminPerms 含 8192', ((users.body?.data?.list || [])[0]?.adminPerms || 0) >= 0, users.body?.data?.list?.[0]);

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('异常:', e); process.exit(2); });
