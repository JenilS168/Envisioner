"""Calibrate only on validation, then compare frozen heads on disjoint proxy sets."""
import argparse
import json

import cv2
import torch

import build_unified as original
from evaluate_unified import predictions, calibrate, metrics
from scan_pages import OUT, rows
from train_transfer import provenance, digest, BASE, BASE_SHA, SheetNet, KINDS

WEIGHT=OUT/"unified_v15.pt"


def evaluate(split):
    cv2.setNumThreads(1)
    torch.set_num_threads(3)
    path=OUT/"trained.pt" if split=="validation" else WEIGHT
    data=torch.load(path,map_location="cpu",weights_only=True)
    if digest(BASE)!=BASE_SHA or data["kinds"]!=KINDS or any(data[k]!=v for k,v in provenance().items()):
        raise ValueError("Mismatched checkpoint or data")
    report={}
    for tag,bundle in [("v14",torch.load(BASE,map_location="cpu",weights_only=True)),("v15",data)]:
        net=SheetNet(len(KINDS)).eval()
        net.load_state_dict(bundle["state"])
        sets={"generated":predictions(net,split,original.rows),"layouts":predictions(net,split,rows)}
        if split=="validation" and tag=="v15":
            bundle["cuts"]=calibrate(sets["generated"]+sets["layouts"])
            torch.save(bundle,WEIGHT)
        for name,examples in sets.items():
            result=metrics(examples,bundle["cuts"])
            supported=[a for a in result["classes"].values() if a["support"]]
            for field in ("AP50","AP"):
                result["all"]["m"+field]=round(sum(a[field] for a in supported)/len(supported),5)
            result.update(epoch=bundle["epoch"],pages=len(examples),represented_classes=len(supported),
                          sha256=digest(WEIGHT if tag=="v15" else BASE))
            print(tag,name,split,result["all"],flush=True)
            report[tag+"_"+name]=result
    (OUT/(split+".json")).write_text(json.dumps(report,indent=2))


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    args=parser.add_mutually_exclusive_group(required=True)
    args.add_argument("--calibrate",action="store_true")
    args.add_argument("--test",action="store_true")
    evaluate("validation" if parser.parse_args().calibrate else "test")
