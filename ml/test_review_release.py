import unittest
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from opening_alignment import align_openings
from stair_detection import detect_stairs
from turning_stairs import detect_turns
from furniture_detection import merge_suggestions
from wallgraph import build_wall_graph


class ReviewReleaseTests(unittest.TestCase):
    def test_long_wall_crossing_near_end_stays_connected(self):
        _,_,stats = build_wall_graph([[50,60,310,60],[240,52,240,160]],snap_px=3,min_len_px=2)
        self.assertEqual(stats.degree_hist.get(4),1)

    def test_uncorroborated_sofa_is_optional(self):
        sofa = dict(type="sofa",cx=10,cy=20,width=8,height=4,needs_review=False)
        candidate, = merge_suggestions([sofa],[])
        self.assertTrue(candidate["needs_review"])
        confirmed, = merge_suggestions([sofa],[dict(sofa,evidence="cad_furniture")])
        self.assertFalse(confirmed["needs_review"])

    def test_select_jambs_on_neighboring_host(self):
        gray = np.full((70,120),255,np.uint8)
        gray[27:31,10:101] = 70
        gray[33:37,10:101] = 70
        gray[33:37,42:65] = 255
        walls = [dict(x1=10,x2=100,y1=y,y2=y) for y in (29,35)]
        icon = dict(type="door",centroid_orig_px=dict(x=48,y=30),
                    bbox_orig_px=dict(x1=38,x2=62,y1=28,y2=35))
        door, = align_openings([icon],walls,gray,1)
        self.assertEqual(door["centroid_orig_px"],dict(x=53.,y=35.))

    def test_landing_and_both_l_arms_follow_page_rotation(self):
        gray = np.full((640,640),255,np.uint8)
        for y in range(120,185,8):
            cv2.line(gray,(120,y),(152,y),40,1)
        for x in range(156,221,8):
            cv2.line(gray,(x,188),(x,220),40,1)
        cv2.line(gray,(119,220),(153,220),50,2)
        for view,angle in ((gray,0),(np.rot90(gray).copy(),270)):
            stair, = detect_turns(view)
            self.assertEqual(stair["type"],"l_shape")
            self.assertEqual(stair["turnDirection"],"right")
            self.assertEqual(stair["rotation"],angle)
            self.assertTrue(stair["needs_review"])

    def test_real_dashed_return_stair(self):
        path = Path(__file__).parent / "regression/style_review/plan6.png"
        with Image.open(path) as im:
            turn, = detect_stairs(im)
        self.assertEqual(turn["type"],"u_shape")
        self.assertTrue(turn["needs_review"])
        box=turn["sourceBox"]
        self.assertLess(box["x"],204)
        self.assertGreater(box["x"]+box["width"],250)
