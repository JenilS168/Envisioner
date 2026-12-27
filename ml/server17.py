"""Private v17 candidate. Does not import the legacy torch inference stack."""
import argparse
import io
import json
import math
import os
import secrets
import time
from http.server import HTTPServer
import cv2
import numpy as np
from PIL import Image,ImageOps
from conversion_http import ConversionHandler, ALLOWED_ORIGINS, MAX_IMAGE_DIM
from preprocessing import normalize_canvas
from v17_contract import CLASSES, FURNITURE, STAIRS, ROOMS
from fields17 import WEIGHTS, clean,engine,predict
from vector17 import apertures,solve
from text17 import read
from stairs17 import detect_geometric_stairs
from wallgraph import icon_class_names

PIPELINE_VERSION="plan-symbols-17"
CONFIG=json.loads((WEIGHTS/"config.json").read_bytes())
if CONFIG["classes"]!=list(CLASSES):raise ValueError("incompatible class order")
cv2.setNumThreads(1)

def staircase(p,hints):
    a,b=np.array(p["arrow"])
    axis=b-a
    span=max(p["w"],p["h"])
    direction=math.degrees(math.atan2(axis[1],axis[0]))%360
    near={s=="UP" for s,x,y in hints if math.hypot(x-p["cx"],y-p["cy"])<.67*span}
    down=next(iter(near)) is False if len(near)==1 else p["down"]>.5
    reliable=(len(near)==1 or abs(p["down"]-.5)>.37) and len(near)<=1
    aligned=abs((direction-p["rotation"]+90)%180-90)<20
    verified=bool(p["score"]>.74 and p["orientation"]>.76 and np.linalg.norm(axis)>.32*span
                  and reliable and aligned and p["kind"]!="spiral" and (p["cut"]<.35 or len(near)==1))
    rotation=(direction+270+180*down)%360 if verified else (p["rotation"]+270)%360
    return dict(type=p["kind"],cx=p["cx"],cy=p["cy"],run=p["w"],width=p["h"],
                rotation=round(rotation/90)*90%360,stepCount=max(6,min(19,round(5*p["w"]/p["h"]))),
                direction_verified=verified,needs_review=not verified,arrow_orig_px=p["arrow"],
                direction_evidence="arrow_and_text" if verified and near else "oriented_arrow" if verified else "unchecked",
                break_probability=p["cut"],down_probability=p["down"],score=p["score"],symbol_score=p["score"])

def objects(rows,hints,scale,g):
    furniture=[]
    stairs=[]
    for p in rows:
        k=p["kind"]
        if p["score"]<CONFIG["cuts"][k]:continue
        if k in STAIRS:
            if p["score"]<.46 or p["orientation"]<.48:continue
            stairs.append(staircase(p,hints))
        elif k in FURNITURE:
            # Allow fixtures resting against walls; reject only strong wall cores or clear exterior.
            u=int(np.clip(p["cx"]*scale/4,0,g.shape[2]-1))
            v=int(np.clip(p["cy"]*scale/4,0,g.shape[1]-1))
            room_logits=g[8:15,v,u]
            room_probs=np.exp(room_logits-room_logits.max())
            room_probs/=room_probs.sum()
            if g[0,v,u]>2.4 or room_probs[0]>0.78:continue
            min_dim=min(p["w"],p["h"])*(1.0 if p.get("tile") else scale)
            if min_dim<8.0:continue
            a=math.radians(p["rotation"])
            c,s=abs(math.cos(a)),abs(math.sin(a))
            cut=CONFIG["cuts"][k]
            auto_ok=bool(p.get("multiscale") and p["score"]>=max(0.76,cut+0.14))
            # Keep page-aligned footprint for schema 1.1 and add local OBB dimensions.
            furniture.append(dict(type=k,cx=p["cx"],cy=p["cy"],width=p["w"]*c+p["h"]*s,height=p["h"]*c+p["w"]*s,
                        local_width_px=p["w"],local_depth_px=p["h"],rotation=p["rotation"],score=p["score"],
                        orientation=p["orientation"],needs_review=not auto_ok,evidence="oriented_fields",
                        symbol_score=p["score"],room_class=ROOMS[int(room_logits.argmax())]))
    return furniture,stairs

def elapsed(start):
    return round(1000*(time.perf_counter()-start))

def run_inference(image_bytes,filename):
    start=time.perf_counter()
    with Image.open(io.BytesIO(image_bytes)) as src:
        if max(src.size)>MAX_IMAGE_DIM or src.width*src.height>16000000:raise ValueError("image exceeds limit")
        src=ImageOps.exif_transpose(src)
        if src.mode in ("LA","RGBA") or "transparency" in src.info:
            rgba=src.convert("RGBA")
            page=Image.new("RGB",src.size,"white")
            page.paste(rgba,mask=rgba.getchannel("A"))
        else:page=src if src.mode in ("RGB","L") else src.convert("RGB")
        page,inverted=normalize_canvas(page)
        gray=np.asarray(page.convert("L"))
    h,w=gray.shape
    prep=elapsed(start)
    stage=time.perf_counter()
    bands=clean(gray)
    if bands is None:
        g,rows,scale,tiles=predict(gray)
    else:
        g,rows,scale,tiles=None,[],512/max(h,w),0
    inference=elapsed(stage)
    stage=time.perf_counter()
    walls,counts=solve(g,scale,w,h,bands)
    marks=apertures(walls,g,rows,scale,bands)
    for item in marks:
        if "score" in item:item["symbol_score"]=item["score"]
        item.setdefault("ambiguous_types",[])
    warnings=[]
    ocr=time.perf_counter()
    try:
        has_stairs=any(row["kind"] in STAIRS and row["score"]>=.46 for row in rows)
        labels,dimensions,hints=read(page,gray,walls,marks,require_stair_text=has_stairs) if bands is None else ([],[],[])
    except (ImportError,RuntimeError,OSError) as err:
        warnings.append("Plan text unavailable: "+str(err))
        labels,dimensions,hints=[],[],[]
    text_ms=elapsed(ocr)
    furniture,stairs=objects(rows,hints,scale,g)
    if g is not None:
        # Pure-OpenCV geometric stair & arrow verification fallback (zero legacy weights).
        geo_stairs=detect_geometric_stairs(gray,g,scale,hints)
        for gs in geo_stairs:
            if not any(math.hypot(gs["cx"]-s["cx"],gs["cy"]-s["cy"])<max(gs["run"],s["run"],30)*0.6 for s in stairs):
                stairs.append(gs)
    active=[] if g is None else [ROOMS[int(k)] for k in np.unique(g[8:15].argmax(0))]
    counts.update(wall_pixels=0 if g is None else int((g[0]>0).sum())*16,
                  wall_pct=0 if g is None else round(float((g[0]>0).mean())*100,3),room_classes_active=active,
                  opening_candidates_count=len(marks),opening_candidates_before_grouping=len(marks),
                  opening_candidates_ambiguous=0)
    timings=dict(preprocess_ms=prep,inference_ms=inference,extraction_ms=elapsed(stage)-text_ms,
                 total_ms=elapsed(start),ocr_ms=text_ms,ocr_wait_ms=text_ms)
    if os.getenv("ENVISIONER_PROFILE_CPU")=="1":
        print("[CPU stages] "+json.dumps(dict(timings=timings,calls=dict(fields=1+tiles if g is not None else 0,
                bands=int(bands is not None)))),flush=True)
    return dict(schema_version="1.1",run_id=secrets.token_hex(12),provider="Local ML (vector fields)",
        model_checkpoint="fields.onnx",input=dict(filename=filename,original_width=w,original_height=h,
        processing_width=round(w*scale),processing_height=round(h*scale),scale=round(scale,8),
        detail_tiles=tiles,dark_canvas_normalized=inverted,wall_source="plan_bands" if bands else "vector_fields",
        semantic_inference=g is not None,coord_convention="Original image pixels. Processing coordinates equal original times scale."),
        counts=counts,timings=timings,segments_original_px=walls,segments_raw_merged_px=walls,
        opening_candidates=marks,furniture_candidates=furniture,stair_candidates=stairs,room_labels=labels,
        scale_suggestions=dimensions,warnings=warnings,limitations=["Check uncertain openings, fixtures and stair directions."],
        room_segmentation=dict(class_names=ROOMS,note="Interior field at stride four."),
        icon_segmentation=dict(class_names=icon_class_names(),note="Opening IDs retain the schema 1.1 mapping."),
        opening_evidence=dict(door_pixels=0 if g is None else int((g[16]>0).sum())*16,
            window_pixels=0 if g is None else int((g[17]>0).sum())*16,note="Thresholded aperture support."))

class Handler(ConversionHandler):
    convert=staticmethod(run_inference)
    def _handle_health(self):
        self._send_json(dict(status="ready",pipeline_version=PIPELINE_VERSION,model="vector_fields",
                             checkpoint="fields.onnx",device="cpu"))

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--host",default=os.getenv("HOST","127.0.0.1"))
    parser.add_argument("--port",type=int,default=int(os.getenv("PORT",7437)))
    parser.add_argument("--device",choices=["cpu"],default="cpu")
    args=parser.parse_args()
    os.environ["ENVISIONER_MAX_PIXELS"]=str(min(16000000,int(os.getenv("ENVISIONER_MAX_PIXELS",16000000))))
    with HTTPServer((args.host,args.port),Handler) as http:
        engine("fields")
        engine("bands")
        print(f"Local evaluation only. Listening on http://{args.host}:{args.port}",flush=True)
        http.serve_forever()

if __name__=="__main__":
    main()
