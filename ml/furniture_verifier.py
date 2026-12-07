"""Second opinion for uncertain furniture candidates before showing them in review."""
from functools import lru_cache
from pathlib import Path

import numpy as np
from symbol_model import features, kernel

MODEL = Path(__file__).with_name("models") / "furniture_review_v2.npz"
KINDS = ("background", "bed", "sofa", "table")


@lru_cache(maxsize=1)
def parameters():
    with np.load(MODEL) as archive:
        return archive["centers"], archive["weights"]


def supported(gray, item):
    cx,cy,w,h = (item[k] for k in ("cx","cy","width","height"))
    patch = gray[max(0,round(cy-h/2)):round(cy+h/2),max(0,round(cx-w/2)):round(cx+w/2)]
    if min(patch.shape)<5:
        return False
    centers,weights = parameters()
    scores = (kernel(features(patch)[None,:],centers) @ weights)[0]
    index = KINDS.index(item["type"])
    return scores[index] >= .64 and scores[index] - np.max(np.delete(scores,index)) >= .30
