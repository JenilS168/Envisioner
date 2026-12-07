"""CubiCasa input normalization. Input is RGB in the 0..255 range."""
import numpy as np


def normalize_rgb(image):
    rgb = np.asarray(image, dtype=np.float32)
    return (2.0 * (rgb / 255.0) - 1.0).transpose(2, 0, 1)
