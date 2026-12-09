"""Train an additional verifier on furniture composites and printed structural clutter."""
import sys
from pathlib import Path

import cv2
import numpy as np

ML = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ML))
from dense_symbols import appearances
from furniture_verifier import KINDS, MODEL
from symbol_model import features, kernel


def samples(paths, seed):
    rng = np.random.default_rng(seed)
    rows,labels = [],[]
    bank = appearances()
    for path in paths:
        page = cv2.imread(str(path),cv2.IMREAD_GRAYSCALE)
        ink_y,ink_x = np.where(page<160)
        for i in range(24):
            size = int(rng.integers(25,74))
            anchor = rng.integers(len(ink_x))
            x = np.clip(ink_x[anchor]-rng.integers(size),0,page.shape[1]-size)
            y = np.clip(ink_y[anchor]-rng.integers(size),0,page.shape[0]-size)
            patch = page[y:y+size,x:x+size].copy()
            label = 0
            if i%2:
                kind,_,symbol,_ = bank[rng.integers(len(bank))]
                sprite = np.rot90(symbol,rng.integers(4)).copy()
                sprite = cv2.resize(sprite,(size,size),interpolation=cv2.INTER_AREA)
                transform = cv2.getRotationMatrix2D((size/2,size/2),rng.uniform(-5,5),rng.uniform(.87,1.08))
                sprite = cv2.warpAffine(sprite,transform,(size,size),borderValue=255)
                # Keep faint wall or annotation traces behind the printed symbol.
                patch = np.minimum(255-(255-patch)*rng.uniform(0,.23),sprite)
                label = KINDS.index(kind)
            contrast = rng.uniform(.22,1.)
            patch=np.clip(rng.uniform(185,255)-(255-patch)*contrast,0,255).astype(np.uint8)
            rows.append(features(patch))
            labels.append(label)
    return np.stack(rows),np.array(labels)


if __name__ == "__main__":
    pages = sorted((ML/"training/synth_v2_20261125").glob("*_image.png"))
    train,y = samples(pages[:400],612)
    test,truth = samples(pages[400:],151)
    centers = train[np.random.default_rng(717).choice(len(y),512,replace=False)]
    design = kernel(train,centers)
    weights = np.linalg.solve(design.T@design+.04*np.eye(len(centers)),design.T@np.eye(len(KINDS))[y])
    np.savez_compressed(MODEL, centers=centers,weights=weights.astype(np.float32))
    pred = (kernel(test,centers)@weights).argmax(1)
    print("Fit pages",len(pages[:400]),"held-out pages",len(pages[400:]),"training patches",len(y),
          "correct held-out patches",int((pred==truth).sum()),"/",len(truth))
