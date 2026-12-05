// 验证剧本标签：用页面同一套解密 + PROC 切分，从镜像里读 GAME.SCR
const fs = require('fs');
const path = require('path');
const R = 'D:/Users/Barl-4080/Documents/deepseek-harness/default-workspace/red-chamber-asset-browser';
const BIN = 'D:/Users/Barl-4080/Documents/deepseek-harness/default-workspace/hlm-audit/game/HLM/HLM.bin';
const { openIsoImage } = require(path.join(R, 'iso9660.js'));

(async () => {
  const blob = await fs.openAsBlob(BIN);
  const img = await openIsoImage(blob);
  const raw = await img.read('GAME.SCR');
  if (!raw) { console.error('镜像里没有 GAME.SCR'); process.exit(1); }

  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = (0x10B - raw[i]) & 0xFF;
  const text = new TextDecoder('big5').decode(out);

  const procs = [...text.matchAll(/^PROC\s+([A-Za-z0-9_]+)/gm)].map(m => m[1]);
  const lines = text.split('\n').length;
  const hits = (text.match(/寶玉/g) || []).length;

  console.log(`GAME.SCR ${raw.length} B -> 解密 ${text.length} 字符 / ${lines} 行`);
  console.log(`PROC ${procs.length} 个，前 5: ${procs.slice(0, 5).join(', ')}`);
  console.log(`"寶玉" 出现 ${hits} 次`);
  console.log('首行:', text.split('\n')[0].slice(0, 40));
  const i = text.indexOf('PROC BEFOREMOVE');
  console.log('BEFOREMOVE 片段:', JSON.stringify(text.slice(i, i + 80)));

  const html = fs.readFileSync(path.join(R, 'index.html'), 'utf8');
  for (const k of ['showScript', 'loadScript', '0x10B', 'scrfind', 'PROC']) {
    console.log(`页面含 ${k}: ${html.includes(k)}`);
  }
  process.exit(procs.length > 300 ? 0 : 1);
})().catch(e => { console.error('失败:', e.message); process.exit(1); });
