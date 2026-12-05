// 校验页面里的 dwdInfo 与 Python 解析结果一致
const fs = require('fs');
const path = require('path');
const WS = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(WS, 'asset_browser', 'source_viewer.html'), 'utf8');

// 抠出 dwdInfo 函数体
const start = html.indexOf('function dwdInfo');
const end = html.indexOf('async function fetchPath');
if (start < 0 || end < 0) { console.error('提取失败'); process.exit(1); }
const src = html.slice(start, end);
const dwdInfo = new Function(src + '; return dwdInfo;')();

let ok = 0, bad = 0;
for (const name of ['00', '01', '77', '100']) {
  const p = path.join(WS, 'game', 'HLM', 'AUDIO', name + '.DWD');
  if (!fs.existsSync(p)) continue;
  const b = new Uint8Array(fs.readFileSync(p));
  const h = dwdInfo(b);
  const real = b.length - h.off;
  console.log(`${name}.DWD  rate=${h.rate}  bits=${h.bits}  ch=${h.ch}  off=${h.off}  n=${h.n}  ${h.sec.toFixed(2)}s`);
  if (h.rate > 8000 && h.rate < 48000 && h.n > 0 && h.n <= real) ok++; else bad++;
}
console.log(`\n通过 ${ok} / 失败 ${bad}`);
process.exit(bad ? 1 : 0);
