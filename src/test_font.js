// 用页面里同一套解析逻辑验证字库：码表位置、字数、首个字形
const fs = require('fs');
const path = require('path');
const R = 'D:/Users/Barl-4080/Documents/deepseek-harness/default-workspace/red-chamber-asset-browser';
const GAME = 'D:/Users/Barl-4080/Documents/deepseek-harness/default-workspace/hlm-audit/game/HLM';

function parseMGCF(b) {
  const w = b[6], h = b[5];
  const bpc = b[7] | (b[8] << 8), cnt = b[9] | (b[10] << 8);
  const dataOff = b.length - cnt * bpc;
  const codesOff = dataOff - cnt * 2;
  const stride = Math.ceil(w / 8);
  return { w, h, bpc, cnt, dataOff, codesOff, stride, rows: Math.round(bpc / stride) };
}

for (const name of ['CM24.FON', 'CM16.FON', 'SETUP.FON', 'CL24.FON']) {
  const b = new Uint8Array(fs.readFileSync(path.join(GAME, name)));
  const f = parseMGCF(b);
  const code = b[f.codesOff] | (b[f.codesOff + 1] << 8);
  const ch = new TextDecoder('big5').decode(new Uint8Array([code >> 8, code & 0xFF]));
  // 渲染前 3 个字，确认不是空白
  let ink = 0;
  for (let i = 0; i < 3; i++) {
    const base = f.dataOff + i * f.bpc;
    for (let k = 0; k < f.bpc; k++) ink += b[base + k] ? 1 : 0;
  }
  console.log(`${name.padEnd(11)} ${f.w}x${f.h}  ${f.cnt} 字  每字 ${f.bpc}B  ${f.rows} 行  ` +
    `码表 0x${f.codesOff.toString(16).toUpperCase()}  首码 0x${code.toString(16).toUpperCase()} "${ch}"  非零字节 ${ink}`);
}
const html = fs.readFileSync(path.join(R, 'index.html'), 'utf8');
for (const k of ['parseMGCF', 'drawMGCFGlyph', 'renderFontPage', 'fvcanvas', 'fvnext', '字库查看器']) {
  console.log(`页面含 ${k}: ${html.includes(k)}`);
}
