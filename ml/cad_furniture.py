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
        rgba = image.convert("RGBA")
        return Image.alpha_composite(Image.new("RGBA", rgba.size, "white"), rgba).convert("RGB")
    return image.convert("RGB")


def plan_input(image):
    gray = np.asarray(paper_rgb(image).convert("L"))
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
    def __init__(self):
        super().__init__()
        self.fine = nn.Sequential(block(1, 16, 2), block(16, 24, 2), block(24, 24))
        self.medium = nn.Sequential(block(24, 32, 2), block(32, 32))
        self.coarse = nn.Sequential(block(32, 48, 2), block(48, 48), block(48, 48))
        self.head = nn.Sequential(block(24+32+48, 40), nn.Conv2d(40, len(KINDS)+4, 1))
        nn.init.constant_(self.head[-1].bias[:len(KINDS)], -3)

    def forward(self, x):
        fine = self.fine(x)
        medium = self.medium(fine)
        coarse = self.coarse(medium)
        return self.head(torch.cat([fine, F.interpolate(medium, size=fine.shape[-2:]),
                                    F.interpolate(coarse, size=fine.shape[-2:])], 1))


def infer(model, canvas, scale, thresholds):
    device = next(model.parameters()).device
    tensor = torch.from_numpy(canvas.copy()).to(device).float()[None, None] / 255
    with torch.inference_mode():
        out = model(1-tensor)[0]
        prob = out[:4].sigmoid()
        peaks = prob == F.max_pool2d(prob, 3, 1, 1)
        valid = peaks & (prob >= prob.new_tensor(thresholds)[:, None, None])
        classes, y, x = torch.where(valid)
        scores = prob[classes, y, x]
        indices = scores.argsort(descending=True)[:100]
        classes, y, x, scores = classes[indices], y[indices], x[indices], scores[indices]
        width, height = out[4:6, y, x].clamp(-1, 4).exp() * STRIDE/scale
        cx, cy = (torch.stack([x,y]) + out[6:8, y, x].sigmoid()) * STRIDE/scale
        rows = torch.stack([classes, scores, cx, cy, width, height]).T.cpu().tolist()
    return [dict(type=KINDS[int(k)], score=round(score,4), cx=cx, cy=cy, width=w, height=h,
                 rotation=90 if w>h else 0, needs_review=True, evidence="cad_furniture")
            for k,score,cx,cy,w,h in rows]


@lru_cache(maxsize=1)
def production_model():
    data = torch.load(WEIGHTS, map_location="cpu", weights_only=True)
    model = FurnitureNet()
    model.load_state_dict(data["model"])
    return model.eval(), data["thresholds"], data["automatic"]


def suggestions(image):
    model, thresholds, automatic = production_model()
    canvas, scale = plan_input(image)
    items = [item for item in infer(model, canvas, scale, thresholds)
             if item["cx"] < image.width and item["cy"] < image.height]
    for item in items:
        item["needs_review"] = item["score"] < automatic[KINDS.index(item["type"])]
    return items
