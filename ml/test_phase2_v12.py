"""Regression checks for the mixed head, scan evidence and OCR coordinates."""
from hashlib import sha256
from pathlib import Path
from unittest import TestCase
from unittest.mock import patch

import numpy as np
from PIL import Image

from cad_furniture import combine_symbols, mixed_model
from opening_alignment import partition_doors, screen_openings
from plan_bands import band_plan, join_offset_hosts
from plan_text import read_plan_text, room_dimensions, repeated_width
from stair_detection import detect_stairs, screen_stairs, verify_directions
from visual_catalog import kitchen_frames
from structural_lines import scan_spans, scan_repairs

HERE=Path(__file__).parent


def rectangle(w,h):
    return [dict(x1=x,y1=y,x2=u,y2=v) for x,y,u,v in
            [(0,0,w,0),(0,0,0,h),(w,0,w,h),(0,h,w,h)]]


class MixedTests(TestCase):
    def test_kitchen_modules_need_context(self):
        cells=[(10,10+i*20,20,20,.97) for i in range(5)]
        frames=[*cells,(75,55,30,90,.98),(74,85,13,13,.74)]
        stove=dict(type="stove",cx=74,cy=25,width=20,height=20)
        self.assertFalse(kitchen_frames(frames,[],[stove],1))
        items=kitchen_frames(frames,[dict(name="Kitchen",cx=34,cy=48)],[stove],1)
        self.assertEqual(sorted(i["type"] for i in items),["kitchen_counter","kitchen_island","sink"])
        self.assertTrue(all(i["needs_review"] for i in items))

    def test_split_host_requires_door_and_supports(self):
        edges=[[10,10,10,80],[80,10,80,80],[10,53,44,53],[48,48,110,48]]
        join_offset_hosts(edges,[],1)
        self.assertEqual(len(edges),4)
        join_offset_hosts(edges,[dict(type="door",centroid_orig_px=dict(x=46,y=48))],1)
        self.assertIn([10,53,80,48],edges)
        self.assertIn([80,48,110,48],edges)

    def test_manifest_and_classes(self):
        folder=HERE/"models/phase2"
        for line in (folder/"SHA256SUMS.v12").read_text().splitlines():
            digest,name=line.split()
            self.assertEqual(sha256((folder/name).read_bytes()).hexdigest(),digest)
        model,kinds,cuts=mixed_model()
        self.assertFalse(model.training)
        self.assertEqual(len(kinds),len(cuts))
        self.assertTrue({"toilet","sink","bed","sofa","fridge","bathtub","shower"}<=set(kinds))

    def test_chair_clusters_and_fixture_agreement(self):
        icons=np.zeros((80,80),np.uint8)
        rooms=icons+6
        canvas=icons+255
        seat=dict(type="chair",score=.96,cx=20,cy=20,width=8,height=8)
        bowl=dict(seat,type="sink",cx=34)
        fixture=dict(bowl,evidence="semantic_fixture",needs_review=True)
        items=combine_symbols([fixture],[seat,dict(seat,cx=13),bowl],rooms,icons,1,canvas,1)
        self.assertEqual(len(items),1)
        self.assertFalse(items[0]["needs_review"])
        self.assertFalse(combine_symbols([], [dict(bowl,score=.54)], rooms,icons,1,canvas,1))

    def test_rotated_band_fallback(self):
        mark={}
        for name,f in (("orig_px",1),("proc_px",2)):
            mark["centroid_"+name]=dict(x=40*f,y=20*f)
            mark["bbox_"+name]=dict(x1=33*f,y1=19*f,x2=47*f,y2=21*f)
        gray=np.full((100,180),255,np.uint8)
        gray[20:30]=0
        with patch("plan_bands._axis_plan",side_effect=[None,([[66,40,94,40]],[mark])]):
            lines,marks=band_plan(gray,2)
        self.assertEqual(lines,[[318,66,318,94]])
        self.assertEqual(marks[0]["bbox_orig_px"],dict(x1=158,y1=33,x2=160,y2=47))
        self.assertEqual(marks[0]["centroid_proc_px"],dict(x=318,y=80))


class PrintTests(TestCase):
    def test_pairs_need_independent_scale_agreement(self):
        examples=[("12'-0\"", "14'-6\"",120,145,3.6576),("3.50","4.20 m",100,120,3.5)]
        for left,right,w,h,length in examples:
            words=[(left,92,20,40,45,54),("×",75,49,40,55,54),(right,92,59,40,86,54)]
            dim,=room_dimensions(words,rectangle(w,h))
            self.assertAlmostEqual(dim["refLengthMeters"],length)
            self.assertFalse(list(room_dimensions(words,rectangle(w,60))))
            self.assertFalse(list(room_dimensions(words,rectangle(w,h)[:-1])))

    def test_repeated_width(self):
        words=[("25'-6\"",55,48,-12,66,-4),("25’",86,53,134,65,144),('-6"',29,67,134,81,144)]
        self.assertIsNone(repeated_width(words[:1],rectangle(100,120)))
        self.assertAlmostEqual(repeated_width(words,rectangle(100,120))["refLengthMeters"],7.7724)

    def test_printed_dimension_across_resolution(self):
        with Image.open(HERE/"fixtures/plan_a_colored_residential.jpg") as original:
            for size in (491,1500,3500,4000):
                with self.subTest(size=size):
                    page=original.resize(tuple(round(n*size/491) for n in original.size))
                    labels,dimensions=read_plan_text(page)
                    self.assertEqual(sorted(x["name"] for x in labels),["Bedroom","Bedroom","Hall"])
                    self.assertTrue(all(0<c["cx"]<page.width and 0<c["cy"]<page.height for c in labels))
                    line=next(r["refLine"] for r in dimensions if abs(r["refLengthMeters"]-12.8016)<.01)
                    self.assertEqual(line["x1"],line["x2"])
                    self.assertAlmostEqual(abs(line["y2"]-line["y1"])/size,.735,delta=.02)


class ScanTests(TestCase):
    def test_suppress_rule_and_unsupported_rails(self):
        rooms=np.full((100,100),4,np.uint8)
        icons=np.zeros_like(rooms)
        spans=[[12,50,75,50]]
        self.assertFalse(list(scan_spans(spans,rooms,icons)))
        rooms[50,10:90]=2
        self.assertEqual(list(scan_spans(spans,rooms,icons)),spans)
        rail=dict(type="window",evidence="printed_window_rails",centroid_proc_px=dict(x=40,y=50),
                  bbox_proc_px=dict(x1=30,y1=48,x2=50,y2=52))
        self.assertFalse(screen_openings([rail],rooms,icons,rooms))
        icons[48:52,30:50]=1
        self.assertEqual(screen_openings([rail],rooms,icons,rooms),[rail])

    def test_interior_jambs(self):
        gray=np.full((80,90),255,np.uint8)
        gray[39:42,10:30]=gray[39:42,52:80]=45
        rooms=np.full_like(gray,4)
        icons=np.zeros_like(gray)
        walls=[dict(x1=10,y1=40,x2=80,y2=40)]
        self.assertFalse(partition_doors([],walls,rooms,icons,gray,1))
        rooms[42:]=5
        item,=partition_doors([],walls,rooms,icons,gray,1)
        self.assertEqual(item["type"],"door")
        self.assertAlmostEqual(item["centroid_proc_px"]["x"],41,delta=1)
        self.assertEqual(len(partition_doors([item],walls,rooms,icons,gray,1)),1)

    def test_unprinted_gap_remains_open(self):
        gray=np.full((80,90),255,np.uint8)
        rooms=np.full_like(gray,4)
        edges=[[10,40,30,40],[30,40,30,65],[60,40,85,40],[60,40,60,65]]
        self.assertFalse(scan_repairs(edges,rooms,rooms*0,gray))

    def test_stairs(self):
        icons=np.zeros((512,512),np.uint8)
        for number,rotation in [(5,90),(6,180)]:
            with Image.open(HERE/f"regression/style_review/plan{number}.png") as page:
                result=screen_stairs(detect_stairs(page),icons+4,icons,1,[])
                self.assertEqual(result[0]["rotation"],rotation)
                self.assertTrue(result[0]["direction_verified"])
                self.assertFalse(result[0]["needs_review"])
        deck=dict(cx=120,cy=120,run=90,width=35,rotation=0)
        self.assertFalse(screen_stairs([deck],icons+1,icons,1,[]))
        self.assertFalse(screen_stairs([deck],icons+4,icons+7,1,[]))

    def test_turn_conflict_cannot_reverse_the_approach(self):
        turn=dict(cx=120,cy=120,run=90,width=35,rotation=0,stepCount=15,type="l_shape")
        page=np.full((240,240),255,np.uint8)
        verify_directions(page,[turn],[("UP",120,75)])
        self.assertTrue(turn["direction_verified"])
        verify_directions(page,[turn],[("DOWN",120,75)])
        self.assertTrue(turn["needs_review"])
        self.assertFalse(turn["direction_verified"])
