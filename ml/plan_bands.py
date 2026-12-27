"""Small dense model for clean line drawings. Channels come in horizontal/vertical pairs."""
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
import torch
from torch import nn

MODEL = Path(__file__).parent / "models" / "phase2" / "plan_bands.pt"


def conv(a, b, stride=1, dilation=1):
    return nn.Sequential(nn.Conv2d(a,b,3,stride,padding=dilation,dilation=dilation,bias=False),
                         nn.BatchNorm2d(b), nn.ReLU(inplace=True))


class PlanBands(nn.Module):
    def __init__(self):
        super().__init__()
        self.high = nn.Sequential(conv(1,16,2),conv(16,16))
        self.low = nn.Sequential(conv(16,32,2),conv(32,32),conv(32,32,dilation=2),
                                 conv(32,32,dilation=2),conv(32,32))
        self.decode = nn.Sequential(conv(48,24),conv(24,24),nn.Conv2d(24,24,1),nn.PixelShuffle(2))

    def forward(self,x):
        a = self.high(x)
        b = self.low(a)
        return self.decode(torch.cat((a,nn.functional.interpolate(b,scale_factor=2)),dim=1))


@lru_cache(maxsize=1)
def predictor():
    model = PlanBands()
    model.load_state_dict(torch.load(MODEL, map_location="cpu", weights_only=True))
    model.eval()
    for layer in model.modules():
        if isinstance(layer,nn.Sequential) and isinstance(layer[0],nn.Conv2d) and isinstance(layer[1],nn.BatchNorm2d):
            layer[0] = torch.nn.utils.fuse_conv_bn_eval(layer[0],layer[1])
            layer[1] = nn.Identity()
    return model.to(memory_format=torch.channels_last)


@torch.inference_mode()
def predict_bands(gray):
    scale = 256/max(gray.shape)
    resized = cv2.resize(gray,(max(1,round(gray.shape[1]*scale)),max(1,round(gray.shape[0]*scale))),
                         interpolation=cv2.INTER_AREA if scale<1 else cv2.INTER_LINEAR)
    h,w = resized.shape
    canvas = np.zeros((256,256),np.float32)
    canvas[:h,:w] = 1-resized/255
    return predictor()(torch.from_numpy(canvas)[None,None])[0,:,:h,:w].sigmoid().numpy(),scale


from band_geometry import solve_bands, tracks, join_offset_hosts, link, split_spans
from band_geometry import _axis_plan as decode_axis


def _axis_plan(gray, scale):
    return decode_axis(gray,scale,predict_bands)


def band_plan(gray, scale):
    return solve_bands(gray,scale,predict_bands,axis_plan=_axis_plan)
