import os as _os
import json,os
WS=_os.path.dirname(_os.path.dirname(_os.path.abspath(__file__)))
D=os.path.join(WS,"cd_clean")
want=(".PAT",".DAT",".FON",".PAL",".SCR")
rows=[]
for f in sorted(os.listdir(D)):
    p=os.path.join(D,f)
    if not os.path.isfile(p): continue
    if not f.upper().endswith(want): continue
    b=open(p,"rb").read(4)
    rows.append({"name":f,"size":os.path.getsize(p),"magic":b.hex().upper()})
# 音效：AUDIO/*.DWD（名字带 AUDIO/ 前缀，供页面按子路径取）
A=os.path.join(WS,"game","HLM","AUDIO")
if os.path.isdir(A):
    for f in sorted(os.listdir(A)):
        fp=os.path.join(A,f)
        if not os.path.isfile(fp) or not f.upper().endswith(".DWD"): continue
        b=open(fp,"rb").read(4)
        rows.append({"name":"AUDIO/"+f,"size":os.path.getsize(fp),"magic":b.hex().upper()})

json.dump(rows,open(os.path.join(WS,"manifest.json"),"w",encoding="utf-8"),ensure_ascii=False,indent=1)
print("清单文件数:",len(rows))
for r in rows: print(f'  {r["name"]:14s} {r["size"]:10d} {r["magic"]}')
