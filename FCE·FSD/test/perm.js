/* FSD 权限矩阵 E2E：STS封禁 / 呼号等级 / 席位匹配 / 观察员限制 */
const net = require('net');
const CID = 1234, PASS = 'newpass456', HOST = '127.0.0.1', PORT = 6809;
let passed = 0, failed = 0;
const ok = (n, c, x) => { if (c) { passed++; console.log('  PASS', n); } else { failed++; console.log('  FAIL', n, x ? String(x).slice(0, 120) : ''); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function mkClient() {
  const c = { lines: [] };
  let buf = '';
  c.sock = net.createConnection({ host: HOST, port: PORT });
  c.sock.on('data', (d) => {
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\r\n')) !== -1) { c.lines.push(buf.slice(0, i)); buf = buf.slice(i + 2); }
  });
  c.closed = false;
  c.sock.on('close', () => { c.closed = true; });
  c.send = (s) => { try { c.sock.write(s + '\r\n'); } catch {} };
  return c;
}
async function connect(c) { await new Promise((r) => c.sock.on('connect', r)); await sleep(300); }

(async () => {
  console.log('== 1. 低权限上高席位：OBS 账号(选1级)挂 TWR → 拒绝 ==');
  let c = mkClient(); await connect(c);
  c.send(`#AAZBAA_TWR:SERVER:测试:${CID}:${PASS}:1:9:SWIFT:0:31.14:121.80`);
  await sleep(700);
  ok('报错 403 呼号需要 3 级', c.lines.some((l) => l.startsWith('$ER') && l.includes('403')), c.lines.join('|'));
  ok('连接被断开', c.closed);
  c.sock.destroy();

  console.log('== 2. 选超账号权限：（账号 S2=3）选 5 级 → 拒绝 ==');
  c = mkClient(); await connect(c);
  c.send(`#AAZBAA_TWR:SERVER:测试:${CID}:${PASS}:5:9:SWIFT:0:31.14:121.80`);
  await sleep(700);
  ok('报错 403 超出账号权限', c.lines.some((l) => l.startsWith('$ER') && l.includes('403')), c.lines.join('|'));
  c.sock.destroy();

  console.log('== 3. 合法：S2 账号选 3 级挂 TWR → 上线成功 ==');
  c = mkClient(); await connect(c);
  c.send(`#AAZBAA_TWR:SERVER:测试:${CID}:${PASS}:3:9:SWIFT:0:31.14:121.80`);
  await sleep(800);
  ok('收到 MOTD（上线成功）', c.lines.some((l) => l.startsWith('#TM')), c.lines.join('|'));

  console.log('== 4. 席位编号与呼号不符 → 踢线 ==');
  c.send('%ZBAA_TWR:118850:3:300:1:31.14:121.80:0'); // TWR 应为 4，发 3(GND)
  await sleep(700);
  ok('收到席位不符错误', c.lines.some((l) => l.startsWith('$ER') && l.includes('席位与呼号不符')), c.lines.slice(-3).join('|'));
  ok('连接被断开', c.closed);
  c.sock.destroy();

  console.log('== 5. 席位编号正确 → 正常广播（不踢） ==');
  c = mkClient(); await connect(c);
  c.send(`#AAZBAA_TWR:SERVER:测试:${CID}:${PASS}:3:9:SWIFT:0:31.14:121.80`);
  await sleep(600);
  c.send('%ZBAA_TWR:118850:4:300:1:31.14:121.80:0'); // 4=TWR 正确
  await sleep(700);
  ok('无席位错误', !c.lines.some((l) => l.startsWith('$ER') && l.includes('席位与呼号不符')), c.lines.slice(-2).join('|'));
  ok('连接保持', !c.closed);
  c.sock.destroy();

  console.log('== 6. 观察员(选1级)提交飞行计划 → 踢线 ==');
  c = mkClient(); await connect(c);
  c.send(`#AAZBAA_OBS:SERVER:测试:${CID}:${PASS}:1:9:SWIFT:0:31.14:121.80`);
  await sleep(600);
  c.send(`$FPZBAA_OBS:SERVER:I:H/A320/L:474:ZSFZ:1115::3400:ZSWH::1:18::2:26:ZYCC:/V/:SEL/AHFL`);
  await sleep(700);
  ok('收到观察员限制错误', c.lines.some((l) => l.startsWith('$ER') && l.includes('观察员不能进行机组操作')), c.lines.slice(-2).join('|'));
  ok('连接被断开', c.closed);
  c.sock.destroy();

  console.log('== 7. 机组登录（1级）正常 ==');
  c = mkClient(); await connect(c);
  c.send(`#APCES1234:SERVER:${CID}:${PASS}:1:9:16:测试机组`);
  await sleep(700);
  ok('机组收到 MOTD', c.lines.some((l) => l.startsWith('#TM')), c.lines.join('|'));
  c.sock.destroy();

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('异常:', e); process.exit(2); });
