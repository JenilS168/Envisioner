"""Train the independent CPU symbol verifier on local exemplars and generated flights."""
import sys
from pathlib import Path
import cv2
import numpy as np

ML = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ML))
from symbol_model import CLASSES, MODEL, features, kernel


def stair(rng):
    w, h = rng.integers(17, 53), rng.integers(35, 100)
    im = np.full((h, w), 255, np.uint8)
    color = int(rng.integers(70, 225))
    gap = int(rng.integers(4, 10))
    for y in range(2, h-1, gap):
        cv2.line(im, (1,y), (w-2,y), color, 1)
    for x in (1,w-2):
        cv2.line(im, (x,1), (x,h-2), color, 1)
    if rng.random() < .5:
        cv2.arrowedLine(im,(w//2,h-5),(w//2,5),color,1)
    return im


def dataset(seed, count):
    rng = np.random.default_rng(seed)
    symbols = {k: [] for k in CLASSES}
    for p in sorted((ML / "symbols").glob("*.png")):
        symbols[p.stem.split("_")[0]].append(cv2.imread(str(p),0))
    backgrounds = [cv2.imread(str(ML / "regression/complex_review" / (x+".png")),0)
                   for x in ("compact","color")]
    rows, labels = [], []
    for label,kind in enumerate(CLASSES):
        for _ in range(count * (3 if label == 0 else 1)):
            if kind == "stairs":
                image = stair(rng)
            elif kind == "background":
                page = backgrounds[rng.integers(len(backgrounds))]
                x,y = rng.integers(0,page.shape[1]-90),rng.integers(0,page.shape[0]-90)
                image = page[y:y+rng.integers(18,86),x:x+rng.integers(18,86)]
            else:
                image = symbols[kind][rng.integers(len(symbols[kind]))]
            image = np.rot90(image, rng.integers(4)).copy()
            h,w = image.shape
            matrix = cv2.getRotationMatrix2D((w/2,h/2),rng.uniform(-4,4),rng.uniform(.86,1.09))
            matrix[:,2] += rng.uniform(-.045,.045,2)*[w,h]
            image = cv2.warpAffine(image,matrix,(w,h),borderValue=255)
            if rng.random()<.5:
                image = cv2.GaussianBlur(image,(3,3),.6)
            rows.append(features(image))
            labels.append(label)
    return np.stack(rows),np.asarray(labels,np.int32)


if __name__ == "__main__":
    x,y = dataset(2811,220)
    indices = np.random.default_rng(82).choice(len(y), 384, replace=False)
    centers = x[indices]
    design = kernel(x, centers)
    weights = np.linalg.solve(design.T @ design + .018*np.eye(len(centers)), design.T @ np.eye(len(CLASSES))[y])
    MODEL.parent.mkdir(exist_ok=True)
    np.savez_compressed(MODEL, centers=centers, weights=weights.astype(np.float32))
    test,labels = dataset(947,40)
    with np.load(MODEL) as data:
        pred = (kernel(test,data["centers"]) @ data["weights"]).argmax(1)
    print("Train patches:",len(y),"Held-out augmentation seed:",sum(pred==labels),"/",len(labels))
    print("Model:",MODEL)
