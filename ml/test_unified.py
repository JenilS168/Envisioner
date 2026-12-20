"""Tests for the new head and its evidence gates. No audit fixtures required."""
import sys
import unittest
from pathlib import Path

import cv2
import numpy as np
import torch

from catalog_symbols import closet_panels
from plan_text import interrupted_rule
from sheet_fusion import confirm_stairs, jamb_match, merge_pane_halves, reconcile_symbols
from unified_symbols import decode, load_sheet, sheet_items

ML=Path(__file__).resolve().parent
sys.path.insert(0,str(ML/"training"))
from build_unified import Index, check, fingerprints
from vector_pages import KINDS, NEG, STYLES, render


class UnifiedTests(unittest.TestCase):
    def test_group_pixel_perceptual_exclusion(self):
        im=np.random.default_rng(14).integers(0,256,(92,85,3),dtype=np.uint8)
        digest,hashes=fingerprints(im)
        index=Index()
        self.assertTrue(index.add("layout",digest,hashes))
        self.assertFalse(index.add("layout","other",[123]))
        self.assertFalse(index.add("another",digest,[123]))
        self.assertFalse(index.add("rotation",*fingerprints(np.rot90(im))))
        self.assertFalse(index.add("almost","x",[hashes[0]^31]))
        self.assertFalse(index.add("negative",*fingerprints(255-im)))

    def test_rendered_labels(self):
        seen=set()
        for i,style in enumerate(STYLES*3):
            im,objs=render(1410001+i,style)
            self.assertEqual(im.shape,(320,320,3))
            check(objs)
            seen.update(o["kind"] for o in objs)
        self.assertEqual(seen,set(KINDS+NEG))

    def test_frozen_model_and_single_forward(self):
        net,kinds,cuts=load_sheet()
        self.assertEqual(kinds,KINDS)
        self.assertEqual(set(cuts),set(KINDS))
        calls=[]
        handle=net.register_forward_hook(lambda *args:calls.append(1))
        try:
            self.assertEqual(sheet_items(np.full((193,287),255,np.uint8)),[])
        finally:
            handle.remove()
        self.assertEqual(len(calls),1)

    def test_decode_peak_orientation(self):
        a=torch.full((1,11,5,5),-20.)
        a[0,0,1,1:3]=torch.tensor([4.,7.])
        a[0,1:5,1,2]=0
        a[0,8,1,2]=a[0,10,1,2]=6.
        p,=decode(a,("sofa","U"))[0]
        self.assertEqual((p["cx"],p["cy"],p["angle"],p["kind"]),(10,6,270,"U"))

    def test_opening_sweep_and_adjacent_panes(self):
        p=dict(kind="swing",angle=90,cx=40,cy=40,width=20,height=20)
        mark=dict(bbox_orig_px=dict(x1=49,x2=51,y1=30,y2=50))
        self.assertTrue(jamb_match(p,mark))
        self.assertFalse(jamb_match(dict(p,angle=270),mark))
        def window(x,signal):
            box=dict(x1=x,x2=x+24,y1=10,y2=14)
            return dict(type="window",evidence=signal,bbox_proc_px=box,bbox_orig_px=box.copy(),
                        centroid_proc_px=dict(x=x+12,y=12),centroid_orig_px=dict(x=x+12,y=12),area_proc_px=95)
        a=window(0,"icon_and_printed_jambs")
        self.assertEqual(len(merge_pane_halves([a,window(26,"icon_and_printed_jambs")])),2)
        joined,=merge_pane_halves([a,window(26,"printed_window_rails")])
        self.assertEqual(joined["centroid_orig_px"]["x"],25)

    def test_no_unverified_stairs(self):
        gray=np.full((100,100),240,np.uint8)
        p=dict(kind="straight",angle=0,score=.99,orientation=.99,calibrated=True,
               cx=50,cy=50,width=60,height=20)
        stairs=[]
        confirm_stairs([p],stairs,gray)
        self.assertEqual(stairs,[])
        flight=dict(cx=50,cy=50,width=20,run=60,stepCount=10,rotation=90,needs_review=True)
        confirm_stairs([p],[flight],gray)
        self.assertTrue(flight["needs_review"])

    def test_fixture_mask_required_and_no_duplicates(self):
        icons=np.zeros((70,70),np.uint8)
        gray=np.full_like(icons,255)
        rooms=np.full_like(icons,6)
        peak=dict(kind="sink",cx=30,cy=30,width=20,height=20,score=.66,
                  calibrated=True,angle=0,orientation=.55)
        furniture=[]
        def run():
            reconcile_symbols([peak],furniture,[],gray,gray,icons,rooms,1.)
        run()
        self.assertFalse(furniture)
        icons[20:40,20:40]=6
        run()
        run()
        self.assertEqual(len(furniture),1)
        self.assertTrue(furniture[0]["needs_review"])

    def test_closets_need_visible_joints_and_backing(self):
        icons=np.zeros((84,84),np.uint8)
        icons[22:42,10:70]=3
        gray=np.full_like(icons,255)
        rooms=np.full_like(icons,5)
        self.assertFalse(list(closet_panels(icons,gray,1,rooms)))
        gray[22:42,[10,30,50,69]]=30
        panels=list(closet_panels(icons,gray,1,rooms))
        self.assertEqual(len(panels),3)
        self.assertTrue(all(o["needs_review"] for o in panels))
        rooms[17:22,10:70]=2
        self.assertTrue(all(not o["needs_review"] for o in closet_panels(icons,gray,1,rooms)))

    def test_scale_requires_ticks_and_independent_doors(self):
        view=np.full((600,800),255,np.uint8)
        view[60:201,30]=view[279:421,30]=40
        view[60,10:50]=view[420,10:50]=50
        doors=[dict(type="door",bbox_orig_px=dict(x1=x,x2=x+80,y1=40,y2=50)) for x in (100,400)]
        def result():
            return interrupted_rule(view,(22,220,38,260),"360",96,doors)
        self.assertEqual(result()["refLengthMeters"],3.6)
        doors[1]=doors[0]
        self.assertIsNone(result())
        view[420]=255
        self.assertIsNone(result())
