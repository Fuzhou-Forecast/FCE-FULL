/* 本地联调：起一个管制 + 一个机组（带飞行计划/位置/航向），保持 60 秒 */
const net = require('net');
function mk(name) {
  const c = { name, lines: [] };
  let b = '';
  c.s = net.createConnection(6809, '127.0.0.1');
  c.s.on('data', (d) => { b += d.toString(); let i; while ((i = b.indexOf('\r\n')) !== -1) { c.lines.push(b.slice(0, i)); b = b.slice(i + 2); } });
  c.s.on('error', () => {});
  c.w = (l) => c.s.write(l + '\r\n');
  return c;
}
const atc = mk('atc');
const pilot = mk('pilot');

atc.s.on('connect', () => {
  atc.w('#AAZBAA_TWR:SERVER:测试管制:1234:newpass456:3:9:SWIFT:0:31.1434:121.8052');
  setTimeout(() => atc.w('%ZBAA_TWR:118850:4:300:3:31.1434:121.8052:0'), 600);
});

pilot.s.on('connect', () => {
  pilot.w('#APCES1234:SERVER:1234:newpass456:1:9:16:张三');
  setTimeout(() => {
    pilot.w('$FPCES1234:SERVER:I:H/A320/L:474:ZSFZ:1115::3400:ZSWH::1:18::2:26:ZYCC:/V/:SEL/AHFL VENOS A588 W206');
    let i = 0;
    const t = setInterval(() => {
      i++;
      const pbh = (123 << 18);
      pilot.w('@S:CES1234:2000:1:' + (26.08 + i * 0.01).toFixed(5) + ':' + (119.3 + i * 0.01).toFixed(5) + ':' + (30000 + i * 500) + ':' + (400 + i * 5) + ':' + pbh + ':0:0');
      if (i >= 40) clearInterval(t);
    }, 1500);
  }, 600);
});

setTimeout(() => { atc.s.destroy(); pilot.s.destroy(); process.exit(0); }, 60000);
