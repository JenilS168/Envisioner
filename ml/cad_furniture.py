"""Center-based furniture detector trained on annotated plan drawings."""
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
import torch
from PIL import Image
from torch import nn
from torch.nn import functional as F

KINDS = ("bed", "sofa", "table", "chair")
SIZE = 320
STRIDE = 4
WEIGHTS = Path(__file__).with_name("models") / "cad_furniture.pt"


def paper_rgb(image):
    if "A" in image.getbands() or "transparency" in image.info:
        rgba = image if image.mode=="RGBA" else image.convert("RGBA")
        rgb = Image.new("RGB",rgba.size,"white")
        rgb.paste(rgba,mask=rgba.getchannel("A"))
        return rgb
    return image.convert("RGB")


def plan_input(image):
    gray = np.asarray((image if image.mode=="RGB" else paper_rgb(image)).convert("L"))
    h, w = gray.shape
    scale = SIZE / max(w, h)
    size = (max(1, round(w*scale)), max(1, round(h*scale)))
    view = cv2.resize(gray, size, interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_LINEAR)
    canvas = np.full((SIZE, SIZE), 255, np.uint8)
    canvas[:size[1], :size[0]] = view
    return canvas, scale


def block(a, b, stride=1):
    return nn.Sequential(nn.Conv2d(a, b, 3, stride, 1, bias=False), nn.BatchNorm2d(b), nn.ReLU())


class FurnitureNet(nn.Module):
    def __init__(self, kinds=KINDS):
        super().__init__()
        self.fine = nn.Sequential(block(1, 16, 2), block(16, 24, 2), block(24, 24))
        self.medium = nn.Sequential(block(24, 32, 2), block(32, 32))
        self.coarse = nn.Sequential(block(32, 48, 2), block(48, 48), block(48, 48))
        self.head = nn.Sequential(block(24+32+48, 40), nn.Conv2d(40, len(kinds)+4, 1))
        nn.init.constant_(self.head[-1].bias[:len(kinds)], -3)

    def forward(self, x):
        fine = self.fine(x)
        medium = self.medium(fine)
        coarse = self.coarse(medium)
        return self.head(torch.cat([fine, F.interpolate(medium, size=fine.shape[-2:]),
                                    F.interpolate(coarse, size=fine.shape[-2:])], 1))


def infer(model, canvas, scale, thresholds, kinds=KINDS):
    device = next(model.parameters()).device
    tensor = torch.from_numpy(canvas.copy()).to(device).float()[None, None] / 255
    with torch.inference_mode():
        out = model(1-tensor)[0]
        count = len(kinds)
        prob = out[:count].sigmoid()
        peaks = prob == F.max_pool2d(prob, 3, 1, 1)
        valid = peaks & (prob >= prob.new_tensor(thresholds)[:, None, None])
        classes, y, x = torch.where(valid)
        scores = prob[classes, y, x]
        indices = scores.argsort(descending=True)[:100]
        classes, y, x, scores = classes[indices], y[indices], x[indices], scores[indices]
        width, height = out[count:count+2, y, x].clamp(-1, 4).exp() * STRIDE/scale
        cx, cy = (torch.stack([x,y]) + out[count+2:, y, x].sigmoid()) * STRIDE/scale
        rows = torch.stack([classes, scores, cx, cy, width, height]).T.cpu().tolist()
    return [dict(type=kinds[int(k)], score=round(score,4), cx=cx, cy=cy, width=w, height=h,
                 rotation=90 if w>h else 0, needs_review=True, evidence="cad_furniture")
            for k,score,cx,cy,w,h in rows]


@lru_cache(maxsize=1)
def production_model():
    data = torch.load(WEIGHTS, map_location="cpu", weights_only=True)
    model = FurnitureNet()
    model.load_state_dict(data["model"])
    return model.eval(), data["thresholds"], data["automatic"]


@lru_cache(maxsize=1)
def mixed_model():
    data=torch.load(WEIGHTS.parent/"phase2"/"mixed_symbols.pt",map_location="cpu",weights_only=True)
    model=FurnitureNet(data["kinds"])
    model.load_state_dict(data["model"])
    return model.eval().to(memory_format=torch.channels_last),data["kinds"],data["cuts"]


def box_iou(a,b):
    shared=1.
    for pos,span in (("cx","width"),("cy","height")):
        shared*=max(0,min(p[pos]+p[span]/2 for p in (a,b))-max(p[pos]-p[span]/2 for p in (a,b)))
    return shared/max(.001,a["width"]*a["height"]+b["width"]*b["height"]-shared)


def combine_symbols(existing,peaks,rooms,icons,ratio,canvas,scale):
    """Use independent semantic or shape agreement for automatic admission."""
    from dense_symbols import overlaps
    result=[]
    for item in existing:
        if item["type"]=="chair" and item.get("evidence") in ("cad_furniture","cad_tile"):
            # Ambiguous cushion peaks must have seating context or a second
            # detector and a plausible room. Do not remove worktop seats.
            at_table=any(p["type"] in ("table","desk","dining_set") and
                         abs(p["cx"]-item["cx"])<.62*p["width"]+item["width"] and
                         abs(p["cy"]-item["cy"])<.62*p["height"]+item["height"] for p in existing)
            if not at_table:
                x,y=int(item["cx"]*ratio),int(item["cy"]*ratio)
                if not (0<=x<rooms.shape[1] and 0<=y<rooms.shape[0] and rooms[y,x] in (3,4,5,11)
                        and icons[y,x]==0 and any(p["type"]=="chair" and p["score"]>=.55 and
                        box_iou(p,item)>.42 for p in peaks)):
                    continue
                item=dict(item,needs_review=True)
        result.append(item)
    for item in peaks:
        kind=item["type"]
        x,y=round(item["cx"]*ratio),round(item["cy"]*ratio)
        if not (0<=x<rooms.shape[1] and 0<=y<rooms.shape[0]):
            continue
        room=int(rooms[y,x])
        if room<3 or room==8:
            continue
        match=next((p for p in existing if p["type"]==kind and box_iou(p,item)>=.57),None)
        if match:
            semantic=match.get("evidence")=="semantic_fixture" and kind in ("sink","toilet")
            sofa=kind=="sofa" and match.get("score",0)>=.86 and item["score"]>=.5 and room in (4,11)
            table=kind=="table" and ((item["score"]>=.75 and match.get("score",0)>=.70) or
                (item["score"]>=.45 and match.get("score",0)>=.35 and box_iou(item,match)>.7 and
                 any(p.get("evidence")=="seat_at_worktop" and abs(p["cx"]-item["cx"])<item["width"] and
                     abs(p["cy"]-item["cy"])<item["height"] for p in existing)))
            if sofa or table or (semantic and item["score"]>=.65 and fixture_supported(canvas,scale,item)):
                match.update(needs_review=False,evidence="mixed_agreement")
            continue
        # Low-cut bed and sofa logits are only used to confirm an existing
        # shape. No standalone chair, single cushion or uncalibrated class.
        if kind not in ("table","toilet","wardrobe","sink","tv_console"):
            continue
        if any(overlaps(item,p) for p in result):
            continue
        nearby=icons[max(0,y-5):y+6,max(0,x-5):x+6]
        if kind in ("sink","toilet"):
            if not (nearby==(6 if kind=="sink" else 5)).any() and not (
                    room==6 and item["score"]>=.6 and fixture_supported(canvas,scale,item)):
                continue
        elif kind=="wardrobe":
            if room not in (5,9) and (nearby==3).mean()<.15:
                continue
        elif kind=="tv_console":
            if room!=4 or item["score"]<.60:
                continue
        elif room not in (3,4,11) or item["score"]<.55:
            continue
        item.update(evidence="mixed_symbols",needs_review=True,
                    rotation=90 if (item["height"]>item["width"])!=(kind=="toilet") else 0)
        result.append(item)
    return result


def mixed_items(image,existing,prepared,rooms,icons,ratio,compact=False):
    model,kinds,cuts=mixed_model()
    canvas,scale=prepared
    thresholds=[.45 if k in ("bed","sofa") else cut for k,cut in zip(kinds,cuts)]
    peaks=infer(model,canvas,scale,thresholds,kinds)
    if not compact and max(image.size)>=750:
        # Overlapping context windows for symbols below the full-page stride.
        detail=image.copy() if image.mode=="L" else image.convert("L")
        detail.thumbnail((544,544))
        for y in sorted({0,max(0,detail.height-SIZE)}):
            for x in sorted({0,max(0,detail.width-SIZE)}):
                crop=detail.crop((x,y,min(x+SIZE,detail.width),min(y+SIZE,detail.height)))
                tile=np.full_like(canvas,255)
                tile[:crop.height,:crop.width]=np.asarray(crop)
                factor=max(detail.size)/max(image.size)
                for item in infer(model,tile,factor,[max(.58,t) for t in thresholds],kinds):
                    if not (3<item["cx"]*factor<crop.width-3 and 3<item["cy"]*factor<crop.height-3):
                        continue
                    item["cx"]+=x/factor
                    item["cy"]+=y/factor
                    peaks.append(item)
    result=combine_symbols(existing,sorted(peaks,key=lambda p:-p["score"]),rooms,icons,ratio,canvas,scale)
    for p in result:
        signal=p.get("evidence")
        if signal=="cad_pillow":
            # Require the CAD vote, pillow and a matched bedside pair.
            seats=[q for q in result if q.get("evidence")=="paired_bedside_blocks" and
                   abs(p["cx"]-q["cx"])<p["width"] and abs(p["cy"]-q["cy"])<p["height"]]
            if len(seats)==2:
                for obj in [p,*seats]:
                    obj["needs_review"]=False
        if signal=="burners_and_basin":
            # The island and its inset appliances share a footprint. Only
            # the island is imported by default.
            p["needs_review"]=False
        if signal=="seat_at_worktop" and any(q["type"]=="table" and not q.get("needs_review")
                and abs(q["cx"]-p["cx"])<.86*q["width"] and abs(q["cy"]-p["cy"])<.86*q["height"]
                for q in result):
            p["needs_review"]=False
    return result


def suggestions(image, prepared=None):
    model, thresholds, automatic = production_model()
    canvas, scale = prepared if prepared is not None else plan_input(image)
    items = [item for item in infer(model, canvas, scale, thresholds)
             if item["cx"] < image.width and item["cy"] < image.height]
    for item in items:
        item["needs_review"] = item["score"] < automatic[KINDS.index(item["type"])]
    return items


@lru_cache(maxsize=1)
def catalog_model():
    data = torch.load(WEIGHTS.parent/"phase2"/"catalog_cad.pt",map_location="cpu",weights_only=True)
    kinds = data["kinds"]
    model = FurnitureNet(kinds)
    model.load_state_dict(data["model"])
    return model.eval(), kinds, data["thresholds"]


@lru_cache(maxsize=1)
def catalog_plus():
    data = torch.load(WEIGHTS.parent/"phase2"/"catalog_plus.pt",map_location="cpu",weights_only=True)
    kinds = data["kinds"]
    model = FurnitureNet(kinds)
    model.load_state_dict(data["model"])
    # This fine-tune finds additional fixtures, but individual cushion and
    # chair peaks remain unreliable. Never admit these from this head.
    cuts = [v if name in {"table","wardrobe","sink","toilet"} else 1.01
            for name,v in zip(kinds,data["thresholds"],strict=True)]
    return model.eval(), kinds, cuts


def fixture_supported(canvas,scale,item):
    """A lone 0 or D can look like a bowl. Look for the tank division."""
    if item["type"]!="toilet":
        return True
    cx,cy,w,h=(item[k]*scale for k in ("cx","cy","width","height"))
    if min(w,h)<4 or not 1.25<=max(w,h)/min(w,h)<=3:
        return False
    crop=canvas[max(0,round(cy-h/2)):round(cy+h/2),max(0,round(cx-w/2)):round(cx+w/2)]
    if w>h:
        crop=crop.T
    length,width=crop.shape
    if min(length,width)<4:
        return False
    # Look inside the outline. The ends of an elliptical zero are dark too.
    pad=max(1,round(length*.18))
    edge=max(1,round(width*.23))
    inside=crop[pad:length-pad,edge:width-edge]
    return bool((inside<176).mean(1).max()>=.60)


def supplemental_items(image,existing,prepared=None,context=None):
    from dense_symbols import overlaps
    model,kinds,cuts = catalog_model()
    canvas,scale = prepared if prepared is not None else plan_input(image)
    new = []
    # Keep the original validation thresholds for unassisted detections.
    # Secondary peaks are only hints to the independent shape checks.
    thresholds = dict(zip(kinds,cuts))
    peaks = infer(model,canvas,scale,[min(c,.18) for c in cuts] if context else cuts,kinds)
    for item in peaks:
        if item["score"]<thresholds[item["type"]]:
            continue
        if item["type"] not in ("table","wardrobe","sink") or item["cx"]>=image.width or item["cy"]>=image.height:
            continue
        if not any(overlaps(item,other) for other in (*existing,*new)):
            item["evidence"] = "catalog_cad"
            item["rotation"] = 90 if item["height"]>item["width"] else 0
            new.append(item)
    if context:
        from visual_catalog import proposals
        gray,labels,icons,ratio = context
        new.extend(proposals(gray,peaks,existing+new,labels,icons,ratio))
        extra,classes,limits = catalog_plus()
        for item in infer(extra,canvas,scale,limits,classes):
            if not (0<=item["cx"]<image.width and 0<=item["cy"]<image.height):
                continue
            if not fixture_supported(canvas,scale,item):
                continue
            if any(overlaps(item,other) for other in (*existing,*new)):
                continue
            item.update(evidence="catalog_plus",needs_review=True,
                        rotation=90 if item["height"]>item["width"] else 0)
            new.append(item)
    return new
