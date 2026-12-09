import unittest
from unittest.mock import patch

import numpy as np

from window_strips import has_window_rails, refine_windows, sample_strip


class WindowStripTests(unittest.TestCase):
    def test_only_separated_persistent_rails_recover_a_window(self):
        strip = np.full((33,80),255,np.uint8)
        run = np.arange(6,45)
        strip[13] = 25
        self.assertFalse(has_window_rails(strip,run))
        strip[18] = 25
        self.assertTrue(has_window_rails(strip,run))
        strip[14:18] = 100
        self.assertFalse(has_window_rails(strip,run))
        strip[14:18] = 255
        strip[18,30:58] = 255
        self.assertFalse(has_window_rails(strip,run))

    def test_rectified_vertical_wall_uses_white_padding(self):
        image = np.full((40, 30), 255, np.uint8)
        image[0:31, 2] = 0
        strip = sample_strip(image,np.array([2,0]),np.array([0,1]),30)
        self.assertEqual(strip.shape,(33,67))
        self.assertTrue((strip[16,18:49]==0).all())
        self.assertTrue((strip[:,:18]==255).all())

    def test_original_and_processing_coordinates_agree(self):
        run = (.99,np.array([100.,60.]),np.array([0.,1.]),32.)
        with patch("window_strips.window_runs",return_value=[run,run]):
            found, = refine_windows([],[],None,.5)
        self.assertEqual(found["centroid_proc_px"],{"x":50.,"y":30.})
        box = found["bbox_orig_px"]
        self.assertEqual(box["y2"]-box["y1"],32.)
        self.assertGreater(box["y2"]-box["y1"],box["x2"]-box["x1"])

    def test_only_one_confident_aligned_door_can_change_class(self):
        door = dict(type="door",centroid_orig_px=dict(x=100,y=60))
        run = (.99,np.array([100.,60.]),np.array([1.,0.]),30.)
        with patch("window_strips.window_runs",return_value=[run]):
            found, = refine_windows([door],[],None,1)
            self.assertEqual(found["type"],"window")
            ambiguous = dict(door,ambiguous=True)
            self.assertEqual(refine_windows([ambiguous],[],None,1),[ambiguous])
            self.assertEqual(refine_windows([door,door],[],None,1),[door,door])
        with patch("window_strips.window_runs",return_value=[(.88,*run[1:])]):
            self.assertEqual(refine_windows([door],[],None,1),[door])


if __name__=="__main__":
    unittest.main()
