# -*- coding: utf-8 -*-
"""生成对外发布版：精简算法说明、去掉开发用内容、输出 index.html。"""
# --- 路径引导 ---
import os as _os
_HERE = _os.path.dirname(_os.path.abspath(__file__))
_WS = _os.path.dirname(_HERE)          # hlm-audit 根目录
GAME = _os.environ.get("HLM_DIR") or _os.path.join(_WS, "game", "HLM")
CUE = _os.environ.get("HLM_CUE") or ""
# --- 引导结束 ---
import json, os, sys

B = _HERE
WS = os.path.dirname(B)
REL = _os.path.join(_os.path.dirname(_HERE), "dist", "素材浏览器发布版")

src = open(os.path.join(B, "viewer_template.html"), encoding="utf-8").read()

# ---------- 1) 替换算法说明（只留和看图有关的内容） ----------
start = src.index("function showAlgo(){")
end = src.index("/* ================= 启动 ================= */")
new_algo = '''function showAlgo(){
  markType(null);
  pane().innerHTML=`
<h2>1. 图集容器（MGP2）</h2>
<p>所有 <code>.PAT</code> 文件都是这个容器。</p>
<pre>0x00 4   "MGP2"
0x1D 4   帧数 (u32)
0x21 2   帧索引表偏移 (u16)
0x23 1   编码方式  0=不压缩  1=RLE  2=LZW
0x26 1   是否每帧带副调色板
0x27 1   副调色板起始索引
0x28 1   副调色板项数
0x3D 768 基础调色板（6bit VGA）</pre>
<p>帧索引表每项 8 字节：<code>u32 偏移 / u16 宽 / u16 高</code>。
第一项的偏移减去索引表偏移，再除以 8，就是帧数。</p>
<p>每帧的数据 = <b>压缩码流</b> + <b>可选的副调色板</b>（紧跟在码流后面）。</p>

<h2>2. LZW 解压</h2>
<table><tr><th>项</th><th>值</th></tr>
<tr><td>初始码宽</td><td>9 bit</td></tr>
<tr><td>CLEAR / END</td><td>0x100 / 0x101</td></tr>
<tr><td>第一个可用码</td><td>0x102</td></tr>
<tr><td>码宽扩展</td><td>下一个可用码达到 512 / 1024 / 2048 时 +1 bit</td></tr>
<tr><td>词典项</td><td>前缀 + <b>字符串首字符</b></td></tr></table>
<pre>读到 code：
  code &lt; next → 输出该词的字符串
  code = next → 输出「上一个词 + 上一个词的首字符」   (KwKwK)
  新词条 = 上一个词 + 当前词的首字符
  next++，命中 512/1024/2048 时码宽 +1</pre>
<p><b>顶栏的「LZW 词典」开关</b>可以在「首字符」和「末字符」之间切换：<br>
原版用的是首字符；切换到末字符可以看到解码错误造成的满屏噪点，
这正是修复前后的差别。</p>

<h2>3. 调色板</h2>
<pre>基础调色板 + 副调色板按 [起始索引, 起始索引+项数) 覆盖，得到每帧的实际调色板</pre>
<p>VGA 是 6bit 色深，转成 8bit 有两种写法：</p>
<table><tr><th>写法</th><th>公式</th><th>例：59</th></tr>
<tr><td>位复制（原版/DOSBox）</td><td>(v &lt;&lt; 2) | (v &gt;&gt; 4)</td><td>239</td></tr>
<tr><td>直接乘 4</td><td>v * 4</td><td>236</td></tr></table>
<p><b>顶栏的「调色板」开关</b>可切换两者，差别最多 3 个色阶。</p>

<h2>4. 字库（MGCF）</h2>
<pre>0x00 4   "MGCF"
0x05 1   字高 h      0x06 1  字宽 w
0x07 2   每字字节数 bpc (u16)
0x09 2   字数 count (u16)
0x0B …   码表，每项 2 字节 (lead, trail)，Big5</pre>
<p>数据基底 = <b>文件大小 − 字数 × 每字字节数</b>（不是固定偏移）。</p>
<p>字形为 24 行 × 3 字节，最高位在左，且<b>行序自下而上</b>（需要垂直翻转）。</p>
<p>字形索引 = 该字码按 <code>(lead&lt;&lt;8)|trail</code> 升序排序后的名次。</p>

<h2>5. 数据表（MGDA）</h2>
<pre>0x00 4   "MGDA"
0x1D 4   记录数 (u32)
0x21 2   每条记录字节数 (u16)
末尾     记录区，起点 = 文件大小 − 记录数 × 每条字节数</pre>
<table><tr><th>文件</th><th>条数</th><th>每条</th><th>用途</th></tr>
<tr><td>AREA.DAT</td><td>54</td><td>31</td><td>地点：名称 + 三个时段的图号</td></tr>
<tr><td>EVENT.DAT</td><td>123</td><td>51</td><td>事件：4 层图号</td></tr>
<tr><td>PERSON.DAT</td><td>35</td><td>22</td><td>人物：名称 + 头像基号</td></tr>
<tr><td>FACE.DAT</td><td>136</td><td>25</td><td>头像表情</td></tr>
<tr><td>ITEM.DAT</td><td>66</td><td>16</td><td>道具</td></tr></table>

<h2>6. 索引 0 = 透明</h2>
<p>引擎把调色板索引 0 当作透明色。不同文件的索引 0 含义不同：</p>
<table><tr><th>文件</th><th>索引 0 占比</th><th>含义</th></tr>
<tr><td>AREA</td><td>1.7%</td><td>整屏画布的透明填充</td></tr>
<tr><td>EVENT</td><td>0%</td><td>不使用</td></tr>
<tr><td>SYSTEM</td><td>23%</td><td><b>真正的黑色</b>，不应透明</td></tr>
<tr><td>FACE / PERSON</td><td>25% / 53%</td><td>透明底色</td></tr></table>
<p>所以顶栏的「索引0=透明」开关默认开启：透明区域显示为棋盘格。
<h2>7. 剧本（GAME.SCR）</h2>
<pre>0x00 …  整文件单字节替换    明文 = (0x10B - 密文) &amp; 0xFF
解出后就是纯文本脚本：
  PROC 名字        过程定义
  IF / ELSE / ENDIF  条件
  SAY n,'台词'     第 n 号头像 + 台词
  MSG '文字'       对话框文字
  GOTOAREA n / GOTO 名字 / CALL 名字
  CheckItem n / GIVEITEM / GETITEM / ADDSKILL / TRAINSKILL
  INCTIME / INCDAY / SAVEGAME / LOADGAME / OPENEND / GAMEEND</pre>
<p>全部 416 806 字节 → 解密后 12 000+ 行、<b>360 个 PROC</b>。引擎按名字调用
<code>BEFOREMOVE</code>、<code>AREA01..54</code>、<code>SEARCH</code>、<code>USEITEM</code>、
<code>GOODNIGHT</code>、<code>SICK</code>，其余过程由脚本自己 <code>CALL</code>。</p>

<h2>8. 字库（点阵）</h2>
<pre>头 31 字节：
  0x00 4   "MGCF"
  0x05 1   高 h        0x06 1   宽 w
  0x07 2   每字字节数 bpc (u16)
  0x09 2   字数 count (u16)
  0x1F …   码表：每项 u16 小端 = (lead&lt;&lt;8)|trail，升序
末尾     点阵：共 count × bpc 字节
          数据基底 = 文件大小 − count × bpc
          码表起点 = 数据基底 − count × 2</pre>
<p>每字 = <code>h</code> 行、每行 <code>ceil(w/8)</code> 字节，<b>MSB 在左</b>，
且<b>行序自下而上</b>（要垂直翻转）。字形索引 = 码表里的次序（码表升序）。
<code>CM16/SETUP</code> 的 <code>bpc=30</code>、<code>stride=2</code>，所以实际是 <b>15 行</b>，
不能直接用头里的 h。</p>

<h2>9. 音频</h2>
<table><tr><th>类型</th><th>格式</th></tr>
<tr><td>音效 <code>AUDIO/*.DWD</code></td><td>DiamondWare Digitized：8-bit 有符号单声道，
采样率在 +0x20（11111 / 11025），数据起点 +0x32（+10 字节 0x69 标记后）</td></tr>
<tr><td>CD 音乐</td><td>44.1 kHz / 16-bit / 立体声，按扇区切片后交给 <code>&lt;audio&gt;</code> 流式播放</td></tr></table>
<p>CD 音轨边界不由 <code>.cue</code> 决定：cue 的 <code>INDEX 01</code> 比音乐实际起点晚 1.0–1.85 秒，
直接用会把下一首的开头带进来。播放器用的是按静音间隙实测出来的边界表。</p>

<h2>10. 开场动画（FLC）</h2>
<p><code>OPEN.PAT</code> 和 <code>MARK.PAT</code> 不是图集，是 <b>Autodesk FLC</b> 动画
（魔数 <code>0xAF12</code>）：OPEN 690 帧、MARK 57 帧，都是 640×480、100 ms/帧。</p>
<p>顶栏的「视频 OPEN / 视频 MARK」可以直接播放，左侧缩略图每 10 帧一张，点一下就跳过去。</p>
<pre>每帧 = 4 字节长度 + 0xF1FA + chunk 数 + 8 字节保留
chunk 4  调色板（增量式：组数 → 每组 跳过/数量/RGB）
chunk 7  DELTA（Fastgraph 自家语法）：
         WORD 本块行数
         每行: WORD 包数
           每包: BYTE 跳过像素 / BYTE op
                 op&lt;0x80 → 字面量 op 个 16 位字
                 op&gt;0x80 → 用下一个 16 位字填充 (0x100-op) 个字</pre>
<p>解码器在 <code>flc.js</code>，纯 JS 实现：浏览器里实时解码，不需要 Python、不需要任何后端。</p>`;
}

'''
lang_start = src.index("/* ================= 简 / 繁 ================= */")
lang_end = src.index("/* ================= 启动 ================= */")
LANG_BLOCK = src[lang_start:lang_end]          # 语言切换代码，替换时要保留

src = src[:start] + new_algo + LANG_BLOCK + src[end:]

# ---------- 2) 顶部说明去掉开发用语 ----------
src = src.replace("<title>红楼梦十二金钗 · 素材浏览器</title>",
                  "<title>红楼梦十二金钗 · 素材浏览器</title>")

os.makedirs(REL, exist_ok=True)

# ---------- 3) 注入清单，输出 index.html ----------
man = json.load(open(os.path.join(WS, "manifest.json"), encoding="utf-8"))
items = []
for r in man:
    up = r["name"].upper()
    kind = ("PAT" if up.endswith(".PAT") else "DAT" if up.endswith(".DAT")
            else "FON" if up.endswith(".FON") else "PAL" if up.endswith(".PAL")
            else "SCR" if up.endswith(".SCR") else "AUDIO" if up.endswith(".DWD")
            else "OTHER")
    items.append({"name": r["name"], "size": r["size"], "magic": r["magic"], "kind": kind})

import cue_tracks
out = src.replace("__MANIFEST__", json.dumps(items, ensure_ascii=False, separators=(",", ":")))
out = out.replace("__TRACKS__", json.dumps(cue_tracks.tracks(), separators=(",", ":")))
open(os.path.join(REL, "index.html"), "w", encoding="utf-8").write(out)
print("已生成", os.path.join(REL, "index.html"), len(out), "字节")

for f in ("hlm.js", "iso9660.js", "flc.js"):
    open(os.path.join(REL, f), "wb").write(open(os.path.join(B, f), "rb").read())
    print("已复制", f)
