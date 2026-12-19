/* METAR 单项验证：$AX 查询 → 打印 $AR 原始回复 */
const net = require('net');
const CID = 1234, PASS = 'newpass456';
const sock = net.createConnection({ host: '127.0.0.1', port: 6809 });
let buf = '';
sock.on('data', (d) => {
  buf += d.toString('utf8');
  let i;
  while ((i = buf.indexOf('\r\n')) !== -1) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 2);
    console.log('<<', line);
  }
});
sock.on('connect', () => {
  sock.write(`#AAZBAA_OBS:SERVER:METAR测试:${CID}:${PASS}:1:9:SWIFT:0:0:0\r\n`);
  setTimeout(() => sock.write('$AXZBAA_OBS:SERVER:1:ZBAA\r\n'), 500);
  setTimeout(() => { sock.destroy(); process.exit(0); }, 9000);
});
