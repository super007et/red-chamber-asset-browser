/* 紅樓夢十二金釵 —— 純解碼函式（瀏覽器與 Node 共用）
 *
 * 效能要點：LZW 直接寫進預先配置的 Uint8Array（op 指標），
 * 不建中間陣列、不用 concat，單幀 23 萬像素約 10–30 ms。
 */
'use strict';

const ROOT_END = 0x7FFF;

class BitReader {
  constructor(b) { this.b = b; this.pos = 0; }
  read(n) {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const byte = this.pos >> 3;
      const bit = (this.b[byte] >> (this.pos & 7)) & 1;
      v |= bit << i;
      this.pos++;
    }
    return v;
  }
}

/* LZW 解壓。firstChar=true 為正確演算法；false 為修復前的「末字符」寫法。 */
function lzwDecode(buf, firstChar, expected) {
  const rd = new BitReader(buf);
  const pre = new Uint16Array(4096);
  const suf = new Uint8Array(4096);
  const out = new Uint8Array(expected > 0 ? expected + 64 : 1 << 20);
  const stack = new Uint8Array(4200);
  let op = 0;

  const reset = () => { for (let i = 0; i < 256; i++) { pre[i] = ROOT_END; suf[i] = i; } };
  const emit = (code) => {
    let sp = 0, c = code;
    while (true) {
      stack[sp++] = suf[c];
      if (pre[c] === ROOT_END) break;
      c = pre[c];
      if (sp >= 4200) break;
    }
    while (sp > 0) out[op++] = stack[--sp];
  };
  const firstOf = (code) => { let g = 0; while (pre[code] !== ROOT_END && g++ < 4096) code = pre[code]; return suf[code]; };

  let bitlen = 9, last = 0x102;
  reset();
  rd.read(bitlen);                 // 流首首码（与引擎一致：丢弃）
  let prev = rd.read(bitlen);
  emit(prev);

  while (rd.pos + bitlen <= buf.length * 8 && op < out.length) {
    let code = rd.read(bitlen);
    if (code === 0x100) {          // CLEAR
      reset(); bitlen = 9; last = 0x102;
      prev = rd.read(bitlen);
      emit(prev);
      continue;
    }
    if (code === 0x101) break;     // END
    if (code >= last) {            // KwKwK（引擎把它当作 prev+prev[0]）
      const f = firstOf(prev);
      emit(prev);
      if (op < out.length) out[op++] = f;
      if (last < 0x1000) { pre[last] = prev; suf[last] = f; last++; }
    } else {
      emit(code);
      const lastByte = out[op - 1];
      if (last < 0x1000) {
        pre[last] = prev;
        suf[last] = firstChar ? firstOf(code) : lastByte;
        last++;
      }
    }
    if (last === 0x200) bitlen = 10;
    else if (last === 0x400) bitlen = 11;
    else if (last === 0x800) bitlen = 12;
    prev = code;
  }
  return { px: out.subarray(0, op), bits: rd.pos };
}
/* PCX 風格 RLE */
function pcxDecode(buf, need) {
  const out = new Uint8Array(need);
  let o = 0, i = 0;
  while (o < need && i < buf.length) {
    const c = buf[i++];
    if (c >= 0xC0) {
      const n = c & 0x3F;
      if (i >= buf.length) break;
      const v = buf[i++];
      const end = Math.min(need, o + n);
      out.fill(v, o, end);
      o = end;
    } else out[o++] = c;
  }
  return { px: out, used: i };
}

/* MGP2 容器 */
function parseMGP2(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const count = dv.getUint32(0x1D, true);
  const dataOff = dv.getUint16(0x21, true);
  const codec = dv.getUint8(0x23);
  const palFlag = dv.getUint8(0x26), palStart = dv.getUint8(0x27), palCount = dv.getUint8(0x28);
  const firstOff = dv.getUint32(dataOff, true);
  const n = Math.floor((firstOff - dataOff) / 8);
  const entries = [];
  for (let i = 0; i < n; i++) {
    const p = dataOff + 8 * i;
    const off = dv.getUint32(p, true), w = dv.getUint16(p + 4, true), h = dv.getUint16(p + 6, true);
    const nxt = (i + 1 < n) ? dv.getUint32(p + 8, true) : buf.length;
    entries.push({ i, off, w, h, size: nxt - off });
  }
  return { count, dataOff, codec, palFlag, palStart, palCount, entries };
}

const dac = (v) => ((v << 2) | (v >> 4)) & 0xFF;

/* 每幀調色板：基底 + 副調色板（副調色板緊跟碼流之後，used = 碼流位元組數） */
function paletteFor(buf, pat, ent, useDac, used) {
  const pal = new Uint8Array(768);
  for (let i = 0; i < 256; i++) {
    for (let c = 0; c < 3; c++) {
      const v = buf[0x3D + i * 3 + c];
      pal[i * 3 + c] = useDac ? dac(v) : (v * 4) & 0xFF;
    }
  }
  if (pat.palFlag === 1 && pat.palCount > 0 && used) {
    const data = buf.subarray(ent.off, ent.off + ent.size);
    const need = pat.palCount * 3;
    if (used + need <= data.length) {
      for (let i = 0; i < pat.palCount; i++) {
        const idx = (pat.palStart + i) * 3;
        if (idx + 2 >= 768) break;
        for (let c = 0; c < 3; c++) {
          const v = data[used + i * 3 + c];
          pal[idx + c] = useDac ? dac(v) : (v * 4) & 0xFF;
        }
      }
    }
  }
  return pal;
}

/* 解一幀，回傳 { px, used } */
function decodeEntry(buf, pat, ent, firstChar) {
  const data = buf.subarray(ent.off, ent.off + ent.size);
  const need = ent.w * ent.h;
  let px, used;
  if (pat.codec === 0) { px = data.subarray(0, need); used = need; }
  else if (pat.codec === 1) { const r = pcxDecode(data, need); px = r.px; used = r.used; }
  else { const r = lzwDecode(data, firstChar, need); px = r.px; used = Math.ceil(r.bits / 8); }
  if (px.length < need) { const t = new Uint8Array(need); t.set(px); px = t; }
  return { px, used };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { ROOT_END, BitReader, lzwDecode, pcxDecode, parseMGP2, dac, paletteFor, decodeEntry };
}


