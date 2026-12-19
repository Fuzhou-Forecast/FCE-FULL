/* FSD 服务器模拟客户端 E2E 测试（swift 协议流） */
const net = require('net');
const http = require('http');

const HOST = '127.0.0.1', FSD_PORT = 6809, HTTP_PORT = 5281;
const SECRET = process.env.FSD_SECRET || 'change-me-to-a-long-random-string';
const CID = 1234, PASS = 'newpass456';

let passed = 0, failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (extra ? ' | ' + extra : '')); }
}

/* 建立一个客户端连接，收集收到的行 */
function mkClient(label) {
  const c = { label, lines: [], waiters: [], closed: false, sock: net.createConnection({ host: HOST, port: FSD_PORT }) };
  let buf = '';
  c.sock.on('data', (d) => {
    buf += d.toString('utf8');
    let idx;
    while ((idx = buf.indexOf('\r\n')) !== -1) {
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      c.lines.push(line);
      for (let i = c.waiters.length - 1; i >= 0; i--) {
        if (c.waiters[i].pred(line)) {
          c.waiters[i].resolve(line);
          c.waiters.splice(i, 1);
        }
      }
    }
  });
  c.sock.on('close', () => { c.closed = true; });
  c.send = (s) => c.sock.write(s + '\r\n');
  c.wait = (pred, ms = 6000) => new Promise((resolve) => {
    const found = c.lines.find(pred);
    if (found) return resolve(found);
    const w = { pred, resolve };
    c.waiters.push(w);
    setTimeout(() => {
      const i = c.waiters.indexOf(w);
      if (i !== -1) { c.waiters.splice(i, 1); resolve(null); }
    }, ms);
  });
  c.drain = () => { c.lines.length = 0; };
  return c;
}

function fsdHttp(path, body) {
  return new Promise((resolve) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request({ host: HOST, port: HTTP_PORT, path, method: data ? 'POST' : 'GET',
      headers: { 'X-FSD-Secret': SECRET, 'Content-Type': 'application/json', 'Content-Length': data ? Buffer.byteLength(data) : 0 } },
      (res) => { let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => resolve({ status: res.statusCode, body: b })); });
    req.on('error', () => resolve({ status: 0, body: '' }));
    if (data) req.write(data);
    req.end();
  });
}

(async () => {
  console.log('== 1. ATC 登录（错误密码应被拒绝） ==');
  const bad = mkClient('bad-atc');
  await new Promise((r) => bad.sock.on('connect', r));
  bad.send(`#AAZBAD_TWR:SERVER:错误测试:${CID}:wrongpass:3:9:SWIFT:0:31.1434:121.8052`);
  const badErr = await bad.wait((l) => l.startsWith('$ER') && l.includes('402'));
  ok('错误密码收到 $ER 402', !!badErr, bad.lines.join(' / '));
  bad.sock.destroy();

  console.log('== 2. ATC 登录（等级超出应被拒绝） ==');
  const hi = mkClient('hi-atc');
  await new Promise((r) => hi.sock.on('connect', r));
  hi.send(`#AAZBAA_APP:SERVER:超等级:${CID}:${PASS}:5:9:SWIFT:0:31.14:121.80`);
  const hiErr = await hi.wait((l) => l.startsWith('$ER') && l.includes('403'));
  ok('请求 S4（等级1=OBS）收到 $ER 403', !!hiErr, hi.lines.join(' / '));
  hi.sock.destroy();

  console.log('== 3. ATC 正常登录 + MOTD ==');
  const atc = mkClient('atc');
  await new Promise((r) => atc.sock.on('connect', r));
  atc.send(`#AAZBAA_TWR:SERVER:测试管制:${CID}:${PASS}:3:9:SWIFT:0:31.1434:121.8052`);
  const motd = await atc.wait((l) => l.startsWith('#TM') && l.includes('欢迎连接 Flycleard'));
  ok('收到 MOTD（#TM SERVER）', !!motd, atc.lines.join(' / '));

  console.log('== 4. Pilot 登录 ==');
  const pilot = mkClient('pilot');
  await new Promise((r) => pilot.sock.on('connect', r));
  pilot.send(`#APCES1234:SERVER:${CID}:${PASS}:1:9:16:测试飞行员`);
  const pMotd = await pilot.wait((l) => l.startsWith('#TM'));
  ok('pilot 收到 MOTD', !!pMotd, pilot.lines.join(' / '));
  const atcSeesPilot = await atc.wait((l) => l.startsWith('#APCES1234'));
  ok('ATC 收到 pilot 上线广播 #AP', !!atcSeesPilot, atc.lines.slice(-5).join(' / '));

  console.log('== 5. 位置互发 ==');
  pilot.drain(); atc.drain();
  atc.send('%ZBAA_TWR:118850:4:300:3:31.1434:121.8052:0');
  const pSeesAtc = await pilot.wait((l) => l.startsWith('%ZBAA_TWR'));
  ok('pilot 收到 ATC % 位置', !!pSeesAtc);
  pilot.send('@S:CES1234:2000:1:39.9075:116.3972:9500:450:2.30:0:0');
  const aSeesPilot = await atc.wait((l) => l.startsWith('@') && l.includes(':CES1234:'));
  ok('ATC 收到 pilot @ 位置', !!aSeesPilot);

  console.log('== 6. 私信 #TM ==');
  atc.drain();
  pilot.send('#TM CES1234:ZBAA_TWR:你好管制');
  const gotMsg = await atc.wait((l) => l.startsWith('#TM(1234):ZBAA_TWR:你好管制'));
  ok('ATC 收到私信（发送者显示 (1234)）', !!gotMsg, atc.lines.join(' / '));

  console.log('== 7. METAR $AX ==');
  atc.drain();
  atc.send('$AXZBAA_TWR:SERVER:1:ZBAA');
  const wx = await atc.wait((l) => l.startsWith('$AR') || (l.startsWith('$ER') && l.includes('999')), 12000);
  ok('收到 $AR METAR（或网络不可用 $ER 999）', !!wx, atc.lines.join(' / '));

  console.log('== 8. HTTP /online ==');
  const ol = await fsdHttp('/online');
  const olData = ol.status === 200 ? JSON.parse(ol.body) : null;
  ok('/online 返回 200', ol.status === 200);
  ok('在线列表含 pilot CES1234', !!(olData && olData.pilots.some((p) => p.callsign === 'CES1234')), ol.body);
  ok('在线列表含 ATC ZBAA_TWR', !!(olData && olData.atc.some((a) => a.callsign === 'ZBAA_TWR')));
  ok('pilot 坐标已更新（lat≈39.9075）', !!(olData && olData.pilots.some((p) => p.callsign === 'CES1234' && Math.abs(p.lat - 39.9075) < 0.01)));
  ok('ATC 频率已存储（118850）', !!(olData && olData.atc.some((a) => a.callsign === 'ZBAA_TWR' && a.freq === 118850)));
  const noAuth = await new Promise((resolve) => {
    http.get(`http://${HOST}:${HTTP_PORT}/online`, (res) => resolve(res.statusCode)).on('error', () => resolve(0));
  });
  ok('无密钥访问 /online 返回 403', noAuth === 403);

  console.log('== 9. 管理踢出（TCP $!!）==');
  atc.drain();
  atc.send('$!!ZBAA_TWR:CES1234:测试踢出');
  const killed = await pilot.wait((l) => l.startsWith('$!!') && l.includes('测试踢出'));
  ok('pilot 收到 $!!', !!killed);
  if (!pilot.closed) {
    await Promise.race([new Promise((r) => pilot.sock.on('close', r)), new Promise((r) => setTimeout(r, 3000))]);
  }
  ok('pilot 连接被断开', pilot.closed);

  console.log('== 10. HTTP /kill 踢出 ATC ==');
  const killRes = await fsdHttp('/kill', { callsign: 'ZBAA_TWR', reason: 'HTTP踢出测试' });
  ok('/kill 返回 200', killRes.status === 200, killRes.body);
  const aKilled = await atc.wait((l) => l.startsWith('$!!') && l.includes('HTTP踢出测试'));
  ok('ATC 收到 $!!', !!aKilled);
  if (!atc.closed) {
    await Promise.race([new Promise((r) => atc.sock.on('close', r)), new Promise((r) => setTimeout(r, 3000))]);
  }
  ok('ATC 连接被断开', atc.closed);
  const ol2 = await fsdHttp('/online');
  const ol2Data = JSON.parse(ol2.body);
  ok('踢出后在线列表为空', ol2Data.pilots.length === 0 && ol2Data.atc.length === 0, ol2.body);

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('测试异常:', e); process.exit(2); });
