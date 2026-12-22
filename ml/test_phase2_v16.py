"""Regression checks for v16 fixture evidence, shading and printed scale."""
import unittest
from unittest.mock import Mock
import cv2
import numpy as np

from plan_text import metres, supported_number, aligned_modules
from sheet_fusion import reconcile_symbols, projecting_sill
from stair_detection import verify_directions
from junctions import clean_junctions
from appliance_marks import laundry_glyph


def opening(kind,x,y,w,h):
    return dict(type=kind,bbox_orig_px=dict(x1=x,y1=y,x2=x+w,y2=y+h))


class CandidateTests(unittest.TestCase):
    def test_two_sided_window_ticks(self):
        gray=np.full((80,80),255,np.uint8)
        icons=np.zeros_like(gray)
        rooms=np.full_like(gray,4)
        center=(40,40)
        line=[(*center,40,4),(*center,40,75)]
        ticks=[(*center,27,40),(*center,52,40)]
        self.assertEqual(clean_junctions(line+ticks,rooms,icons,gray)[0],line+ticks)
        icons[36:44,36:44]=1
        self.assertEqual(clean_junctions(line+ticks,rooms,icons,gray)[0],line)
        self.assertEqual(clean_junctions(line+ticks[:1],rooms,icons,gray)[0],line+ticks[:1])

    def test_broken_laundry_mark(self):
        blank=np.full((40,40),245,np.uint8)
        cv2.line(blank,(5,33),(34,4),80,2)
        self.assertFalse(laundry_glyph(blank))
        blank.fill(245)
        cv2.polylines(blank,[np.array([[7,35],[26,20],[13,20],[32,5]])],False,60,2)
        blank[10:12]=245
        self.assertTrue(laundry_glyph(blank))

    def test_units_and_tick_evidence(self):
        self.assertEqual(metres("350 cm"),3.5)
        self.assertEqual(metres("3500 mm"),3.5)
        self.assertIsNone(metres("350"))
        line=dict(x1=0,y1=15,x2=350,y2=15)
        doors=[opening("door",x,50,90,9) for x in (10,210)]
        self.assertEqual(supported_number("350",95,line,doors),3.5)
        self.assertIsNone(supported_number("350",70,line,doors))
        self.assertIsNone(supported_number("350",95,line,doors[:1]*2))
        doors[0]["ambiguous"]=True
        self.assertIsNone(supported_number("350",95,line,doors))

    def test_module_widths_must_agree(self):
        gray=np.full((200,600),255,np.uint8)
        panes=[]
        for cx,width in ((100,140),(300,70),(500,140)):
            gray[65:79,cx-20:cx+20]=30
            panes.append(opening("window",cx-width//2,100,width,12))
        reader=Mock()
        reader.GetUTF8Text.side_effect=["14X16","7X16","14X16"]
        result=aligned_modules(reader,gray,panes)
        self.assertEqual(result["refLengthMeters"],1.4)
        reader.GetUTF8Text.side_effect=["14X16","8X16","14X16"]
        self.assertIsNone(aligned_modules(reader,gray,panes))

    def test_shaded_second_pass_arrow_and_contradiction(self):
        gray=np.full((160,64),63,np.uint8)
        for y in range(28,138,10):
            cv2.line(gray,(6,y),(58,y),89,1)
        flight=dict(cx=32,cy=80,width=54,run=102,rotation=0,stepCount=10,direction_evidence="unchecked")
        verify_directions(gray,[flight],[("ROOM",32,30)])
        self.assertTrue(flight["needs_review"])
        cv2.line(gray,(32,38),(32,115),131,2)
        cv2.polylines(gray,[np.array([[21,98],[32,117],[43,98]])],False,131,1)
        for token,rotation in (("UP",0),("DN",180)):
            item=flight.copy()
            verify_directions(gray,[item],[(token,32,80)])
            self.assertTrue(item["direction_verified"])
            self.assertEqual(item["rotation"],rotation)
        verify_directions(gray,[flight],[("UP",32,30),("DN",32,30)])
        self.assertTrue(flight["needs_review"])

    def test_review_only_appliance_context(self):
        page=np.full((900,900),255,np.uint8)
        gray=page[::3,::3].copy()
        peak=dict(kind="washer_dryer",score=.36,calibrated=False,cx=150,cy=150,width=60,height=60,angle=90)
        for cls,room,expected in [(4,6,1),(4,3,0),(0,6,0)]:
            icons=np.zeros_like(gray)
            icons[40:60,40:60]=cls
            items=[]
            reconcile_symbols([peak,peak],items,[],page,gray,icons,np.full_like(gray,room),1/3)
            self.assertEqual(len(items),expected)
            if items:
                self.assertTrue(items[0]["needs_review"])
                self.assertEqual(items[0]["type"],"washer_dryer")

    def test_glazed_door_has_depth(self):
        gray=np.full((240,240),255,np.uint8)
        gray[[92,108,116],60:140]=0
        rooms=np.zeros((60,60),np.uint8)
        rooms[:25]=4
        candidate=opening("door",60,92,80,16)
        candidate.update(centroid_proc_px=dict(x=25,y=25),area_proc_px=76)
        self.assertTrue(projecting_sill(gray,rooms,candidate,.25))
        candidate["area_proc_px"]=160
        self.assertFalse(projecting_sill(gray,rooms,candidate,.25))


if __name__=="__main__":
    unittest.main()
