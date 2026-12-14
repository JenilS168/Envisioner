"""Local tests for trained model integrity, routing, coordinates and review gates."""
from hashlib import sha256
from pathlib import Path
import unittest

import cv2
import numpy as np
import torch

from cad_furniture import catalog_plus, fixture_supported
from plan_bands import band_plan, link, predict_bands, split_spans
from regression.container_peak import clean_control
from window_strips import separate_glazing


class TrainedCandidateTests(unittest.TestCase):
    def test_clean_plan_with_printed_jambs(self):
        edges,marks=band_plan(np.asarray(clean_control()),2)
        self.assertEqual(len(edges),5)
        self.assertEqual(sorted(m["type"] for m in marks),["door","window","window"])
        for mark in marks:
            for axis in ("x","y"):
                self.assertAlmostEqual(2*mark["centroid_orig_px"][axis],mark["centroid_proc_px"][axis])

    def test_frozen_and_candidate_files_match_manifests(self):
        models = Path(__file__).parent/"models"
        for path in [models/"SHA256SUMS",models/"phase2/SHA256SUMS",models/"phase2/SHA256SUMS.v11"]:
            for line in path.read_text().splitlines():
                digest,name = line.split()
                self.assertEqual(sha256((path.parent/name).read_bytes()).hexdigest(),digest,name)

    def test_chairs_and_sofas_cannot_be_added_by_extra_head(self):
        model,kinds,cuts=catalog_plus()
        self.assertFalse(model.training)
        self.assertGreater(cuts[kinds.index("chair")],1)
        self.assertGreater(cuts[kinds.index("sofa")],1)
        self.assertTrue({k for k,t in zip(kinds,cuts) if t<1}=={"table","wardrobe","sink","toilet"})

    def test_oval_character_needs_a_fixture_detail(self):
        image=np.full((48,48),255,np.uint8)
        mark=dict(type="toilet",cx=24,cy=24,width=14,height=26)
        cv2.ellipse(image,(24,24),(7,13),0,0,360,0,1)
        self.assertFalse(fixture_supported(image,1,mark))
        cv2.line(image,(17,17),(31,17),0,1)
        self.assertTrue(fixture_supported(image,1,mark))
        self.assertTrue(fixture_supported(image.T,1,dict(mark,width=26,height=14)))
        self.assertFalse(fixture_supported(image,1,dict(mark,height=14)))

    def test_clean_model_outputs_and_rejects_tinted_paper(self):
        gray=np.full((128,256),255,np.uint8)
        cv2.rectangle(gray,(7,12),(239,107),22,4)
        maps,scale=predict_bands(gray)
        self.assertEqual(maps.shape,(6,128,256))
        self.assertEqual(scale,1.)
        self.assertTrue(np.isfinite(maps).all())
        self.assertIsNone(band_plan(np.minimum(gray,235),2))
        self.assertIsNone(band_plan(np.full_like(gray,255),2))
        self.assertIsNone(band_plan(np.zeros((40,220),np.uint8),2))

    def test_snap_near_only(self):
        edges=[[[30,3,44,.97]],[[46,31,96,.99],[13,37,69,.99]]]
        link(edges)
        self.assertEqual(edges[0][0][:3],[30,3,46])
        self.assertEqual(edges[1][0][:3],[46,30,96])
        self.assertEqual(edges[1][1][:3],[13,37,69])

    def test_split_merged_windows_requires_rails(self):
        scores=np.zeros((50,80),np.float32)
        scores[20:23,10:60]=.95
        ink=np.zeros_like(scores,dtype=np.uint8)
        self.assertEqual(len(list(split_spans(scores,ink,False))),1)
        ink[19:24:4,10:33]=1
        ink[19:24:4,37:60]=1
        rows=list(split_spans(scores,ink,False))
        self.assertEqual(len(rows),2)
        self.assertLess(rows[0][2],rows[1][1])

    def test_mullions_do_not_duplicate_the_full_span(self):
        for vertical in (True,False):
            image=np.full((50,200),255,np.uint8)
            image[17:24:6,20:170]=0
            image[15:25,69:72]=0
            image[15:25,119:122]=0
            def mark(a,b,evidence):
                x,y,u,v=(15,a,25,b) if vertical else (a,15,b,25)
                return dict(type="window",evidence=evidence,bbox_orig_px=dict(x1=x,x2=u,y1=y,y2=v),
                            centroid_orig_px=dict(x=(x+u)/2,y=(y+v)/2),area_proc_px=200)
            parent=mark(20,170,"icon_segmentation_argmax")
            child=mark(20,70,"printed_window_rails")
            result=separate_glazing([parent,child],image.T if vertical else image,.5)
            self.assertEqual(len(result),3)
            axis="y" if vertical else "x"
            self.assertEqual([v["centroid_orig_px"][axis] for v in result],[45,95,145])
            self.assertEqual([v["centroid_proc_px"][axis] for v in result],[22.5,47.5,72.5])
            self.assertEqual(separate_glazing([parent],image,.5),[parent])
            self.assertEqual(separate_glazing([parent,child],image,1),[parent,child])


if __name__=="__main__":
    torch.set_num_threads(2)
    unittest.main()
