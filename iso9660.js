/* ISO9660 客户端读取器（浏览器端，基于 File.slice，不解压不整读）
 *
 * 支持两种光盘镜像：
 *   MODE1/2352  —— 每扇区 2352 字节，数据 2048 字节，偏移 +16
 *   纯数据 2048 —— .iso 常见
 *
 * 只读取需要的扇区，472MB 的 bin 也不会整个读进内存。
 */
'use strict';

class IsoImage {
  constructor(file, sector, dataOff) {
    this.file = file;
    this.sector = sector;
    this.dataOff = dataOff;
    this.name = file.name;
    this.size = file.size;
    this._index = null;
  }

  /* 读 count 个扇区的 2048 字节数据，返回 Uint8Array */
  async readRaw(lba, count) {
    if (this.sector === 2048 && this.dataOff === 0) {
      const start = lba * 2048;
      return new Uint8Array(await this.file.slice(start, start + 2048 * count).arrayBuffer());
    }
    // 原始扇区：整段读出，再逐扇区剥掉 16 字节头
    const sectorStart = lba * this.sector;
    const buf = new Uint8Array(
      await this.file.slice(sectorStart, sectorStart + count * this.sector).arrayBuffer());
    const out = new Uint8Array(2048 * count);
    for (let i = 0; i < count; i++) {
      const off = i * this.sector + this.dataOff;
      const end = Math.min(off + 2048, buf.length);
      if (end > off) out.set(buf.subarray(off, end), i * 2048);
    }
    return out;
  }

  async readFile(lba, length) {
    if (length <= 0) return new Uint8Array(0);
    const nsec = Math.ceil(length / 2048);
    const data = await this.readRaw(lba, nsec);
    return data.subarray(0, length);
  }

  async pvd() {
    const d = await this.readRaw(16, 1);
    const magic = String.fromCharCode(d[1], d[2], d[3], d[4], d[5]);
    if (d[0] !== 1 || magic !== 'CD001') throw new Error('不是 ISO9660 镜像');
    return d;
  }

  async walk() {
    if (this._index) return this._index;
    const pvd = await this.pvd();
    const index = {};
    const rootRec = pvd.subarray(156, 156 + 34);
    const seen = new Set();

    const readDir = async (lba, size) => {
      const data = await this.readFile(lba, size);
      const items = [];
      let i = 0;
      while (i < data.length) {
        const ln = data[i];
        if (ln === 0) {                       // 跳到下一个扇区边界
          i = (Math.floor(i / 2048) + 1) * 2048;
          continue;
        }
        const dr = data.subarray(i, i + ln);
        const nameLen = dr[32];
        const nameBytes = dr.subarray(33, 33 + nameLen);
        const flags = dr[25];
        const elba = dr[2] | (dr[3] << 8) | (dr[4] << 16) | (dr[5] << 24);
        const esize = dr[10] | (dr[11] << 8) | (dr[12] << 16) | (dr[13] << 24);
        items.push({ nameBytes, flags, lba: elba >>> 0, size: esize >>> 0 });
        i += ln;
      }
      return items;
    };

    const visit = async (rec, prefix, depth) => {
      if (depth > 3) return;
      const lba = rec[2] | (rec[3] << 8) | (rec[4] << 16) | (rec[5] << 24);
      const size = rec[10] | (rec[11] << 8) | (rec[12] << 16) | (rec[13] << 24);
      const items = await readDir(lba >>> 0, size >>> 0);
      for (const it of items) {
        if (it.nameBytes.length === 1 && (it.nameBytes[0] === 0 || it.nameBytes[0] === 1)) continue;
        let nm = '';
        for (const b of it.nameBytes) nm += String.fromCharCode(b);
        nm = nm.split(';')[0];
        const full = prefix + nm;
        if (it.flags & 0x02) {
          if (seen.has(full)) continue;
          seen.add(full);
          const sub = new Uint8Array(34);
          sub[0] = 34;
          sub[2] = it.lba & 0xFF; sub[3] = (it.lba >> 8) & 0xFF;
          sub[4] = (it.lba >> 16) & 0xFF; sub[5] = (it.lba >> 24) & 0xFF;
          sub[10] = it.size & 0xFF; sub[11] = (it.size >> 8) & 0xFF;
          sub[12] = (it.size >> 16) & 0xFF; sub[13] = (it.size >> 24) & 0xFF;
          sub[25] = 0x02;
          await visit(sub, full + '/', depth + 1);
        } else {
          index[nm.toUpperCase()] = { lba: it.lba, size: it.size, path: full };
        }
      }
    };

    await visit(rootRec, '', 0);
    this._index = index;
    return index;
  }

  async find(name) {
    const idx = await this.walk();
    return idx[String(name).toUpperCase()] || null;
  }

  async head(name) {
    const hit = await this.find(name);
    if (!hit) return { exists: false };
    const magic = await this.readFile(hit.lba, Math.min(4, hit.size));
    return {
      exists: true, size: hit.size,
      magic: [...magic].map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase()
    };
  }

  async read(name) {
    const hit = await this.find(name);
    if (!hit) return null;
    return await this.readFile(hit.lba, hit.size);
  }
}

/* 打开镜像：先试 2352，再试 2048 */
async function openIsoImage(file) {
  const candidates = [
    [2352, 16], [2048, 0],
  ];
  for (const [sector, off] of candidates) {
    const img = new IsoImage(file, sector, off);
    try {
      await img.pvd();
      return img;
    } catch (e) { /* 换下一种 */ }
  }
  throw new Error('无法识别的镜像（既不是 MODE1/2352 也不是 2048 纯数据）');
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { IsoImage, openIsoImage };
}
