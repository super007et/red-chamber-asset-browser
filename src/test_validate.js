// 验证「校验」修复：镜像索引只有 basename，页面会回退；DWD/FLC 标为已支持
const fs = require('fs');
const path = require('path');
const R = 'D:/Users/Barl-4080/Documents/deepseek-harness/default-workspace/red-chamber-asset-browser';
const BIN = 'D:/Users/Barl-4080/Documents/deepseek-harness/default-workspace/hlm-audit/game/HLM/HLM.bin';
const { openIsoImage } = require(path.join(R, 'iso9660.js'));

function grabArray(html, name) {
  const key = 'const ' + name + ' = ';
  const i = html.indexOf(key);
  if (i < 0) return null;
  let j = i + key.length, depth = 0, inStr = false, esc = false;
  for (let k = j; k < html.length; k++) {
    const c = html[k];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '[') depth++;
    else if (c === ']') { depth--; if (depth === 0) return JSON.parse(html.slice(j, k + 1)); }
  }
  return null;
}

(async () => {
  const blob = await fs.openAsBlob(BIN);
  const img = await openIsoImage(blob);
  const html = fs.readFileSync(path.join(R, 'index.html'), 'utf8');
  const man = grabArray(html, 'MANIFEST') || [];
  const dwd = man.filter(m => m.name.startsWith('AUDIO/'));

  let ok = 0, miss = 0;
  for (const m of dwd) {
    let h = await img.head(m.name);
    if (!h || !h.exists) h = await img.head(m.name.split('/').pop());
    if (h && h.exists && h.magic === m.magic) ok++; else miss++;
  }
  console.log(`清单 ${man.length} 项，其中 AUDIO ${dwd.length} 项`);
  console.log(`按页面同样的回退逻辑核对：匹配 ${ok}，缺失/不符 ${miss}`);
  console.log('页面含 DWD 标签:', html.includes('DWD 音效（已支持）'));
  console.log('页面含 fmtOf   :', html.includes('function fmtOf'));
  process.exit(miss === 0 ? 0 : 1);
})().catch(e => { console.error('失败:', e.message); process.exit(1); });
