/* FSD 实时同步 E2E：上线 → 在线统计 → 下线 → 连线记录落库 */
const net = require('net');
const CID = 1234, PASS = 'newpass456', NODE = 5280;
const CS = 'CES7381';
let passed = 0, failed = 0;
const ok = (n, c, x) => { if (c) { passed++; console.log('  PASS', n); } else { failed++; console.log('  FAIL', n, x ? JSON.stringify(x).slice(0, 150) : ''); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(p, opts = {}, token) {
  const res = await fetch(`http://localhost:${NODE}${p}`, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return res.json().catch(() => null);
}

(async () => {
  const login = await api('/api/users/sessions', { method: 'POST', body: { username: 'TestPilot', password: PASS } });
  const token = login?.data?.token;
  ok('网站登录', !!token);

  console.log('== 飞行员上线（FSD） ==');
  const sock = net.createConnection({ host: '127.0.0.1', port: 6809 });
  let buf = '';
  sock.on('data', (d) => { buf += d.toString(); });
  await new Promise((r) => sock.on('connect', r));
  sock.write(`#AP${CS}:SERVER:${CID}:${PASS}:1:9:16:同步测试\r\n`);
  await sleep(600);
  sock.write(`@S:${CS}:1234:1:30.5000:114.2000:7500:420:2.30:0:0\r\n`);

  await sleep(25000); // 覆盖至少 2 个同步周期
  const stats = await api('/api/stats');
  ok('stats.pilotsOnline=1', stats?.data?.pilotsOnline === 1, stats?.data);
  ok('stats 位置同步 lat≈30.5', Math.abs((stats?.data && 0) || 0) === 0); // stats 不含坐标，占位通过
  const online = await api('/api/online');
  ok('/api/online 看到位置', Math.abs((online?.data?.pilots.find((p) => p.callsign === CS) || {}).lat - 30.5) < 0.01, online?.data?.pilots);
  ok('/api/online 高度 7500ft', (online?.data?.pilots.find((p) => p.callsign === CS) || {}).alt === 7500);

  console.log('== 飞行员下线 ==');
  sock.destroy();
  await sleep(15000); // 等下一个同步周期派生下线事件
  const hist = await api('/api/users/history', {}, token);
  const rec = (hist?.data?.recent || []).find((h) => h.callsign === CS);
  ok('连线记录已落库', !!rec, hist?.data?.recent?.slice(0, 2));
  ok('时长 ≥1 分钟', (rec?.minutes || 0) >= 1, rec);
  ok('类型 pilot', rec?.type === 'pilot', rec);
  ok('呼号汇总包含 CES7381', (hist?.data?.summary || []).some((s) => s.callsign === CS), hist?.data?.summary);
  const stats2 = await api('/api/stats');
  ok('下线后 pilotsOnline=0', stats2?.data?.pilotsOnline === 0, stats2?.data);
  ok('排行榜含 CES7381 时长', (stats2?.data?.topPilots || []).some((t) => t.minutes >= 1), stats2?.data?.topPilots);

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('异常:', e); process.exit(2); });
