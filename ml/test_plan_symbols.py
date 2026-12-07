import unittest
from pathlib import Path

import numpy as np
from PIL import Image

from opening_alignment import align_openings
from stair_detection import detect_stairs
from structural_lines import supported_tips

REVIEW = Path(__file__).parent / "regression"


class SymbolConversionTests(unittest.TestCase):
    def test_printed_gap_and_solid_wall(self):
        gray = np.full((80, 140), 255, np.uint8)
        gray[37:44, 5:135] = 60
        wall = dict(x1=5, y1=40, x2=134, y2=40)
        candidate = dict(centroid_orig_px=dict(x=63, y=41),
                         bbox_orig_px=dict(x1=52, y1=38, x2=76, y2=43))
        self.assertEqual(align_openings([candidate], [wall], gray, 1), [])
        gray[37:44, 53:73] = 255
        refined, = align_openings([candidate], [wall], gray, 1)
        self.assertEqual(refined["centroid_orig_px"], dict(x=62.5, y=40))
        self.assertEqual(refined["bbox_orig_px"]["x2"], 72)

    def test_short_tip_needs_printed_support(self):
        gray = np.full((60, 80), 255, np.uint8)
        icons = np.zeros_like(gray)
        segments = [[5, 30, 40, 30], [40, 30, 72, 30], [40, 30, 40, 15]]
        self.assertEqual(supported_tips(segments, gray, icons), segments[:2])
        gray[15:30, 40] = 75
        self.assertEqual(supported_tips(segments, gray, icons), segments)

    def test_window_rails_between_jambs(self):
        gray = np.full((60, 100), 255, np.uint8)
        gray[27:34, 4:96] = 36
        gray[27:34, 40:63] = 255
        wall = dict(x1=4, y1=30, x2=95, y2=30)
        self.assertFalse(align_openings([], [wall], gray, 1))
        gray[27:34:3, 40:63] = 120
        window, = align_openings([], [wall], gray, 1)
        self.assertEqual(window["type"], "window")
        self.assertEqual(window["centroid_orig_px"], dict(x=51, y=30))
        self.assertEqual(len(align_openings([window], [wall], gray, 1)), 1)

    def test_stairs_follow_flight_axis(self):
        with Image.open(REVIEW / "complex_review" / "stairs.png") as page:
            flight, = detect_stairs(page)
            turned, = detect_stairs(page.transpose(Image.Transpose.ROTATE_90))
            self.assertLess(abs(flight["cx"] - 253), 10)
            self.assertLess(abs(flight["cy"] - 245), 10)
            self.assertLess(abs(turned["cx"] - flight["cy"]), 10)
            self.assertLess(abs(turned["cy"] - (page.width-flight["cx"])), 10)
            self.assertEqual((flight["rotation"], turned["rotation"]), (90, 0))
            self.assertGreaterEqual(flight["stepCount"], 7)

    def test_no_stairs_on_compact_or_stepped_drawing(self):
        for name in ("compact", "stepped"):
            with self.subTest(name=name), Image.open(REVIEW / "symbol_review" / (name + ".png")) as image:
                self.assertEqual(detect_stairs(image), [])


if __name__ == "__main__":
    unittest.main()
