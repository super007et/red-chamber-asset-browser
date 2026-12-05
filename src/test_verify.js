/* 纯 JS 验收：用 out/shots/red_000..011.raw1.png（DOSBox 原生帧缓冲）当标答，
 * 逐像素检查 flc.js 解出的帧。不依赖 Python、不写任何文件。
 *
 * 判据与之前 Python 版一致：
 *   - 与某一帧逐字节相同            → exact
 *   - 每个像素都落在相邻帧之一里    → mid-blit（截图时正在翻页）
 *
 * 用法: node test_verify.js [OPEN.PAT|MARK.PAT]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { Flic } = require('./flc.js');

const HERE = __dirname;
const WS = path.dirname(HERE);
const GAME = path.join(WS, 'game', 'HLM');
const SHOTS = path.join(WS, 'out', 'shots');
const W = 640, H = 480;

/* ---------- 极简 PNG 读取（8-bit 调色板，非隔行） ---------- */
function paeth(a, b, c) {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
}
function readPngIndex(file) {
  const d = fs.readFileSync(file);
  let o = 8, w = 0, h = 0, bd = 0, ct = 0;
  const idat = [];
  while (o + 8 <= d.length) {
    const len = d.readUInt32BE(o);
    const typ = d.toString('latin1', o + 4, o + 8);
    const body = d.subarray(o + 8, o + 8 + len);
    if (typ === 'IHDR') { w = body.readUInt32BE(0); h = body.readUInt32BE(4); bd = body[8]; ct = body[9]; }
    else if (typ === 'IDAT') idat.push(body);
    else if (typ === 'IEND') break;
    o += 12 + len;
  }
  if (bd !== 8 || ct !== 3) throw new Error(`只支持 8-bit 调色板 PNG（bd=${bd} ct=${ct}）`);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w, bpp = 1;
  const out = Buffer.alloc(h * stride);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const ft = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = Buffer.alloc(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (ft === 1) v = (v + a) & 255;
      else if (ft === 2) v = (v + b) & 255;
      else if (ft === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (ft === 4) v = (v + paeth(a, b, c)) & 255;
      else if (ft !== 0) throw new Error('未知 PNG 过滤器 ' + ft);
      cur[x] = v;
    }
    cur.copy(out, y * stride);
    prev = cur;
  }
  return { w, h, data: out };
}

function diffCount(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
}

function main() {
  const target = process.argv[2] || 'OPEN.PAT';
  if (!/OPEN/i.test(target)) {
    console.log(`提示：这 12 张真值帧取自 OPEN.PAT，比对 ${target} 必然不匹配。`);
  }
  const shots = {};
  for (const f of fs.readdirSync(SHOTS).sort()) {
    if (f.endsWith('.raw1.png')) shots[f] = readPngIndex(path.join(SHOTS, f)).data;
  }
  const names = Object.keys(shots);
  console.log(`标答：${names.length} 张  ${names[0]} .. ${names[names.length - 1]}`);

  const bytes = new Uint8Array(fs.readFileSync(path.join(GAME, target)));
  const probe = new Flic(bytes, {});
  console.log(`${target}: ${probe.w}×${probe.h}  ${probe.frames} 帧  ${probe.speed} ms/帧`);

  /* --- 第 1 遍：找每张截图最接近的帧 --- */
  const f1 = new Flic(bytes, {});
  const best = {};
  for (const n of names) best[n] = { d: Infinity, i: -1 };
  let fi = -1;
  while (f1.next()) {
    fi = f1.frame;
    for (const n of names) {
      const d = diffCount(f1.buf, shots[n]);
      if (d < best[n].d) { best[n].d = d; best[n].i = fi; if (d === 0) best[n].d = 0; }
    }
    if ((fi & 127) === 0) process.stdout.write(`  .. 帧 ${fi}\r`);
  }
  console.log(`  解码完成：${fi + 1} 帧`);

  /* --- 第 2 遍：对没完全命中的，看是否「翻页中途」 --- */
  const pending = names.filter(n => best[n].d > 0);
  const need = new Set();
  for (const n of pending) {
    const b = best[n].i;
    for (let k = Math.max(0, b - 3); k <= Math.min(fi, b + 3); k++) need.add(k);
  }
  const cover = {};
  for (const n of pending) cover[n] = new Uint8Array(W * H);
  if (need.size) {
    const f2 = new Flic(bytes, {});
    do {
      fi = f2.frame;
      if (need.has(fi)) {
        for (const n of pending) {
          const s = shots[n], b = f2.buf, c = cover[n];
          for (let i = 0; i < s.length; i++) if (!c[i] && s[i] === b[i]) c[i] = 1;
        }
      }
    } while (f2.next());
  }

  /* --- 报告 --- */
  console.log('');
  let ok = true, exact = 0;
  for (const n of names) {
    const { d, i } = best[n];
    if (d === 0) {
      console.log(`  ${n}: 逐字节相同 → 第 ${i} 帧`);
      exact++;
      continue;
    }
    const miss = cover[n] ? cover[n].reduce((s, v) => s + (v ? 0 : 1), 0) : W * H;
    if (miss === 0) {
      console.log(`  ${n}: 翻页中途 → 第 ${i} 帧附近（±3）的混合，0 像素超出`);
    } else {
      console.log(`  ${n}: ✗ 最接近第 ${i} 帧仍差 ${d} 像素，附近仍有 ${miss} 像素无来源`);
      ok = false;
    }
  }
  console.log(`\n结论：${ok ? '✅ 全部真值帧都能由 FLC 精确重建' : '❌ 仍有帧无法解释'}` +
              `（逐字节相同 ${exact}/${names.length}）`);
  return ok ? 0 : 1;
}

process.exit(main());
