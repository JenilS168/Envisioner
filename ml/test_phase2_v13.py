"""Evidence and coordinate regressions for the v13 conversion path."""
from pathlib import Path
from unittest import TestCase

import cv2
import numpy as np
from PIL import Image

from catalog_symbols import tank_direction
from opening_alignment import screen_openings
from plan_text import module_dimension, read_plan_text
from stair_detection import shaded_pointer, spiral_flights
from structural_lines import single_wall_tracks
from visual_catalog import modular_seating
from window_strips import separate_glazing
from server import class_mask
import torch


def opening(l,r,y=50):
    item=dict(type="window",evidence="icon_segmentation_argmax",area_proc_px=r-l)
    for unit,k in (("orig_px",1),("proc_px",.5)):
        item["bbox_"+unit]=dict(x1=l*k,x2=r*k,y1=(y-4)*k,y2=(y+4)*k)
        item["centroid_"+unit]=dict(x=k*(r+l)/2,y=k*y)
    return item


class EvidenceTests(TestCase):
    def test_cpu_decoder_keeps_padding_and_ties(self):
        logits=torch.randn(12,32,32,generator=torch.Generator().manual_seed(79))[:,:30,:21]
        logits[:,4,6]=1
        np.testing.assert_array_equal(class_mask(logits),logits.argmax(0).numpy())

    def test_scale_needs_units_and_independent_agreement(self):
        text=[("10x21",95,45,17,74,27),("15x21",90,160,17,204,27),("M",89,208,17,218,27)]
        apertures=[opening(20,100),opening(120,240)]
        self.assertIsNone(module_dimension(text[:-1],apertures))
        self.assertIsNone(module_dimension(text,apertures[1:]))
        self.assertIsNone(module_dimension(text,[opening(20,100),opening(120,215)]))
        result=module_dimension(text,apertures)
        self.assertEqual(result["refLengthMeters"],1.5)
        self.assertEqual(result["refLine"],dict(x1=120,x2=240,y1=50,y2=50))

    def test_square_monochrome_keeps_original_units(self):
        page=Image.new("L",(4000,4000),255)
        with Image.open(Path(__file__).parent/"fixtures/plan_a_colored_residential.jpg") as im:
            size=round(4000*im.width/im.height)
            page.paste(im.resize((size,4000)),((4000-size)//2,0))
        labels,dims=read_plan_text(page)
        self.assertEqual(sorted(p["name"] for p in labels),["Bedroom","Bedroom","Hall"])
        dim=next(d for d in dims if abs(d["refLengthMeters"]-12.8016)<.01)
        line=dim["refLine"]
        self.assertEqual(line["x1"],line["x2"])
        self.assertAlmostEqual(line["y2"]-line["y1"],2940,delta=30)

    def test_parallel_edges_must_share_a_solid_core(self):
        links=[[10,40,90,40],[10,48,90,48],[10,40,10,48],[90,40,90,48],[90,40,110,40]]
        room=np.full((80,120),4,np.uint8)
        room[[40,48]]=2
        self.assertEqual(single_wall_tracks(links,room,room*0),links)
        room[40:49]=2
        self.assertEqual(single_wall_tracks(links,room,room*0),[links[0],links[4]])

    def test_mullion_needs_matching_bay(self):
        page=np.full((135,380),255,np.uint8)
        page[46:54,94:97]=0
        wide=opening(25,165)
        self.assertEqual(separate_glazing([wide],page,.5),[wide])
        panes=separate_glazing([wide,opening(205,275)],page,.5)
        self.assertEqual(len(panes),3)
        for pane in panes:
            self.assertAlmostEqual(pane["centroid_proc_px"]["x"]*2,pane["centroid_orig_px"]["x"])

    def test_partition_panel_is_not_exterior_glazing(self):
        item=opening(48,94)
        rooms=np.full((90,115),4,np.uint8)
        ink=np.full_like(rooms,255)
        ink[23:27,20:55]=90
        self.assertEqual(screen_openings([item],rooms,rooms*0,ink,.5),[item])
        rooms[27:]=5
        self.assertEqual(screen_openings([item],rooms,rooms*0,ink,.5)[0]["type"],"door")

    def test_tank_rejects_empty_rectangle(self):
        patch=np.full((32,20),255,np.uint8)
        cv2.rectangle(patch,(1,1),(18,30),0,2)
        obj=dict(cx=10,cy=16,width=20,height=32)
        self.assertIsNone(tank_direction(patch,obj))
        patch[7:9,1:19]=0
        self.assertEqual(tank_direction(patch,obj),0)
        self.assertEqual(tank_direction(patch[::-1],obj),180)

    def test_modular_sofa_requires_room_and_contiguous_rows(self):
        boxes=[(150,165,100,130,.70),(125,210,50,40,.95),(175,210,50,40,.95),
               (125,170,50,40,.95),(175,170,50,40,.95),
               (125,130,50,40,.95),(175,130,50,40,.95),(165,105,70,10,.95)]
        labels=[dict(name="Living Room",cx=150,cy=250)]
        console=[dict(type="tv_console",cx=255,cy=160,width=14,height=140)]
        self.assertFalse(modular_seating(boxes,[],console,1,600))
        self.assertFalse(modular_seating(boxes[:-2],labels,console,1,600))
        self.assertEqual(len(modular_seating(boxes,labels,console,1,600)),2)

    def test_faint_leader_and_partial_turn(self):
        g=np.full((180,115),240,np.uint8)
        g[35:145:10,28:88]=207
        self.assertIsNone(shaded_pointer(g,60,110))
        cv2.arrowedLine(g,(57,35),(57,137),180,2,tipLength=.17)
        self.assertEqual(shaded_pointer(g,60,110),1)
        self.assertEqual(shaded_pointer(g[::-1],60,110),-1)
        g=np.full((360,360),255,np.uint8)
        cv2.circle(g,(180,180),60,0,2)
        for a in np.arange(13)*np.pi/8:
            cv2.line(g,(180,180),(round(180+59*np.cos(a)),round(180+59*np.sin(a))),0,2)
        turn,=spiral_flights(g)
        self.assertTrue(turn["needs_review"])
        self.assertFalse(turn["direction_verified"])
        self.assertEqual(turn["evidence"],"partial_radial_treads")
