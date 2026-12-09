"""
validate_pilot.py — Inspect all 10 synthetic pilot samples.

Checks:
  - Image shape, dtype, value range
  - room_seg class indices against expected set
  - icon_seg class indices against expected set
  - Wall pixels present and labelled as class 2
  - Door/window pixels present and labelled correctly
  - Layout variety (grid dimensions differ across samples)
  - Saves overlay images for visual inspection

Output:
  - Console pass/fail per check
  - Overlay images in synth_pilot/overlays/
"""
import os, sys, argparse
import numpy as np

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError:
    sys.exit("Pillow not installed")

parser = argparse.ArgumentParser(description="Validate synthetic pilot labels")
parser.add_argument("--data_dir", default=os.path.join(os.path.dirname(__file__), "synth_pilot"),
                    help="Directory produced by synth_generator.py")
args = parser.parse_args()

PILOT_DIR   = os.path.abspath(args.data_dir)
OVERLAY_DIR = os.path.join(PILOT_DIR, "overlays")
# Discover N_SAMPLES dynamically
N_SAMPLES   = len([f for f in os.listdir(PILOT_DIR) if f.endswith("_image.png")]) if os.path.isdir(PILOT_DIR) else 0

ROOM_BACKGROUND = 0
ROOM_WALL       = 2
ICON_EMPTY      = 0
ICON_WINDOW     = 1
ICON_DOOR       = 2

VALID_ROOM_CLASSES = set(range(12)) | {255}   # 0–11
VALID_ICON_CLASSES = set(range(11))   # 0–10

# Colour map for room_seg overlays (BGR→RGB for PIL display)
ROOM_COLORS = {
    0:  (220, 220, 220),  # Background
    1:  (100, 180, 100),  # Outdoor
    2:  ( 30,  30,  30),  # Wall
    3:  (200, 100,  50),  # Kitchen
    4:  ( 80, 150, 220),  # Living
    5:  (180,  80, 180),  # Bed
    6:  ( 50, 180, 200),  # Bath
    7:  (200, 180,  50),  # Corridor
    8:  (150, 200, 150),  # Railing
    9:  (200, 150,  80),  # Storage
    10: (120, 120, 200),  # Garage
    11: (160, 160, 160),  # Undefined
}

ICON_COLORS = {
    0: (0,   0,   0  ),  # Empty — transparent
    1: (255, 200,  50),  # Window — yellow
    2: (255,  80,  80),  # Door — red
}

ROOM_NAMES = {
    0:"BG", 1:"Out", 2:"Wall", 3:"Kit", 4:"Liv", 5:"Bed",
    6:"Bath", 7:"Corr", 8:"Rail", 9:"Stor", 10:"Gar", 11:"Undef"
}

os.makedirs(OVERLAY_DIR, exist_ok=True)

PASS = "✓"
FAIL = "✗"
errors = []

def check(cond, msg):
    sym = PASS if cond else FAIL
    print(f"  {sym} {msg}")
    if not cond:
        errors.append(msg)

# Track layout grid dimensions for variety check
layouts_seen = []

for i in range(N_SAMPLES):
    prefix = os.path.join(PILOT_DIR, f"{i:04d}")
    img_path  = f"{prefix}_image.png"
    room_path = f"{prefix}_room_seg.png"
    icon_path = f"{prefix}_icon_seg.png"

    print(f"\n--- Sample {i:04d} ---")

    # --- File existence ---
    for p in [img_path, room_path, icon_path]:
        check(os.path.exists(p), f"file exists: {os.path.basename(p)}")
    if not all(os.path.exists(p) for p in [img_path, room_path, icon_path]):
        continue

    # --- Load ---
    img      = np.array(Image.open(img_path).convert("RGB"))
    room_seg = np.array(Image.open(room_path).convert("L"))
    icon_seg = np.array(Image.open(icon_path).convert("L"))

    H, W = img.shape[:2]

    # --- Shapes match ---
    check(room_seg.shape == (H, W), f"room_seg shape={room_seg.shape} matches image {H}×{W}")
    check(icon_seg.shape == (H, W), f"icon_seg shape={icon_seg.shape} matches image {H}×{W}")

    # --- Image value range ---
    check(img.dtype == np.uint8, f"image dtype=uint8, got {img.dtype}")
    check(img.min() >= 0 and img.max() <= 255, f"image range [0,255]")

    # --- room_seg class indices valid ---
    room_classes = set(int(v) for v in np.unique(room_seg))
    invalid_room = room_classes - VALID_ROOM_CLASSES
    check(len(invalid_room) == 0, f"room_seg only valid indices: found {sorted(room_classes)}")

    # --- Wall pixels labelled as class 2 ---
    wall_px = int((room_seg == ROOM_WALL).sum())
    check(wall_px > 100, f"wall pixels present (class 2): {wall_px}px")

    # --- Room pixels present (not all background/wall) ---
    non_struct = room_classes - {ROOM_BACKGROUND, ROOM_WALL}
    check(len(non_struct) > 0, f"room classes present: {sorted(non_struct)}")

    # --- icon_seg class indices valid ---
    icon_classes = set(int(v) for v in np.unique(icon_seg))
    invalid_icon = icon_classes - VALID_ICON_CLASSES
    check(len(invalid_icon) == 0, f"icon_seg only valid indices: found {sorted(icon_classes)}")

    # --- Door pixels present (class 2 in icon_seg) ---
    door_px = int((icon_seg == ICON_DOOR).sum())
    check(door_px > 0, f"door pixels present (icon class 2): {door_px}px")

    # --- Window pixels present (class 1 in icon_seg) ---
    win_px = int((icon_seg == ICON_WINDOW).sum())
    check(win_px > 0, f"window pixels present (icon class 1): {win_px}px")

    # --- Wall pixels in image are dark (should be black=0) ---
    wall_mask = (room_seg == ROOM_WALL)
    if wall_mask.any():
        wall_img_vals = img[wall_mask]
        wall_mean = wall_img_vals.mean()
        check(wall_mean < 80, f"wall pixels are dark in image (mean={wall_mean:.1f})")

    # --- Room pixels in image are light (background ~255) ---
    bg_mask = (room_seg == ROOM_BACKGROUND)
    if bg_mask.any():
        bg_mean = img[bg_mask].mean()
        check(bg_mean > 200, f"background pixels are light in image (mean={bg_mean:.1f})")

    # --- icon_seg door pixels coincide with image dark regions (door arcs) ---
    door_mask = (icon_seg == ICON_DOOR)
    if door_mask.any():
        door_img_vals = img[door_mask]
        door_mean = door_img_vals.mean()
        # Door arcs are drawn in black on white; some arc pixels may be white if
        # the arc is thin — check that at least SOME door-labelled pixels are dark
        dark_door_frac = float((door_img_vals.mean(axis=-1) < 100).mean())
        check(dark_door_frac > 0,
              f"door icon region has some dark pixels (dark frac={dark_door_frac:.2f})")

    # --- Consistent image/label spatial transform (no size mismatch) ---
    check(H == W == 512, f"image is 512×512, got {H}×{W}")

    # Track room class variety for layout diversity check
    layouts_seen.append((room_seg == ROOM_WALL).tobytes())

    # --- Produce overlay ---
    overlay = Image.fromarray(img).convert("RGBA")
    # Room seg overlay (semi-transparent)
    room_overlay = np.zeros((H, W, 4), dtype=np.uint8)
    for cls, col in ROOM_COLORS.items():
        mask = room_seg == cls
        if cls == ROOM_BACKGROUND or cls == ROOM_WALL:
            continue
        room_overlay[mask] = (*col, 100)
    overlay = Image.alpha_composite(overlay, Image.fromarray(room_overlay, "RGBA"))

    # Icon highlights
    draw = ImageDraw.Draw(overlay)
    door_coords = np.argwhere(icon_seg == ICON_DOOR)
    win_coords  = np.argwhere(icon_seg == ICON_WINDOW)
    # Draw bounding boxes for icon regions
    if len(door_coords):
        y1,x1 = door_coords.min(axis=0); y2,x2 = door_coords.max(axis=0)
        draw.rectangle([x1,y1,x2,y2], outline=(255,80,80,255), width=3)
        draw.text((x1,y1-12), "DOOR", fill=(255,80,80,255))
    if len(win_coords):
        y1,x1 = win_coords.min(axis=0); y2,x2 = win_coords.max(axis=0)
        draw.rectangle([x1,y1,x2,y2], outline=(255,200,50,255), width=3)
        draw.text((x1,y1-12), "WIN", fill=(255,200,50,255))

    overlay.convert("RGB").save(os.path.join(OVERLAY_DIR, f"{i:04d}_overlay.png"))

print(f"\n--- Layout variety check ---")
unique_layouts = len(set(layouts_seen))
print(f"  Unique wall masks across {N_SAMPLES} samples: {unique_layouts}")
check(unique_layouts >= min(N_SAMPLES, 2), f"distinct wall layouts: {unique_layouts}")

# --- Check no unannotated categories treated as background ---
# icon_seg class 0 = Empty (not "background = all unlabelled")
# Room classes 3–11 cover all supported rooms; class 0 is background (exterior/padding)
# Verify no unannotated icons (class 3–10 in icon_seg) appear
all_icon_classes_used = set()
for j in range(N_SAMPLES):
    p = os.path.join(PILOT_DIR, f"{j:04d}_icon_seg.png")
    if os.path.exists(p):
        seg = np.array(Image.open(p).convert("L"))
        all_icon_classes_used |= set(int(v) for v in np.unique(seg))
print(f"\n--- Channel contract check ---")
print(f"  All icon classes appearing in pilot: {sorted(all_icon_classes_used)}")
print(f"  Expected: 0 (Empty), 1 (Window), 2 (Door) only")
unexpected_icon = all_icon_classes_used - {0, 1, 2}
check(len(unexpected_icon) == 0,
      f"no unexpected icon classes (got {sorted(unexpected_icon) if unexpected_icon else 'none'})")

print(f"\n{'='*55}")
if errors:
    print(f"FAILED: {len(errors)} check(s):")
    for e in errors:
        print(f"  {FAIL} {e}")
    sys.exit(1)
else:
    print(f"ALL PILOT CHECKS PASSED — overlays saved to {OVERLAY_DIR}/")

