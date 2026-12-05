import os as _os
import json,os
B=_os.path.dirname(_os.path.abspath(__file__))
WS=_os.path.dirname(B)
man=json.load(open(os.path.join(WS,"manifest.json"),encoding="utf-8"))
items=[]
for r in man:
    up=r["name"].upper()
    kind=("PAT" if up.endswith(".PAT") else "DAT" if up.endswith(".DAT")
          else "FON" if up.endswith(".FON") else "PAL" if up.endswith(".PAL")
          else "SCR" if up.endswith(".SCR") else "AUDIO" if up.endswith(".DWD")
          else "OTHER")
    items.append({"name":r["name"],"size":r["size"],"magic":r["magic"],"kind":kind})
tpl=open(os.path.join(B,"viewer_template.html"),encoding="utf-8").read()
import cue_tracks
out=tpl.replace("__MANIFEST__", json.dumps(items,ensure_ascii=False,separators=(",",":")))
out=out.replace("__TRACKS__", json.dumps(cue_tracks.tracks(),separators=(",",":")))
open(os.path.join(B,"source_viewer.html"),"w",encoding="utf-8").write(out)
print("页面已生成:",len(items),"个文件")
