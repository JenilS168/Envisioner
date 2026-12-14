"""Production regression checks without external drawings or network access."""
import unittest
from pathlib import Path
import cv2
import numpy as np
from PIL import Image

from line_drawing import vector_plan
from multiscale import detail_regions
from plan_text import phrases, read_plan_text, dimension_span
from preprocessing import normalize_canvas
from stair_detection import detect_stairs, verify_directions, spiral_flights
from visual_catalog import proposals
from wall_alignment import straighten


class Phase2V10Tests(unittest.TestCase):
    def test_shaded_bay_uses_printed_axis_at_a_shared_bevel(self):
        edges = [[336,42,319,57,"D",22],[319,57,316,100,"V",43],
                 [316,100,316,150,"V",50]]
        outline = [[319,57,318,99]]
        bevel,wall,extension = straighten(edges,outline)
        self.assertEqual(bevel[2:4],wall[:2])
        self.assertEqual(wall[2:4],extension[:2])
        self.assertEqual(wall[0],wall[2])
        self.assertGreaterEqual(wall[0],318)

    def test_light_red_and_dark_canvases(self):
        im = Image.new("RGB",(300,260),"white")
        im.paste("red",(30,60,210,110))
        result,changed = normalize_canvas(im)
        self.assertFalse(changed)
        self.assertIs(result,im)
        dark = Image.new("RGB",(300,260),(35,40,52))
        dark.paste((169,169,169),(30,60,220,94))
        dark.paste((115,115,115),(30,110,220,120))
        result,changed = normalize_canvas(dark)
        self.assertTrue(changed)
        self.assertGreater(result.getpixel((0,0))[0],245)
        self.assertLess(result.getpixel((32,70))[0],result.getpixel((32,114))[0])
        self.assertIsNone(vector_plan(np.asarray(im.convert('L')),1))

    def test_only_join_neighbouring_tokens(self):
        words = [('MASTER',91,4,4,45,18),('BED',91,48,4,68,18),('ROOM',94,72,4,100,18),
                 ('DINING',90,2,90,40,102),('AREA',90,45,90,74,102),
                 ('MH1',93,20,120,50,141),('POUDER',90,2,170,30,183),('ROOM',91,45,170,88,183),
                 ('BATH',92,0,200,30,216),('ROOM',91,150,200,200,216)]
        self.assertEqual([v[1] for v in phrases(words)],
                         ['MASTERBEDROOM','DININGAREA','MH','POUDERROOM','BATH','ROOM'])

    def test_ocr_both_margins_and_back_projection(self):
        page = np.full((500,820),255,np.uint8)
        cv2.putText(page,'3500',(344,50),cv2.FONT_HERSHEY_SIMPLEX,1,0,2,cv2.LINE_AA)
        page[70:72,111:670] = 0
        page[58:85,111:113] = page[58:85,668:670] = 0
        for turn in (-1,1):
            rotated = np.rot90(page,turn)
            _,lines = read_plan_text(Image.fromarray(rotated))
            self.assertTrue(lines)
            line = lines[0]['refLine']
            self.assertEqual(lines[0]['refLengthMeters'],3.5)
            self.assertEqual(line['x1'],line['x2'])
            self.assertLess(abs(line['x1']-(71 if turn==1 else 429)),3)
            self.assertAlmostEqual(line['y2']-line['y1'],558,delta=3)
        page[58:85] = 255
        self.assertIsNone(dimension_span(page.T,(26,344,24,80),True))

    def test_rotated_real_arrow_and_conflict(self):
        path = Path(__file__).parent/'regression/complex_review/stairs.png'
        with Image.open(path) as page:
            for k in range(4):
                rotated = Image.fromarray(np.rot90(np.asarray(page),k))
                flight, = detect_stairs(rotated)
                self.assertTrue(flight['direction_verified'])
                self.assertFalse(flight['needs_review'])
                self.assertEqual(flight['rotation'],(90-90*k)%360)
            flight, = detect_stairs(page,[('UP',227,245)])
            self.assertTrue(flight['needs_review'])
            self.assertFalse(flight['direction_verified'])

    def test_no_automatic_hatch_and_reverse_down_label(self):
        gray = np.full((200,200),255,np.uint8)
        gray[50:151:10,75:125] = 0
        flight = dict(cx=100,cy=100,width=50,run=100,stepCount=11,rotation=0)
        verify_directions(gray,[flight],[])
        self.assertTrue(flight['needs_review'])
        verify_directions(gray,[flight],[('DN',100,45)])
        self.assertTrue(flight['direction_verified'])
        self.assertEqual(flight['rotation'],180)
        verify_directions(gray,[flight],[('UP',100,45),('DN',100,45)])
        self.assertTrue(flight['needs_review'])

    def test_terrace_grids_cannot_supply_arrow_flanks(self):
        gray = np.full((320,320),255,np.uint8)
        gray[50:270:11,65:252] = 0
        gray[50:270,65:252:17] = 0
        flight = dict(cx=158,cy=160,width=70,run=208,stepCount=20,rotation=0)
        verify_directions(gray,[flight],[])
        self.assertFalse(flight["direction_verified"])
        self.assertTrue(flight["needs_review"])

    def test_spiral_requires_radial_treads(self):
        gray = np.full((420,420),255,np.uint8)
        cv2.circle(gray,(210,210),60,0,2)
        self.assertFalse(spiral_flights(gray))
        for a in np.arange(16)*np.pi/8:
            cv2.line(gray,(210,210),(round(210+59*np.cos(a)),round(210+59*np.sin(a))),0,2)
        item, = spiral_flights(gray)
        self.assertEqual(item["type"],"spiral")
        self.assertTrue(item["needs_review"])

    def test_roi_limit_and_blank_page(self):
        tiny = np.zeros((512,512),np.uint8)
        image = Image.new("RGB",(1024,1024),"white")
        self.assertEqual(detail_regions(image,tiny,384),[])
        for y in range(20,490,50):
            image.paste("black",(0,y*2,1024,y*2+2))
            tiny[y+3,:] = 2
        self.assertEqual(len(detail_regions(image,tiny,384)),2)

    def test_stove_requires_four_burners(self):
        gray = np.full((720,720),255,np.uint8)
        cv2.rectangle(gray,(100,100),(152,152),0,1)
        icons = np.zeros_like(gray)
        self.assertFalse(proposals(gray,[],[],[],icons,1))
        for x in (115,137):
            for y in (115,137):
                cv2.circle(gray,(x,y),8,0,1)
        result, = proposals(gray,[],[],[],icons,1)
        self.assertEqual(result['type'],'stove')
        self.assertTrue(result['needs_review'])

