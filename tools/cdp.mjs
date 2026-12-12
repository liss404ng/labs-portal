// 通过 CDP 在已启动的 Edge 页面里跑一段 JS，把结果返回来。
// 用法：node tools/cdp.mjs <port> "<expression>" [urlFilter]
//   或者：node tools/cdp.mjs <port> @exprfile.js [urlFilter]  （表达式从 UTF-8 文件读，避开命令行转义）
import fs from 'node:fs';
const port = process.argv[2] || '9333';
const exprArg = process.argv[3];
const expr = exprArg && exprArg.startsWith('@')
  ? fs.readFileSync(exprArg.slice(1), 'utf8')
  : exprArg;
const filter = process.argv[4] || 'radar';

const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const targets = list.filter(t => t.type === 'page');
const page = targets.find(t => t.url.includes(filter)) || targets[0];
if (!page) { console.error('no page target'); process.exit(2); }

const ws = new WebSocket(page.webSocketDebuggerUrl);
const send = (id, method, params) => ws.send(JSON.stringify({ id, method, params }));

const result = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('cdp timeout')), 20000);
  ws.addEventListener('open', () => {
    send(1, 'Runtime.enable', {});
    send(2, 'Runtime.evaluate', {
      expression: expr,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true
    });
  });
  ws.addEventListener('message', ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id !== 2) return;
    clearTimeout(timer);
    if (msg.error) return reject(new Error(JSON.stringify(msg.error)));
    const r = msg.result;
    if (r.exceptionDetails) {
      return reject(new Error('JS: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)));
    }
    resolve(r.result.value);
  });
  ws.addEventListener('error', e => reject(new Error('ws error')));
});

ws.close();
console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 1));
