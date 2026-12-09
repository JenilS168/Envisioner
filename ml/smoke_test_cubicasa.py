"""
CubiCasa5K Inference Smoke Test — v2 (auto-build from checkpoint)
=================================================================
Builds the model architecture directly from checkpoint key shapes.
No manual architecture duplication needed.
"""

import argparse
import json
import os
import sys
import time

import sys
import os
sys.path.insert(0, os.path.dirname(__file__))

import cv2
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from PIL import Image
from collections import OrderedDict
from hg_furukawa_original_raw import hg_furukawa_original


# ============================================================================
# 1. RESIDUAL BLOCK (the only repeated building block)
# ============================================================================

class Residual(nn.Module):
    def __init__(self, numIn, numOut):
        super().__init__()
        self.numIn = numIn
        self.numOut = numOut
        self.bn = nn.BatchNorm2d(numIn)
        self.relu = nn.ReLU(inplace=True)
        self.conv1 = nn.Conv2d(numIn, numOut // 2, bias=True, kernel_size=1)
        self.bn1 = nn.BatchNorm2d(numOut // 2)
        self.conv2 = nn.Conv2d(numOut // 2, numOut // 2, bias=True, kernel_size=3, stride=1, padding=1)
        self.bn2 = nn.BatchNorm2d(numOut // 2)
        self.conv3 = nn.Conv2d(numOut // 2, numOut, bias=True, kernel_size=1)
        if numIn != numOut:
            self.conv4 = nn.Conv2d(numIn, numOut, bias=True, kernel_size=1)

    def forward(self, x):
        residual = x
        out = self.bn(x)
        out = self.relu(out)
        out = self.conv1(out)
        out = self.bn1(out)
        out = self.relu(out)
        out = self.conv2(out)
        out = self.bn2(out)
        out = self.relu(out)
        out = self.conv3(out)
        if self.numIn != self.numOut:
            residual = self.conv4(x)
        return out + residual


# ============================================================================
# 2. BUILD MODEL FROM CHECKPOINT STATE DICT
# ============================================================================

def residual_from_sd(sd, prefix):
    """Create a Residual block with dimensions matching the state dict."""
    w1 = sd[f'{prefix}.conv1.weight']  # (numOut//2, numIn, 1, 1)
    w3 = sd[f'{prefix}.conv3.weight']  # (numOut, numOut//2, 1, 1)
    numIn = w1.shape[1]
    numOut = w3.shape[0]
    return Residual(numIn, numOut)


class CubiCasaModel(nn.Module):
    """
    Faithful reconstruction of the CubiCasa5K model from checkpoint.
    
    Architecture (from checkpoint keys):
    - conv1_ (3→64, 7×7, stride 2) + bn1 + relu
    - r01 (64→128) + pool
    - r02 (128→128) 
    - r03 (128→128)
    - r04 (128→256)
    
    Hourglass (4 levels, each level has up path + down path):
    Level 1: r11_a, r11_b (up) | r12_a, r12_b (down after pool)
             r13_a (up low3) | r13_b (256→512 at bottom)
    Level 2: r21_a, r21_b | r22_a, r22_b | r23_a, r23_b
    Level 3: r31_a, r31_b | r32_a, r32_b | r33_a, r33_b  
    Level 4: r41_a, r41_b | r42_a, r42_b | r43_a, r43_b
             r44_a (256→512), r45_a (512→512)
    
    Upsample path: upsample4, upsample3, upsample2, upsample1 (all 512→512 ConvTranspose stride 2)
    Plus skip-connection residuals: r4_, r3_, r2_
    
    Head: conv2_ (512→512) + bn2 + conv3_ (512→256) + bn3 + conv4_ (256→44)
    Final upsample: upsample (44→44 ConvTranspose stride 4)
    Sigmoid on channels 0-20
    """
    
    def __init__(self, state_dict):
        super().__init__()
        sd = state_dict
        
        # Stem
        self.conv1_ = nn.Conv2d(3, 64, kernel_size=7, stride=2, padding=3, bias=True)
        self.bn1 = nn.BatchNorm2d(64)
        self.relu = nn.ReLU(inplace=True)
        
        # Initial residuals
        self.r01 = residual_from_sd(sd, 'r01')  # 64→128
        self.pool = nn.MaxPool2d(kernel_size=2, stride=2)
        self.r02 = residual_from_sd(sd, 'r02')  # 128→128
        self.r03 = residual_from_sd(sd, 'r03')  # 128→128
        self.r04 = residual_from_sd(sd, 'r04')  # 128→256
        
        # Hourglass - Level 1 (top)
        self.r11_a = residual_from_sd(sd, 'r11_a')  # 256→256 up
        self.r11_b = residual_from_sd(sd, 'r11_b')  # 256→256 up
        self.r12_a = residual_from_sd(sd, 'r12_a')  # 256→256 down
        self.r12_b = residual_from_sd(sd, 'r12_b')  # 256→256 down
        self.r13_a = residual_from_sd(sd, 'r13_a')  # 256→256 up after bottom
        self.r13_b = residual_from_sd(sd, 'r13_b')  # 256→512 bottom
        
        # Hourglass - Level 2
        self.r21_a = residual_from_sd(sd, 'r21_a')
        self.r21_b = residual_from_sd(sd, 'r21_b')
        self.r22_a = residual_from_sd(sd, 'r22_a')
        self.r22_b = residual_from_sd(sd, 'r22_b')
        self.r23_a = residual_from_sd(sd, 'r23_a')
        self.r23_b = residual_from_sd(sd, 'r23_b')
        
        # Hourglass - Level 3
        self.r31_a = residual_from_sd(sd, 'r31_a')
        self.r31_b = residual_from_sd(sd, 'r31_b')
        self.r32_a = residual_from_sd(sd, 'r32_a')
        self.r32_b = residual_from_sd(sd, 'r32_b')
        self.r33_a = residual_from_sd(sd, 'r33_a')
        self.r33_b = residual_from_sd(sd, 'r33_b')
        
        # Hourglass - Level 4 (deepest)
        self.r41_a = residual_from_sd(sd, 'r41_a')
        self.r41_b = residual_from_sd(sd, 'r41_b')
        self.r42_a = residual_from_sd(sd, 'r42_a')
        self.r42_b = residual_from_sd(sd, 'r42_b')
        self.r43_a = residual_from_sd(sd, 'r43_a')
        self.r43_b = residual_from_sd(sd, 'r43_b')
        self.r44_a = residual_from_sd(sd, 'r44_a')  # 256→512
        self.r45_a = residual_from_sd(sd, 'r45_a')  # 512→512
        
        # Upsample (ConvTranspose2d at each level)
        self.upsample4 = nn.ConvTranspose2d(512, 512, kernel_size=2, stride=2, bias=True)
        self.upsample3 = nn.ConvTranspose2d(512, 512, kernel_size=2, stride=2, bias=True)
        self.upsample2 = nn.ConvTranspose2d(512, 512, kernel_size=2, stride=2, bias=True)
        self.upsample1 = nn.ConvTranspose2d(512, 512, kernel_size=2, stride=2, bias=True)
        
        # Skip connection residuals
        self.r4_ = residual_from_sd(sd, 'r4_')   # 512→512
        self.r3_ = residual_from_sd(sd, 'r3_')   # 512→512
        self.r2_ = residual_from_sd(sd, 'r2_')   # 512→512
        
        # Output head
        self.conv2_ = nn.Conv2d(512, 512, kernel_size=1, bias=True)
        self.bn2 = nn.BatchNorm2d(512)
        self.relu2 = nn.ReLU(inplace=True)
        self.conv3_ = nn.Conv2d(512, 256, kernel_size=1, bias=True)
        self.bn3 = nn.BatchNorm2d(256)
        self.relu3 = nn.ReLU(inplace=True)
        self.conv4_ = nn.Conv2d(256, 44, kernel_size=1, bias=True)
        self.upsample = nn.ConvTranspose2d(44, 44, kernel_size=4, stride=4, bias=True)
        
        self.sigmoid = nn.Sigmoid()
    
    def forward(self, x):
        # Stem
        x = self.conv1_(x)
        x = self.bn1(x)
        x = self.relu(x)
        
        x = self.r01(x)
        x = self.pool(x)
        x = self.r02(x)
        x = self.r03(x)
        x = self.r04(x)  # → 256 channels
        
        # Hourglass encoding (top-down)
        # Level 1
        skip1 = self.r11_a(x)
        skip1 = self.r11_b(skip1)
        
        x = self.pool(x)
        x = self.r12_a(x)
        x = self.r12_b(x)
        
        # Level 2
        skip2 = self.r21_a(x)
        skip2 = self.r21_b(skip2)
        
        x = self.pool(x)
        x = self.r22_a(x)
        x = self.r22_b(x)
        
        # Level 3
        skip3 = self.r31_a(x)
        skip3 = self.r31_b(skip3)
        
        x = self.pool(x)
        x = self.r32_a(x)
        x = self.r32_b(x)
        
        # Level 4 (deepest)
        skip4 = self.r41_a(x)
        skip4 = self.r41_b(skip4)
        
        x = self.pool(x)
        x = self.r42_a(x)
        x = self.r42_b(x)
        
        # Bottom
        x = self.r43_a(x)
        x = self.r43_b(x)   # 256→512
        x = self.r44_a(x)   # 256→512  
        x = self.r45_a(x)   # 512→512
        
        # Hourglass decoding (bottom-up)
        # Level 4 up
        x = self.upsample4(x)
        if x.shape[2:] != skip4.shape[2:]:
            x = F.interpolate(x, size=skip4.shape[2:], mode='nearest')
        x = x + self.r4_(self.r13_b(skip4))  # skip has 256 channels, r13_b→512
        
        # Level 3 up  
        x = self.upsample3(x)
        if x.shape[2:] != skip3.shape[2:]:
            x = F.interpolate(x, size=skip3.shape[2:], mode='nearest')
        x = x + self.r3_(self.r23_b(skip3))
        
        # Level 2 up
        x = self.upsample2(x)
        if x.shape[2:] != skip2.shape[2:]:
            x = F.interpolate(x, size=skip2.shape[2:], mode='nearest')
        x = x + self.r2_(self.r33_b(skip2))
        
        # Level 1 up
        x = self.upsample1(x)
        if x.shape[2:] != skip1.shape[2:]:
            x = F.interpolate(x, size=skip1.shape[2:], mode='nearest')
        x = x + self.r13_a(skip1)  # r13_a is 256→256, but x is 512...
        
        # Head
        out = self.conv2_(x)
        out = self.bn2(out)
        out = self.relu2(out)
        out = self.conv3_(out)
        out = self.bn3(out)
        out = self.relu3(out)
        out = self.conv4_(out)
        out = self.upsample(out)
        
        # Heatmap channels through sigmoid
        out[:, :21] = self.sigmoid(out[:, :21])
        return out


# ============================================================================
# 3. ALTERNATIVE: DIRECT LOAD WITHOUT ARCHITECTURE RECONSTRUCTION
#    Load checkpoint as raw state_dict, run as functional forward pass
# ============================================================================

def build_model_from_checkpoint(checkpoint_path, device='cpu'):
    """
    Load checkpoint into the reference hg_furukawa_original architecture (strict=True).
    The checkpoint keys match this architecture's attribute names exactly.
    """
    print(f"Loading checkpoint from: {checkpoint_path}")
    t0 = time.time()
    checkpoint = torch.load(checkpoint_path, map_location=device, weights_only=False)
    load_time = time.time() - t0
    print(f"Checkpoint loaded in {load_time:.2f}s")
    print(f"Checkpoint keys: {list(checkpoint.keys())}")
    print(f"Epoch: {checkpoint.get('epoch', '?')}, Best loss: {checkpoint.get('best_loss', '?')}")

    sd = checkpoint['model_state']
    n_classes = sd['conv4_.bias'].shape[0]  # 44 from checkpoint
    print(f"n_classes from checkpoint: {n_classes}")

    model = hg_furukawa_original(n_classes=n_classes)

    # strict=True: any mismatch is a real bug, not silently hidden
    result = model.load_state_dict(sd, strict=True)
    print("All keys matched perfectly (strict=True).")

    model.to(device)
    model.eval()
    n_params = sum(p.numel() for p in model.parameters())
    print(f"Model loaded. Parameters: {n_params:,}")

    return model, load_time


# ============================================================================
# 4. CLASS DEFINITIONS AND VISUALIZATION (same as v1)
# ============================================================================

ROOM_CLASSES = [
    "Background", "Outdoor", "Wall", "Kitchen", "Living Room",
    "Bedroom", "Bath", "Hallway", "Railing", "Storage", "Garage", "Other rooms"
]

ICON_CLASSES = [
    "Empty", "Window", "Door", "Closet", "Electr. Appl.",
    "Toilet", "Sink", "Sauna bench", "Fire Place", "Bathtub", "Chimney"
]

ROOM_COLORS = [
    (0,0,0), (0,200,0), (100,100,100), (255,165,0), (0,191,255),
    (138,43,226), (0,255,255), (255,255,0), (128,0,128), (139,69,19),
    (128,128,128), (192,192,192),
]

ICON_COLORS = [
    (0,0,0), (0,0,255), (255,0,0), (139,69,19), (255,255,0),
    (0,255,255), (255,0,255), (128,128,0), (255,140,0), (0,128,128),
    (128,0,0),
]


def preprocess_image(img_path, target_size=256):
    original = Image.open(img_path).convert('RGB')
    orig_w, orig_h = original.size
    scale = target_size / max(orig_w, orig_h)
    new_w = int(orig_w * scale)
    new_h = int(orig_h * scale)
    resized = original.resize((new_w, new_h), Image.BILINEAR)
    pad_w = ((new_w + target_size - 1) // target_size) * target_size
    pad_h = ((new_h + target_size - 1) // target_size) * target_size
    padded = Image.new('RGB', (pad_w, pad_h), (255, 255, 255))
    padded.paste(resized, (0, 0))
    img_np = np.array(padded, dtype=np.float32) / 255.0
    mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
    std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
    img_np = (img_np - mean) / std
    tensor = torch.from_numpy(img_np.transpose(2, 0, 1)).unsqueeze(0)
    scale_info = {
        'orig_w': orig_w, 'orig_h': orig_h,
        'resized_w': new_w, 'resized_h': new_h,
        'padded_w': pad_w, 'padded_h': pad_h,
        'scale': scale,
    }
    return tensor, original, scale_info


def decode_predictions(output, scale_info):
    pred = output[0]
    heatmaps = pred[:21]
    rooms_logits = pred[21:33]
    icons_logits = pred[33:44]
    rw, rh = scale_info['resized_w'], scale_info['resized_h']
    heatmaps = heatmaps[:, :rh, :rw]
    rooms_logits = rooms_logits[:, :rh, :rw]
    icons_logits = icons_logits[:, :rh, :rw]
    return {
        'room_seg': rooms_logits.argmax(dim=0).cpu().numpy(),
        'icon_seg': icons_logits.argmax(dim=0).cpu().numpy(),
        'heatmaps': heatmaps.cpu().numpy(),
        'rooms_logits': rooms_logits.cpu().numpy(),
        'icons_logits': icons_logits.cpu().numpy(),
    }


def colorize_segmentation(seg, color_map):
    h, w = seg.shape
    rgb = np.zeros((h, w, 3), dtype=np.uint8)
    for class_id, color in enumerate(color_map):
        rgb[seg == class_id] = color
    return rgb


def create_overlay(original_img, seg_rgb, alpha=0.5):
    orig = np.array(original_img.resize((seg_rgb.shape[1], seg_rgb.shape[0]), Image.BILINEAR))
    mask = seg_rgb.sum(axis=2) > 0
    blended = orig.copy()
    blended[mask] = (orig[mask].astype(float) * (1-alpha) + seg_rgb[mask].astype(float) * alpha).astype(np.uint8)
    return blended


def create_wall_overlay(original_img, room_seg):
    h, w = room_seg.shape
    wall_mask = (room_seg == 2).astype(np.uint8)
    orig = np.array(original_img.resize((w, h), Image.BILINEAR))
    overlay = orig.copy()
    overlay[wall_mask == 1, 0] = np.minimum(overlay[wall_mask == 1, 0].astype(int) + 150, 255).astype(np.uint8)
    overlay[wall_mask == 1, 1] = (overlay[wall_mask == 1, 1] * 0.4).astype(np.uint8)
    overlay[wall_mask == 1, 2] = (overlay[wall_mask == 1, 2] * 0.4).astype(np.uint8)
    return overlay, wall_mask


def create_opening_overlay(original_img, icon_seg):
    h, w = icon_seg.shape
    door_mask = (icon_seg == 2).astype(np.uint8)
    window_mask = (icon_seg == 1).astype(np.uint8)
    orig = np.array(original_img.resize((w, h), Image.BILINEAR))
    overlay = orig.copy()
    overlay[door_mask == 1] = [255, 50, 50]
    overlay[window_mask == 1] = [50, 50, 255]
    return overlay, door_mask, window_mask


def create_junction_overlay(original_img, heatmaps, threshold=0.3):
    h, w = heatmaps.shape[1], heatmaps.shape[2]
    orig = np.array(original_img.resize((w, h), Image.BILINEAR))
    overlay = orig.copy()
    jmax = heatmaps.max(axis=0)
    pts = np.where(jmax > threshold)
    for y, x in zip(pts[0], pts[1]):
        cv2.circle(overlay, (x, y), 3, (0, 255, 0), -1)
    return overlay, len(pts[0])


def create_contact_sheet(images, titles, output_path, suptitle=''):
    n = len(images)
    cols = min(3, n)
    rows = (n + cols - 1) // cols
    fig, axes = plt.subplots(rows, cols, figsize=(6*cols, 5*rows))
    axes = np.array(axes).flatten() if hasattr(axes, 'flatten') else [axes]
    for i, (img, title) in enumerate(zip(images, titles)):
        axes[i].imshow(img)
        axes[i].set_title(title, fontsize=10)
        axes[i].axis('off')
    for i in range(n, len(axes)):
        axes[i].axis('off')
    if suptitle:
        fig.suptitle(suptitle, fontsize=13, fontweight='bold')
    plt.tight_layout()
    plt.savefig(output_path, dpi=150, bbox_inches='tight')
    plt.close()


# ============================================================================
# 5. MAIN PIPELINE
# ============================================================================

def run_inference(model, img_path, output_dir, device='cpu'):
    basename = os.path.splitext(os.path.basename(img_path))[0]
    img_dir = os.path.join(output_dir, basename)
    os.makedirs(img_dir, exist_ok=True)

    print(f"\n{'='*60}")
    print(f"Processing: {img_path}")

    tensor, original, scale_info = preprocess_image(img_path, target_size=256)
    print(f"  Original: {scale_info['orig_w']}x{scale_info['orig_h']}")
    print(f"  Resized:  {scale_info['resized_w']}x{scale_info['resized_h']}")
    print(f"  Padded:   {scale_info['padded_w']}x{scale_info['padded_h']}")
    print(f"  Tensor:   {tuple(tensor.shape)}")

    original.save(os.path.join(img_dir, '01_original.png'))

    tensor = tensor.to(device)
    t0 = time.time()
    with torch.no_grad():
        output = model(tensor)
    inference_time = time.time() - t0
    print(f"  Inference time: {inference_time:.2f}s")
    print(f"  Output tensor: {tuple(output.shape)}")

    predictions = decode_predictions(output, scale_info)
    room_seg = predictions['room_seg']
    icon_seg = predictions['icon_seg']
    heatmaps = predictions['heatmaps']

    print(f"\n  Room segmentation ({room_seg.shape}):")
    for i in range(len(ROOM_CLASSES)):
        c = int((room_seg == i).sum())
        if c > 0:
            print(f"    {ROOM_CLASSES[i]:20s}: {c:8d} px ({c/room_seg.size*100:5.1f}%)")

    print(f"\n  Icon segmentation ({icon_seg.shape}):")
    for i in range(len(ICON_CLASSES)):
        c = int((icon_seg == i).sum())
        if c > 0:
            print(f"    {ICON_CLASSES[i]:20s}: {c:8d} px ({c/icon_seg.size*100:5.1f}%)")

    for thr in [0.3, 0.5, 0.7]:
        print(f"  Junctions (thr={thr}): {int((heatmaps.max(axis=0) > thr).sum())}")

    # Visualizations
    room_rgb = colorize_segmentation(room_seg, ROOM_COLORS)
    Image.fromarray(room_rgb).save(os.path.join(img_dir, '02_room_seg.png'))

    room_overlay = create_overlay(original, room_rgb, alpha=0.5)
    Image.fromarray(room_overlay).save(os.path.join(img_dir, '03_room_overlay.png'))

    wall_overlay, wall_mask = create_wall_overlay(original, room_seg)
    Image.fromarray(wall_overlay).save(os.path.join(img_dir, '04_wall_overlay.png'))
    wall_pct = wall_mask.sum() / wall_mask.size * 100

    icon_rgb = colorize_segmentation(icon_seg, ICON_COLORS)
    Image.fromarray(icon_rgb).save(os.path.join(img_dir, '05_icon_seg.png'))

    opening_overlay, door_mask, window_mask = create_opening_overlay(original, icon_seg)
    Image.fromarray(opening_overlay).save(os.path.join(img_dir, '06_opening_overlay.png'))

    junction_overlay, n_junctions = create_junction_overlay(original, heatmaps, threshold=0.3)
    Image.fromarray(junction_overlay).save(os.path.join(img_dir, '07_junction_overlay.png'))

    print(f"  Wall pixels: {int(wall_mask.sum())} ({wall_pct:.1f}%)")
    print(f"  Door pixels: {int(door_mask.sum())}, Window pixels: {int(window_mask.sum())}")
    print(f"  Junction points (thr=0.3): {n_junctions}")

    # Contact sheet
    orig_r = np.array(original.resize((scale_info['resized_w'], scale_info['resized_h']), Image.BILINEAR))
    create_contact_sheet(
        [orig_r, wall_overlay, room_overlay, opening_overlay, junction_overlay, icon_rgb],
        ['Original', 'Wall Evidence', 'Room Prediction', 'Door/Window', f'Junctions ({n_junctions})', 'Icon Seg'],
        os.path.join(img_dir, '08_contact_sheet.png'),
        suptitle=f'{basename} — CubiCasa5K'
    )

    np.savez_compressed(os.path.join(img_dir, 'raw_predictions.npz'),
        room_seg=room_seg, icon_seg=icon_seg, heatmaps=heatmaps,
        rooms_logits=predictions['rooms_logits'], icons_logits=predictions['icons_logits'])

    metadata = {
        'image_path': os.path.abspath(img_path),
        'scale_info': scale_info,
        'inference_time_s': round(inference_time, 3),
        'device': device,
        'output_shape': list(output.shape),
        'wall_pixel_count': int(wall_mask.sum()),
        'wall_pixel_pct': round(float(wall_pct), 2),
        'door_pixel_count': int(door_mask.sum()),
        'window_pixel_count': int(window_mask.sum()),
        'junction_count_0.3': int(n_junctions),
        'room_classes': {ROOM_CLASSES[i]: int((room_seg==i).sum()) for i in range(len(ROOM_CLASSES)) if (room_seg==i).sum()>0},
        'icon_classes': {ICON_CLASSES[i]: int((icon_seg==i).sum()) for i in range(len(ICON_CLASSES)) if (icon_seg==i).sum()>0},
    }
    with open(os.path.join(img_dir, 'metadata.json'), 'w') as f:
        json.dump(metadata, f, indent=2)

    return metadata


def main():
    parser = argparse.ArgumentParser(description='CubiCasa5K Inference Smoke Test v2')
    parser.add_argument('--checkpoint', required=True)
    parser.add_argument('--images', nargs='+', required=True)
    parser.add_argument('--output', default='smoke_test_output')
    parser.add_argument('--device', default='cpu', choices=['cpu', 'cuda'])
    args = parser.parse_args()
    os.makedirs(args.output, exist_ok=True)

    model, load_time = build_model_from_checkpoint(args.checkpoint, args.device)

    all_meta = []
    for img_path in args.images:
        if not os.path.isfile(img_path):
            print(f"WARNING: File not found: {img_path}")
            continue
        meta = run_inference(model, img_path, args.output, args.device)
        meta['model_load_time_s'] = round(load_time, 3)
        all_meta.append(meta)

    summary = {
        'checkpoint': os.path.abspath(args.checkpoint),
        'device': args.device, 'load_time_s': round(load_time, 3),
        'torch_version': torch.__version__, 'python': sys.version,
        'images': all_meta,
    }
    with open(os.path.join(args.output, 'summary.json'), 'w') as f:
        json.dump(summary, f, indent=2)

    print(f"\n{'='*60}")
    print(f"Outputs saved to: {os.path.abspath(args.output)}")


if __name__ == '__main__':
    main()
