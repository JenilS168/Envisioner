import unittest
import cv2
import numpy as np
from PIL import Image
from pathlib import Path
from structural_lines import host_lines, printed_diagonals, supported_bridges
from furniture_detection import detect_furniture


class ComplexConversionTests(unittest.TestCase):
    def test_window_in_a_wall(self):
        wall = np.zeros((80,150),np.uint8)
        wall[38:43,10:140] = 1
        wall[38:43,55:81] = 0
        icons = np.zeros_like(wall)
        icons[38:43,55:81] = 1
        segments = host_lines(wall,icons,[])
        self.assertTrue(any(x<15 and X>135 and abs(y-40)<=2 and y==Y for x,y,X,Y in segments))
        self.assertFalse(any(x<15 and X>135 for x,y,X,Y in host_lines(wall,icons*0,[])))

    def test_printed_diagonal_needs_anchors(self):
        gray=np.full((80,80),255,np.uint8)
        cv2.line(gray,(10,60),(50,20),20,3)
        wall=np.zeros_like(gray)
        self.assertEqual(printed_diagonals(gray,wall),[])
        wall[58:63,8:13]=1
        wall[18:23,48:53]=1
        self.assertEqual(len(printed_diagonals(gray,wall)),1)

    def test_join_requires_evidence(self):
        edges=[[12.,20.,30.,20.],[40.,20.,65.,20.]]
        mask=np.zeros((50,80),np.uint8)
        self.assertFalse(supported_bridges(edges,mask,mask,None))
        icons=mask.copy()
        icons[19:22,30:41]=2
        self.assertEqual(len(supported_bridges(edges,mask,icons,None)),1)

    def test_transformed_table_and_blank(self):
        raw=Image.open(Path(__file__).with_name("symbols")/"table.png").convert("L")
        canvas=Image.new("L",(552,370),255)
        self.assertEqual(detect_furniture(canvas),[])
        rotated=raw.transpose(Image.Transpose.ROTATE_90)
        canvas.paste(rotated,(290,210))
        hits=detect_furniture(canvas)
        self.assertCountEqual([h["type"] for h in hits], ["table"] + ["chair"] * 6)
        self.assertLess(abs(hits[0]["cx"]-290-rotated.width/2),3)
        self.assertLess(abs(hits[0]["cy"]-210-rotated.height/2),3)


if __name__ == "__main__":
    unittest.main()
