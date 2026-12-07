"""Patch features shared by the trained furniture and stair verifier."""
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np

CLASSES = ("background", "bed", "sofa", "table", "stairs")
MODEL = Path(__file__).with_name("models") / "plan_symbols_v1.npz"
def features(patch):
    gray = cv2.resize(patch, (32, 32), interpolation=cv2.INTER_AREA)
    gray = cv2.normalize(gray, None, 0, 255, cv2.NORM_MINMAX)
    dx = cv2.Sobel(gray, cv2.CV_32F, 1, 0)
    dy = cv2.Sobel(gray, cv2.CV_32F, 0, 1)
    magnitude = np.hypot(dx, dy)
    bins = (np.arctan2(dy, dx) * (8 / np.pi)).astype(int) % 8
    hist = np.stack([np.where(bins == b, magnitude, 0).reshape(4,8,4,8).sum(axis=(1,3))
                     for b in range(8)],axis=-1)
    hog = (hist / (np.linalg.norm(hist,axis=-1,keepdims=True)+1e-5)).ravel()
    appearance = cv2.resize(gray, (12, 12), interpolation=cv2.INTER_AREA).ravel() / 255
    return np.concatenate((hog, appearance - appearance.mean())).astype(np.float32)


def kernel(samples, centers):
    distance = (samples**2).sum(1)[:,None] + (centers**2).sum(1) - 2*samples @ centers.T
    return np.exp(-.10 * np.maximum(distance,0))


@lru_cache(maxsize=1)
def classifier():
    with np.load(MODEL) as data:
        return data["centers"], data["weights"]


def classify(patch):
    centers, weights = classifier()
    scores = kernel(features(patch)[None,:], centers) @ weights
    return CLASSES[int(scores.argmax())]
