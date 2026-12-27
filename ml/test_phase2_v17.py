"""Core v17 output and geometry invariants. No private training cache is required."""
import io
import json
import unittest
from unittest.mock import patch
import numpy as np
from PIL import Image, ImageDraw
import fields17
import server17
import text17
import vector17
from v17_contract import CLASSES, OBJECT, STRUCT


class Candidate(unittest.TestCase):
    def test_compact_margin_requires_tick_evidence_and_inverse_transform(self):
        page=Image.new("RGB",(1800,2400),"white")
        gray=np.asarray(page.convert("L"))
        with patch.object(text17,"margin_dimensions",return_value=[]):
            self.assertIsNone(text17.compact_reference(page,gray,None))
        ref=dict(refLine=dict(x1=12,x2=12,y1=32,y2=544),refLengthMeters=8)
        labels=[dict(cx=80,cy=64),dict(cx=240,cy=320)]
        with patch.object(text17,"margin_dimensions",return_value=[ref]),patch.object(
                text17,"compact_labels",return_value=labels):
            rooms,dimensions,_=text17.compact_reference(page,gray,None)
        self.assertEqual(dimensions[0]["refLine"],dict(x1=45,x2=45,y1=120,y2=2040))
        self.assertEqual(rooms[0],dict(cx=300,cy=240))

    def test_planar_overlaps_and_return(self):
        edges=[(10,20,90,20),(65,20,30,20),(30,20,10,20),(30,5,30,20)]
        self.assertEqual(set(vector17.planar_edges(edges,1,100,100)),
                         {(10,20,30,20),(30,20,65,20),(65,20,90,20),(30,5,30,20)})
        walls=[dict(x1=12,y1=52,x2=44,y2=52,length_px=32)]
        fields=np.full((STRUCT,32,32),-5,np.float32)
        self.assertFalse(vector17.regularize(walls,fields,1))
        fields[7,12,[2,10]]=4
        self.assertEqual(walls,vector17.regularize(walls,fields,1))

    def test_cpu_graphs_and_class_contract(self):
        self.assertEqual(len(set(CLASSES)),30)
        self.assertEqual(list(CLASSES),server17.CONFIG["classes"])
        for name in ("fields","bands"):
            session=fields17.engine(name)
            self.assertEqual(session.get_providers(),["CPUExecutionProvider"])
            self.assertEqual(session.get_session_options().intra_op_num_threads,1)
        g,head=fields17.forward(np.full((640,640),255,np.uint8))
        self.assertEqual(g.shape,(STRUCT,160,160))
        self.assertEqual(head.shape,(OBJECT,160,160))

    def test_tiling_budget_and_normalization(self):
        # A constant prediction must be unchanged across the overlaps.
        page=np.full((1480,1510),255,np.uint8)
        page[::20,:]=0
        page[:,::18]=0
        def constant(x):
            h,w=x.shape
            return np.ones((STRUCT,h//4,w//4),np.float32),np.full((OBJECT,h//4,w//4),-20,np.float32)
        with patch.object(fields17,"forward",side_effect=constant) as model:
            g,objects,_,n=fields17.predict(page)
        self.assertTrue(1<n<=6)
        self.assertEqual(model.call_count,n+1)
        np.testing.assert_allclose(g[0],1.,atol=1e-6)
        self.assertEqual(objects,[])
        self.assertEqual(fields17.tile_origins(np.full((1500,1500),255,np.uint8)),[])

    def test_rotated_deduplication(self):
        p=dict(kind="sink",cx=40.,cy=50.,w=32.,h=18.,rotation=32.,tile=False,score=.86)
        q=dict(p,cx=41.,tile=True,rotation=212.,score=.62)
        result=fields17.nms([q,p,dict(q,kind="swing")])
        self.assertEqual(len(result),2)
        self.assertTrue(result[0]["multiscale"])

    def test_diagonal_host(self):
        wall=dict(x1=10,y1=30,x2=90,y2=110)
        op=dict(centroid_orig_px=dict(x=52,y=68),bbox_orig_px=dict(x1=40,y1=60,x2=60,y2=80))
        self.assertFalse(vector17.bind(op,[wall],1,0))
        self.assertTrue(vector17.bind(op,[wall],1,45,21))
        self.assertEqual(op["host"]["projected_orig_px"],dict(x=50,y=70))
        self.assertEqual(op["host"]["segment_orig_px"],[10,30,90,110])
        self.assertAlmostEqual(op["host"]["t"],.5)
        self.assertEqual(op["host"]["wall_index"],0)

    def test_oblique_dimensions_return_to_original_pixels(self):
        wall=dict(x1=100,y1=100,x2=300,y2=300,length_px=283,orientation="D")
        words=[(0,[("3000",95,90,32,130,42)])]
        with patch.object(text17,"strips",return_value=words),patch.object(text17,"dimension_span",
                  return_value=dict(x1=40,x2=220,y1=21,y2=21)):
            dim,=text17.aligned_dimensions(np.zeros((420,420),np.uint8),[wall],[])
        self.assertEqual(dim["refLengthMeters"],3.)
        line=dim["refLine"]
        # Coordinates are rounded independently to original image pixels.
        self.assertAlmostEqual(line["x2"]-line["x1"],line["y2"]-line["y1"],delta=1)
        self.assertAlmostEqual(line["x2"]-line["x1"],180/np.sqrt(2),delta=1)

    def test_stair_abstention_and_dn(self):
        flight=dict(kind="straight",arrow=[[5,10],[45,10]],cx=25,cy=10,w=50,h=15,
                    cut=.1,down=.5,rotation=0,orientation=.98,score=.96)
        self.assertTrue(server17.staircase(flight,[])["needs_review"])
        self.assertTrue(server17.staircase(flight,[("UP",5,10),("DN",45,10)])["needs_review"])
        up=server17.staircase(flight,[("UP",5,10)])
        down=server17.staircase(flight,[("DN",45,10)])
        self.assertTrue(up["direction_verified"] and down["direction_verified"])
        self.assertEqual((down["rotation"]-up["rotation"])%360,180)
        self.assertTrue(server17.staircase(dict(flight,kind="spiral"),[("UP",5,10)])["needs_review"])

    def test_contract_and_limits(self):
        page=Image.new("L",(450,340),255)
        ink=ImageDraw.Draw(page)
        ink.rectangle((20,30,400,300),outline=10,width=9)
        ink.line((170,30,170,300),fill=50,width=8)
        image=io.BytesIO()
        page.save(image,format="PNG")
        response=server17.run_inference(image.getvalue(),"room.png")
        self.assertEqual(response["schema_version"],"1.1")
        for key in ("segments_original_px","opening_candidates","room_labels","scale_suggestions",
                    "stair_candidates","furniture_candidates"):
            self.assertIsInstance(response[key],list)
        json.dumps(response,allow_nan=False)
        with patch.object(server17.Image,"open") as opened:
            opened.return_value.__enter__.return_value=type("Huge",(),dict(size=(4001,4000),width=4001,height=4000))
            with self.assertRaises(ValueError):server17.run_inference(b"","oversize.png")


if __name__=="__main__":
    unittest.main()
