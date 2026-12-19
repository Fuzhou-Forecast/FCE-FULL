/* 生产环境全链路验证：本机 → <FSD_HOST>:6809 FSD 上线 → 网站同步（用环境变量 FSD_HOST / SITE_URL 指定） */
const net = require('net');
const CS = process.argv[2] || 'CES7381';
const MODE = process.argv[3] || 'up'; // up=上线保持 40s 后断开；check=只查网站
const CID = 1234, PASS = 'newpass456';

async function api(p, opts = {}, token) {
  const res = await fetch(`${process.env.SITE_URL || 'http://127.0.0.1:5280'}${p}`, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return res.json().catch(() => null);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  if (MODE === 'check') {
    const online = await api('/api/online');
    console.log('在线:', JSON.stringify({ pilots: online?.data?.pilots?.map((p) => p.callsign), atc: online?.data?.atc?.map((a) => a.callsign) }));
    const login = await api('/api/users/sessions', { method: 'POST', body: { username: 'TestPilot', password: PASS } });
    const hist = await api('/api/users/history', {}, login?.data?.token);
    console.log('最近连线记录:', JSON.stringify((hist?.data?.recent || []).slice(0, 3).map((h) => ({ cs: h.callsign, min: h.minutes, type: h.type }))));
    return;
  }
  const sock = net.createConnection({ host: process.env.FSD_HOST || '127.0.0.1', port: 6809 });
  sock.on('error', (e) => console.log('FSD 连接错误:', e.code));
  await new Promise((r) => sock.on('connect', r));
  console.log('FSD 已连接（生产）');
  sock.write(`#AP${CS}:SERVER:${CID}:${PASS}:1:9:16:生产验证\r\n`);
  await sleep(800);
  sock.write(`@S:${CS}:2200:1:31.2304:121.4737:28000:460:2.30:0:0\r\n`);
  console.log('已上线 CES7381 @ 上海，保持 45 秒…');
  await sleep(45000);
  sock.destroy();
  console.log('已断开');
})().catch((e) => { console.error('异常:', e.message); process.exit(1); });
