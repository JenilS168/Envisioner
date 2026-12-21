"""CubiCasa input normalization. Input is RGB in the 0..255 range."""
import numpy as np
from PIL import Image


def normalize_canvas(image):
    """Invert only a dominant, uniform dark paper colour extending to the edges."""
    sample = image.resize((192,192),Image.Resampling.NEAREST)
    sample = np.asarray(sample.convert("RGB") if sample.mode=="L" else sample)
    border = np.concatenate((sample[:5],sample[-5:],sample[:,:5].transpose(1,0,2),
                             sample[:,-5:].transpose(1,0,2))).reshape(-1,3).astype(float)
    paper = np.median(border,axis=0)
    if (paper.max()>115 or (np.abs(border-paper).max(1)<16).mean()<.78
            or (np.abs(sample-paper).max(2)<16).mean()<.48):
        return image,False
    luma = np.array([.299,.587,.114])
    background = paper @ luma
    contrast = np.percentile(sample @ luma,98)-background
    if contrast<40:
        return image,False
    lookup = np.clip(255-(np.arange(256)-background)*230/contrast,0,255)
    return image.convert('L').point(lookup.round().tolist()).convert('RGB'),True


def normalize_rgb(image):
    rgb = np.asarray(image, dtype=np.float32)
    return (2.0 * (rgb / 255.0) - 1.0).transpose(2, 0, 1)
