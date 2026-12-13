import unittest
from unittest.mock import patch

import cv2
import numpy as np
from PIL import Image

from plan_text import metres, read_plan_text
from seating_groups import plausible_seat, resolve_seating
from structural_lines import supported_bridges


class ConversionTests(unittest.TestCase):
    def test_ignore_grid_patterns_in_walls_closets_and_tiny_symbols(self):
        item = dict(cx=65,cy=55,width=46,height=20)
        icons = np.zeros((120,120),np.uint8)
        rooms = np.full_like(icons,4)
        self.assertTrue(plausible_seat(item,rooms,icons,1))
        self.assertFalse(plausible_seat(item,rooms,icons,.45))
        self.assertFalse(plausible_seat(item,rooms,icons+3,1))
        self.assertFalse(plausible_seat(item,rooms//2,icons,1))

    def test_shared_back_replaces_chairs_and_turns_coffee_table(self):
        # Vertical sofas with their backs against opposite walls.
        rectangles = [(20,25,20,44),(20,25,4,44),(24,25,14,22),(24,47,14,22),
                      (80,25,20,44),(96,25,4,44),(82,25,14,22),(82,47,14,22)]
        items = [dict(type="chair",cx=x,cy=y,width=15,height=20)
                 for x in (30,90) for y in (36,58)]
        items.append(dict(type="table",cx=60,cy=47,width=18,height=39))
        gray = np.full((120,120),255,np.uint8)
        with patch("seating_groups.boxes",return_value=rectangles):
            found = resolve_seating(gray,items)
        self.assertEqual([(i["type"],i["rotation"]) for i in sorted(found,key=lambda i:i["cx"])],
                         [("sofa",270),("coffee_table",90),("sofa",90)])
        self.assertTrue(all(i["needs_review"] for i in found))
        with patch("seating_groups.boxes",return_value=[r for r in rectangles if r[2]!=4]):
            self.assertEqual(resolve_seating(gray,items),items)

    def test_pillow_pair_requires_review_but_dining_chair_does_not(self):
        items = [dict(type="bed",cx=65,cy=60,width=40,height=36)]
        for x,y in ((40,51),(40,69),(125,60)):
            items.append(dict(type="chair",cx=x,cy=y,width=10,height=12,needs_review=False))
        found = resolve_seating(np.full((140,160),255,np.uint8),items)
        self.assertEqual([i["needs_review"] for i in found[1:]],[True,True,False])

    def test_bridge_double_door_and_preserve_open_floor(self):
        edges = [[10,20,40,20],[80,20,115,20]]
        mask = np.zeros((60,125),np.uint8)
        icons = mask.copy()
        self.assertFalse(supported_bridges(edges,mask,icons,mask))
        icons[19:22,40:81] = 2
        self.assertEqual(len(supported_bridges(edges,mask,icons,None)),1)

    def test_right_angle_without_diagonal(self):
        edges = [[8,15,38,15],[50,27,50,60]]
        mask = np.zeros((70,70),np.uint8)
        icons = mask.copy()
        self.assertFalse(supported_bridges(edges,mask,icons,None))
        mask[15,38:51] = mask[15:28,50] = 1
        result = supported_bridges(edges,mask,icons,None)
        self.assertCountEqual(result,[[38,15,50,15],[50,27,50,15]])

    def test_dimensions_and_labels(self):
        self.assertEqual(metres("12'-6\""),3.81)
        self.assertEqual(metres("3.50m"),3.5)
        self.assertIsNone(metres("12'15"))
        gray = np.full((460,820),255,np.uint8)
        for word,location in [("3500",(344,50)),("KITCHEN",(150,290)),("BEDROOM",(470,290))]:
            cv2.putText(gray,word,location,cv2.FONT_HERSHEY_SIMPLEX,1,0,2,cv2.LINE_AA)
        gray[70:72,111:670] = 0
        gray[58:85,111:113] = gray[58:85,668:670] = 0
        labels,scales = read_plan_text(Image.fromarray(gray))
        self.assertCountEqual([label["name"] for label in labels],["Kitchen","Bedroom"])
        self.assertEqual(scales[0]["refLengthMeters"],3.5)
