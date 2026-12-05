/* FLC/FLI 解码器（浏览器端）——紅樓夢十二金釵的 MARK.PAT / OPEN.PAT
 *
 * 容器是 Autodesk FLC（魔数 0xAF12），但 chunk 7（DELTA）用的是
 * Fastgraph 自家语法（由 RED.EXE seg2:0x05C8 反汇编还原）：
 *
 *     WORD  本块行数 (480)
 *     循环:
 *        WORD w
 *          w>>8 >= 0xC0   → 跳行  y += (-w) & 0xFFFF
 *          w>>8 0x80..0xBF → 单像素 (w&0xFF)，写到末列
 *          否则            → 本行 packet 数
 *            每包: BYTE 跳过(x+=skip)；BYTE op
 *                  op == 0    → 空包
 *                  op <  0x80 → 字面量 op 个 16 位字（2*op 字节）
 *                  op >  0x80 → 用下一个 16 位字填充 (0x100-op) 个字
 *        y++
 *
 * chunk 4（COLOR_256）也是 Fastgraph 增量格式：
 *     WORD 组数；每组 BYTE 跳过索引 / BYTE 颜色数(0=256) / 颜色数*3 RGB(8 位)
 *
 * 用法:
 *     const f = new HLM_FLC.Flic(bytes, {basePalette});
 *     f.next();                     // 解出第 0 帧
 *     HLM_FLC.render(canvas, f);    // 画到 canvas
 *     f.seek(120);                  // 顺带用每 30 帧的快照加速
 */
'use strict';
(function (root) {
  const u16 = (d, o) => d[o] | (d[o + 1] << 8);
  const u32 = (d, o) => (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0;

  /* 6bit VGA → 8bit（位复制，与引擎 / DOSBox 一致） */
  const dac6 = v => (v << 2) | (v >> 4);

  const CHUNK_NAME = {
    4: 'COLOR_256', 7: 'DELTA(Fastgraph)', 11: 'DELTA_FLC', 12: 'COLOR_64',
    13: 'LC', 15: 'BLACK', 16: 'BRUN', 18: 'COPY',
  };

  class Flic {
    constructor(bytes, opt) {
      opt = opt || {};
      const p = this.p = bytes;
      if (!p || p.length < 0x80) throw new Error('文件太短');
      const magic = u16(p, 4);
      if (magic !== 0xAF11 && magic !== 0xAF12) {
        throw new Error('不是 FLC/FLI（魔数 0x' + magic.toString(16).toUpperCase() + '）');
      }
      this.magic = magic;
      this.frames = u16(p, 6);
      this.w = u16(p, 8);
      this.h = u16(p, 0xA);
      this.depth = u16(p, 0xC);
      this.speed = u32(p, 0x10);
      this.buf = new Uint8Array(this.w * this.h);
      this.pal = new Uint8Array(768);
      if (opt.basePalette) {
        const b = opt.basePalette;
        for (let i = 0; i < 768; i++) this.pal[i] = b[i] | 0;
      }
      this._base = this.pal.slice();   // 回到起点时恢复的基底调色板
      this.markEvery = opt.markEvery == null ? 30 : opt.markEvery;
      this.marks = new Map();
      this.pos = 0x80;
      this.frame = -1;          // buf 里当前是第几帧；-1 = 还没解
      this.chunks = null;       // 第 0 帧的 chunk 表
      this.stats = { skipLines: 0, packets: 0, lit: 0, fill: 0, onePix: 0 };
    }

    get time() { return this.frame * (this.speed || 100) / 1000; }

    /* 解一帧，buf/pal 前进一帧 */
    next() {
      if (this.frame >= this.frames - 1) return false;
      if (this.pos + 16 > this.p.length) return false;
      const p = this.p;
      const fsize = u32(p, this.pos), fmagic = u16(p, this.pos + 4);
      if (fmagic !== 0xF1FA) return false;
      const nch = u16(p, this.pos + 6);
      let q = this.pos + 16;
      const first = this.frame < 0;
      if (first) this.chunks = [];
      for (let i = 0; i < nch; i++) {
        const csize = u32(p, q), ctype = u16(p, q + 4);
        const body = q + 6, end = q + csize;
        if (first) this.chunks.push({ type: ctype, name: CHUNK_NAME[ctype] || ('type ' + ctype), size: csize });
        switch (ctype) {
          case 4: this._color256(body, end); break;
          case 7: this._delta7(body, end); break;
          case 11: this._delta11(body, end); break;
          case 12: this._color64(body, end); break;
          case 13: this._lc(body, end); break;
          case 15: this._black(body, end); break;
          case 16: this._brun(body, end); break;
          case 18: this.buf.set(p.subarray(body, Math.min(body + this.w * this.h, end))); break;
          default: break;   // 未知 chunk：跳过
        }
        q += csize;
      }
      this.pos += fsize;
      this.frame++;
      if (this.markEvery > 0 && this.frame % this.markEvery === 0) {
        this.marks.set(this.frame, { buf: this.buf.slice(), pal: this.pal.slice(), pos: this.pos });
      }
      return true;
    }

    /* 跳到第 i 帧（用快照加速；顺序前进只解 1 帧） */
    seek(i) {
      i = Math.max(0, Math.min(this.frames - 1, i | 0));
      if (i === this.frame) return this.frame;
      if (i === this.frame + 1) { this.next(); return this.frame; }
      let bestF = -1, best = null;
      for (const [f, st] of this.marks) {
        if (f <= i && f > bestF) { bestF = f; best = st; }
      }
      if (best) {
        this.buf.set(best.buf); this.pal.set(best.pal);
        this.pos = best.pos; this.frame = bestF;
      } else {
        this.buf.fill(0); this.pal.fill(0);
        // 基底调色板由构造参数决定，重放时保持（基准快照见 _base）
        if (this._base) this.pal.set(this._base);
        this.pos = 0x80; this.frame = -1;
        this.chunks = null;
      }
      while (this.frame < i && this.next()) { /* 顺序补齐 */ }
      return this.frame;
    }

    /* ---- chunk 4: COLOR_256（增量式） ---- */
    _color256(body, end) {
      const p = this.p, pal = this.pal;
      let q = body;
      const n = u16(p, q); q += 2;
      let idx = 0;
      for (let g = 0; g < n && q + 1 < end; g++) {
        const skip = p[q], cnt0 = p[q + 1]; q += 2;
        let cnt = cnt0 === 0 ? 256 : cnt0;
        idx += skip;
        if (idx >= 256) break;
        if (cnt > 256 - idx) cnt = 256 - idx;
        for (let k = 0; k < cnt * 3; k++) pal[idx * 3 + k] = p[q + k];
        q += cnt * 3; idx += cnt;
      }
    }

    /* ---- chunk 7: Fastgraph 版 DELTA ---- */
    _delta7(body, end) {
      const p = this.p, w = this.w, h = this.h, buf = this.buf, st = this.stats;
      let q = body;
      if (q + 1 >= end) return;
      const nlines = u16(p, q); q += 2;
      let y = 0, done = 0;
      while (q + 1 < end && done < nlines) {
        const word = u16(p, q); q += 2;
        const hi = word >> 8;
        if (hi >= 0xC0) { y += (0x10000 - word) & 0xFFFF; st.skipLines++; continue; }
        if (hi >= 0x80) {
          st.onePix++;
          if (y >= 0 && y < h) buf[y * w + w - 1] = word & 0xFF;
          continue;
        }
        const npk = word;
        let x = 0;
        for (let i = 0; i < npk; i++) {
          if (q >= end) break;
          x += p[q++];
          if (q >= end) break;
          const op = p[q++];
          st.packets++;
          if (op === 0) continue;
          if (op < 0x80) {
            const cnt = op * 2, lim = Math.min(cnt, w - x);
            if (y >= 0 && y < h) {
              const base = y * w + x;
              for (let k = 0; k < lim; k++) buf[base + k] = p[q + k];
            }
            q += cnt; st.lit += op;
          } else {
            const a = p[q], b = p[q + 1]; q += 2;
            const cnt = (0x100 - op) * 2, lim = Math.min(cnt, w - x);
            if (y >= 0 && y < h) {
              const base = y * w + x;
              for (let k = 0; k < lim; k++) buf[base + k] = (k & 1) ? b : a;
            }
            st.fill += 0x100 - op;
          }
          x += 2 * (op < 0x80 ? op : 0x100 - op);
        }
        y++; done++;
      }
    }

    /* ---- chunk 11: 标准 FLC DELTA（本作未出现） ---- */
    _delta11(body, end) {
      const p = this.p, w = this.w, h = this.h, buf = this.buf;
      let q = body, x = 0, y = 0;
      while (q + 1 < end) {
        const op = u16(p, q); q += 2;
        const t = op & 0xC000;
        if (t === 0xC000) { y += op & 0x3FFF; x = 0; continue; }
        if (t === 0x8000) { x = op & 0x3FFF; continue; }
        if (t === 0x4000) { y += op & 0x3FFF; x = 0; continue; }
        y = op;
        if (q + 1 >= end) break;
        x = u16(p, q); q += 2;
        while (q < end) {
          const b = p[q++];
          if (b === 0) break;
          if (b & 0x80) {
            const cnt = b & 0x7F, lim = Math.min(cnt, w - x);
            if (y >= 0 && y < h) {
              const base = y * w + x;
              for (let k = 0; k < lim; k++) buf[base + k] = p[q + k];
            }
            q += cnt; x += cnt;
          } else {
            const v = p[q++], lim = Math.min(b, w - x);
            if (y >= 0 && y < h) {
              const base = y * w + x;
              for (let k = 0; k < lim; k++) buf[base + k] = v;
            }
            x += b;
          }
        }
      }
    }

    _color64(body, end) {
      const p = this.p;
      if (end - body < 2) return;
      const first = p[body], n = u16(p, body) + 1;
      let q = body + 2;
      for (let k = 0; k < n && q + 3 <= end; k++) {
        const i = (first + k) * 3;
        if (i < 768) { this.pal[i] = p[q]; this.pal[i + 1] = p[q + 1]; this.pal[i + 2] = p[q + 2]; }
        q += 3;
      }
    }

    _rowPackets(body, end, startLine) {
      const p = this.p, w = this.w, h = this.h, buf = this.buf;
      let q = body, y = startLine;
      while (q < end && y < h) {
        const npk = p[q++];
        let x = 0;
        for (let i = 0; i < npk && q + 1 < end; i++) {
          x += p[q++];
          const c = p[q++];
          if (c === 0) continue;
          if (c & 0x80) {
            const cnt = 0x100 - c, v = p[q++];
            const lim = Math.min(cnt, w - x);
            const base = y * w + x;
            for (let k = 0; k < lim; k++) buf[base + k] = v;
            x += cnt;
          } else {
            const lim = Math.min(c, w - x);
            const base = y * w + x;
            for (let k = 0; k < lim; k++) buf[base + k] = p[q + k];
            q += c; x += c;
          }
        }
        y++;
      }
    }

    _lc(body, end) {
      if (end - body < 4) { this.buf.fill(0); return; }
      const y = u16(this.p, body), n = u16(this.p, body + 2);
      this.pal.set(this.pal); // no-op，保持接口
      this._rowPackets(body + 4, Math.min(end, body + 4 + 0x100000), y);
      void n;
    }

    _black(body, end) {
      this.buf.fill(0);
      this._rowPackets(body + 2, end, 0);
    }

    _brun(body, end) {
      const p = this.p, w = this.w, h = this.h, buf = this.buf;
      let q = body, y = 0;
      while (q < end && y < h) {
        let x = 0;
        while (x < w && q < end) {
          const v = p[q++];
          const n = (v & 0x80) ? (v & 0x7F) : v;
          const lim = Math.min(n, w - x);
          const base = y * w + x;
          for (let k = 0; k < lim; k++) buf[base + k] = p[q + k];
          q += n; x += n;
        }
        y++;
      }
    }
  }

  /* 把当前帧画到 canvas（复用 ImageData 避免每帧重建） */
  function render(canvas, f) {
    if (canvas.width !== f.w || canvas.height !== f.h) {
      canvas.width = f.w; canvas.height = f.h;
      canvas._img = null;
    }
    const ctx = canvas.getContext('2d');
    let img = canvas._img;
    if (!img) img = canvas._img = ctx.createImageData(f.w, f.h);
    const d = img.data, buf = f.buf, pal = f.pal;
    for (let i = 0, o = 0, n = f.w * f.h; i < n; i++, o += 4) {
      const q = buf[i] * 3;
      d[o] = pal[q]; d[o + 1] = pal[q + 1]; d[o + 2] = pal[q + 2]; d[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }

  /* 缩略图：用一块共享的 640×480 临时画布缩放，避免给每个缩略图留整帧内存 */
  let _scratch = null;
  function renderThumb(canvas, f, tw, th) {
    if (!_scratch) _scratch = document.createElement('canvas');
    if (_scratch.width !== f.w || _scratch.height !== f.h) {
      _scratch.width = f.w; _scratch.height = f.h; _scratch._img = null;
    }
    render(_scratch, f);
    if (canvas.width !== tw || canvas.height !== th) { canvas.width = tw; canvas.height = th; }
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(_scratch, 0, 0, f.w, f.h, 0, 0, tw, th);
  }

  const api = { Flic, render, renderThumb, dac6, CHUNK_NAME };
  root.HLM_FLC = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
