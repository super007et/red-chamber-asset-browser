// 校验：用浏览器同一份 iso9660.js 打开 HLM.bin，确认能读到 AUDIO/*.DWD 与音轨扇区
const fs = require('fs');
const path = require('path');
const WS = path.resolve(__dirname, '..');
const { openIsoImage } = require(path.join(WS, 'asset_browser', 'iso9660.js'));

(async () => {
  const p = path.join(WS, 'game', 'HLM', 'HLM.bin');
  const blob = await fs.openAsBlob(p);
  const img = await openIsoImage(blob);
  const idx = await img.walk();
  const keys = Object.keys(idx);
  console.log(`镜像打开：sector=${img.sector} 文件数=${keys.length}`);
  const dwd = keys.filter(k => k.endsWith('.DWD'));
  console.log(`镜像里的 DWD：${dwd.length} 个，例：${dwd.slice(0, 5).join(', ')}`);

  const b = await img.read('00.DWD');
  console.log(`读 00.DWD：${b ? b.length + ' 字节，头=' + Buffer.from(b.slice(0, 21)).toString('latin1') : '失败'}`);

  // 音轨扇区（用页面里内嵌的 TRACKS 第一首）
  const html = fs.readFileSync(path.join(WS, 'dist', '素材浏览器发布版', 'index.html'), 'utf8');
  const m = html.match(/const TRACKS = (\[.*?\]);/s);
  const TRACKS = JSON.parse(m[1]);
  const t = TRACKS[0];
  const s0 = t.lba * 2352, s1 = (t.lba + t.sectors) * 2352;
  const seg = blob.slice(s0, Math.min(s1, s0 + 65536));
  const ab = await seg.arrayBuffer();
  const i16 = new Int16Array(ab);
  let peak = 0;
  for (let i = 0; i < i16.length; i++) peak = Math.max(peak, Math.abs(i16[i]));
  console.log(`轨 ${t.no}: 切片 ${s1 - s0} 字节可行，前 64KB 峰值 ${peak}`);
  process.exit(0);
})().catch(e => { console.error('失败:', e.message); process.exit(1); });
