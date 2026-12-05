# -*- coding: utf-8 -*-
"""从 HLM.cue 解析 CD-DA 音轨表（构建页面时内嵌，file:// 下也能用）。"""
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
WS = os.path.dirname(HERE)
GAME = os.path.join(WS, "game", "HLM")


def tracks():
    # 优先用实测修正过的边界表（cue 的 INDEX 比真实起点晚 1~2 秒）
    fixed = os.path.join(WS, "data", "cd_tracks.json")
    if os.path.exists(fixed):
        import json
        rows = json.load(open(fixed, encoding="utf-8"))
        return [{"no": r["no"], "lba": r["lba"], "sectors": r["sectors"]} for r in rows]
    cue = os.path.join(GAME, "HLM.cue")
    if not os.path.exists(cue):
        return []
    raw = []
    for line in open(cue, encoding="ascii", errors="replace"):
        t = line.strip()
        m = re.match(r"TRACK\s+(\d+)\s+(\S+)", t)
        if m:
            raw.append({"no": int(m.group(1)), "mode": m.group(2), "lba": None})
            continue
        m = re.match(r"INDEX\s+01\s+(\d\d):(\d\d):(\d\d)", t)
        if m and raw:
            raw[-1]["lba"] = (int(m.group(1)) * 60 + int(m.group(2))) * 75 + int(m.group(3))
    binp = os.path.join(GAME, "HLM.bin")
    total = (os.path.getsize(binp) // 2352) if os.path.exists(binp) else 0
    out = []
    for i, t in enumerate(raw):
        if not t["mode"].startswith("AUDIO") or t["lba"] is None:
            continue
        end = None
        for nxt in raw[i + 1:]:
            if nxt["lba"] is not None:
                end = nxt["lba"]
                break
        if end is None:
            end = total
        out.append({"no": t["no"], "lba": t["lba"], "sectors": max(0, end - t["lba"])})
    return out


if __name__ == "__main__":
    import json
    print(json.dumps(tracks(), separators=(",", ":")))
