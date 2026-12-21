"""v15 synthetic regressions without the evaluation images."""
from hashlib import sha256
from pathlib import Path
import sys
import unittest

import cv2
import numpy as np
from PIL import Image

from appliance_marks import appliance_mark, electrical_fixtures
from junctions import clean_junctions, junction_repairs, add_passages
from stair_detection import shaded_flight_evidence, verify_directions
from window_strips import recover_bays, unsupported_pane

ML=Path(__file__).resolve().parent
sys.path.insert(0,str(ML/"training"))
from scan_pages import degrade


class TransferTests(unittest.TestCase):
    def test_grayscale_and_rgb_give_identical_structure_inputs(self):
        from preprocessing import normalize_canvas
        from server import preprocess
        from plan_text import enlarged_print, soft_monochrome
        from multiscale import detail_regions
        canvas=Image.new("L",(1600,1152),245)
        canvas.paste(42,(265,214,1441,364))
        for src in (canvas,canvas.point(lambda x:255-x)):
            mono,inverted=normalize_canvas(src)
            rgb,expected=normalize_canvas(src.convert("RGB"))
            self.assertEqual(inverted,expected)
            np.testing.assert_array_equal(preprocess(mono)[0].numpy(),preprocess(rgb)[0].numpy())
            gray=np.asarray(mono.convert("L"))
            for fn in (enlarged_print,soft_monochrome):
                self.assertEqual(fn(mono,gray),fn(rgb,gray))
            detail=mono.resize((1024,736),Image.Resampling.LANCZOS).convert("RGB")
            reference=rgb.resize((1024,736),Image.Resampling.LANCZOS)
            np.testing.assert_array_equal(np.asarray(detail),np.asarray(reference))
            rooms=np.full((368,512),2,np.uint8)
            self.assertEqual(detail_regions(detail,rooms,384),detail_regions(reference,rooms,384))

    def test_frozen_parent_and_manifest(self):
        folder=ML/"models/phase2"
        self.assertEqual(sha256((folder/"unified_v14.pt").read_bytes()).hexdigest(),
                         "427e81553b783982a9e3b97c0d91c064cf73089980dc6ab1082ac5b8bb838a91")
        digest,name=(folder/"SHA256SUMS.v15").read_text().split()
        self.assertEqual(name,"unified_v15.pt")
        self.assertEqual(sha256((folder/name).read_bytes()).hexdigest(),digest)

    def test_reproducible_scan_noise(self):
        page=np.full((320,320),255,np.uint8)
        page[18:305,48:53]=35
        scan=degrade(page,105)
        np.testing.assert_array_equal(scan,degrade(page,105))
        self.assertFalse(np.array_equal(scan,degrade(page,106)))
        self.assertLess(scan[35:270,49].mean(),scan[35:270,92].mean()-90)

    def test_electrical_mask_does_not_identify_appliance_by_itself(self):
        rooms=np.full((88,88),3,np.uint8)
        icons=np.zeros_like(rooms)
        icons[23:63,23:63]=4
        gray=np.full_like(icons,248)
        gray[23:63,23:63]=230
        self.assertEqual(electrical_fixtures(icons,rooms,gray,1,[]),[])
        for x in (33,53):
            for y in (33,53):
                cv2.circle(gray,(x,y),6,20,1)
        item,=electrical_fixtures(icons,rooms,gray,1,[])
        self.assertEqual(item["type"],"stove")
        self.assertTrue(item["needs_review"])
        self.assertEqual(electrical_fixtures(icons,rooms,gray,1,[item]),[])
        blank=np.full((40,40),240,np.uint8)
        cv2.line(blank,(2,37),(37,2),55,2)
        self.assertIsNone(appliance_mark(blank))

    def test_no_arrow_from_nosings_or_break(self):
        gray=np.full((160,64),192,np.uint8)
        for y in range(28,138,10):
            cv2.line(gray,(6,y),(58,y),166,1)
        self.assertEqual(shaded_flight_evidence(gray,54,102),(None,False))
        cut=gray.copy()
        cv2.line(cut,(8,64),(56,90),120,2)
        self.assertEqual(shaded_flight_evidence(cut,54,102),(None,True))
        item=dict(cx=32,cy=80,width=54,run=102,rotation=90,stepCount=10)
        verify_directions(cut.T,[item],[])
        self.assertEqual(item["type"],"straight")
        self.assertTrue(item["needs_review"])
        cv2.line(gray,(32,38),(32,115),124,2)
        cv2.polylines(gray,[np.array([[21,98],[32,117],[43,98]])],False,124,1)
        for image,expected in ((gray,1),(gray[::-1],-1)):
            self.assertEqual(shaded_flight_evidence(image,54,102)[0],expected)
            flight=dict(cx=32,cy=80,width=54,run=102,rotation=0,stepCount=10)
            verify_directions(image,[flight],[])
            self.assertTrue(flight["direction_verified"])
            self.assertEqual(flight["rotation"],0 if expected>0 else 180)

    def test_two_supported_jambs_required(self):
        gray=np.full((180,128),255,np.uint8)
        rooms=np.full_like(gray,4)
        icons=np.zeros_like(gray)
        walls=[(64,84,64,170),(10,170,64,170),(64,170,119,170),(10,15,119,15)]
        gray[84:171,62:67]=36
        rooms[84:171,62:67]=2
        self.assertEqual(junction_repairs(walls,rooms,icons,gray),([],[]))
        gray[15:38,62:67]=35
        rooms[15:38,62:67]=2
        edges,portals=junction_repairs(walls,rooms,icons,gray)
        self.assertEqual(len(edges),1)
        result=add_passages([],portals,.5)
        self.assertEqual(len(add_passages(result,portals,.5)),1)
        self.assertEqual(result[0]["evidence"],"opposed_jamb_passage")
        self.assertEqual(result[0]["centroid_orig_px"],dict(x=128,y=121))
        rooms[:,70:]=0
        self.assertEqual(junction_repairs(walls,rooms,icons,gray),([],[]))

    def test_collinear_gap_does_not_swap_endpoints(self):
        walls=[(8,32,36,32),(39,32,78,32)]
        rooms=np.full((96,96),2,np.uint8)
        joined,changed=clean_junctions(walls,rooms,np.zeros_like(rooms),rooms)
        self.assertTrue(changed)
        self.assertEqual(len(set((s[i],s[i+1]) for s in joined for i in (0,2))),3)

    def test_cropped_rail_does_not_sample_beyond_scan(self):
        rooms=np.full((64,64),2,np.uint8)
        for y,drift in ((63,1),(0,-1)):
            walls=[(5,y-5*drift,52,y-3*drift),(2,y,61,y)]
            kept,changed=clean_junctions(walls,rooms,np.ones_like(rooms),rooms)
            self.assertFalse(changed)
            self.assertEqual(kept,walls)

    def test_pane_splitting_requires_independent_posts(self):
        def mark(left,right,evidence):
            item=dict(type="window",evidence=evidence)
            for suffix,scale in (("proc_px",.25),("orig_px",1)):
                item["bbox_"+suffix]=dict(x1=left*scale,x2=right*scale,y1=42*scale,y2=58*scale)
                item["centroid_"+suffix]=dict(x=(left+right)*scale/2,y=50*scale)
            return item
        merged=mark(30,292,"icon_segmentation_argmax")
        part=mark(30,126,"printed_window_rails")
        gray=np.full((100,340),255,np.uint8)
        for x1,x2 in [(30,126),(182,292)]:
            for y in (42,50,58):
                gray[y:y+2,x1:x2]=30
        self.assertEqual(recover_bays([merged,part],gray,.25),[merged,part])
        for x in (30,126,182,292):
            gray[40:61,x:x+2]=30
        panes=recover_bays([merged,part],gray,.25)
        self.assertEqual(len(panes),2)
        self.assertTrue(all(p["evidence"]=="independent_glazing_bays" for p in panes))
        for item in panes:
            self.assertEqual(item["centroid_orig_px"]["x"],4*item["centroid_proc_px"]["x"])
        rooms=np.zeros((40,100),np.uint8)
        self.assertTrue(unsupported_pane(merged,rooms,np.full_like(rooms,255)))
        rooms[16:]=4
        self.assertFalse(unsupported_pane(merged,rooms,np.full_like(rooms,255)))


if __name__=="__main__":
    unittest.main()
