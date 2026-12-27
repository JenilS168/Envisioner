"""Fail-closed ML comparison. No command here promotes or deploys an image."""
import json
import sys
from pathlib import Path

import numpy as np
from compare_phase2 import ROOT, RUNS, read, summarize

ML=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ML/"training"))
from verify17 import MANIFEST,package

CACHE=ROOT/"v17"
OLD=RUNS/"plan-symbols-16"
NEW=RUNS/"plan-symbols-17"


def host_valid(raw,item):
    host=item.get("host",{})
    index=host.get("wall_index")
    walls=raw["segments_original_px"]
    if type(index) is not int or not 0<=index<len(walls):return False
    coords=[walls[index][k] for k in ("x1","y1","x2","y2")]
    t=host["t"]
    if not (coords==host["segment_orig_px"] and 0<=t<=1 and host["width_orig_px"]>0):return False
    return all(abs(coords[j]*(1-t)+coords[j+2]*t-host["projected_orig_px"][axis])<.01
               for j,axis in enumerate("xy"))


def budget(name):
    path=CACHE/(name+".json")
    if not path.is_file():return False
    r=read(path)
    if r["manifest"]!=MANIFEST or r["cpus"]!=1:return False
    times=[v["seconds"] for v in r["requests"]]
    median,p95=np.percentile(times,[50,95])
    if median>3.5 or p95>5:return False
    if name=="windows_budget":
        return (len(times)>=8 and 0<r["peak_committed"]<r["limit"]==2**31 and
                r["version"]==NEW.name and any(t["plan"]=="square16mp.png" for t in r["requests"]))
    return (len(times)>=11 and 0<r["peak_bytes"]<r["limit_bytes"]==2**31 and
            r["health"]["pipeline_version"]==NEW.name and
            all(int(r["events"][k])==0 for k in ("oom","oom_kill")) and
            any(t.get("pixels")==[4000,4000] for t in r["requests"]))


def compare():
    before,after=[summarize(folder.name) for folder in (OLD,NEW)]
    prev,rows=[read(folder/"public30/results.json")["plans"] for folder in (OLD,NEW)]
    if len(rows)!=30 or any(r["baseline"]!=p["candidate"] or r["plan"]!=p["plan"]
                            for p,r in zip(prev,rows,strict=True)):
        raise ValueError("Public30 baseline mismatch")
    a,b=after["pages"],before["pages"]
    if set(a)!=set(b) or len(a)!=51:raise ValueError("Missing paired controls")
    stats=after["stats"]
    raw={k:read(NEW/page["domain"]/(k+".raw.json")) for k,page in a.items()}
    for result in raw.values():
        if result["schema_version"]!="1.1" or result["model_checkpoint"]!="fields.onnx":
            raise ValueError("Wrong candidate response")
    hosts=[host_valid(r,item) for r in raw.values() for item in r["opening_candidates"]]
    scans=read(CACHE/"scan-pipeline-audit.json")
    if scans["manifest"]!=MANIFEST or read(NEW/"measured.json")!={"complete":True,"manifest":MANIFEST}:
        raise ValueError("Incomplete or stale measurement")
    baseline=read(ROOT/"v16/scan-pipeline-audit.json")
    if len(scans["layouts"])!=12 or scans["layouts"]!=baseline["layouts"]:raise ValueError("Reserved scan IDs")
    tp,fp,fn=scans["proposed"]["total"]
    recall=tp/(tp+fn)
    precision=tp/max(1,tp+fp)
    fixtures=scans["proposed"]["classes"]
    scale=sum(bool(p["dimensions"]) for p in a.values() if p["domain"]=="public30")
    repeated=[raw[k] for k in ("color","stress1500","stress3500","stress4000","square16mp")]
    ocr=[p["timings"]["ocr_ms"] for p in a.values() if p["wall_source"]!="plan_bands"]
    flights={"shaded":"straight","family_upscaled":"straight","style-plan5":"straight","style-plan6":"u_shape"}
    controls=[k for k in a if k.startswith(("style-","symbol-","complex-"))]
    regression=[k for k in controls if a[k]["dangling"]>b[k]["dangling"] or
                bool(b[k]["dimensions"])>bool(a[k]["dimensions"])]
    failures=read(NEW/"calibrated/regressions.json")
    glbs=read(NEW/"glb-validation.json")
    metric=read(NEW/"calibrated/geometry_evaluation.json")["control"]
    control=read(OLD/"calibrated/geometry_evaluation.json")["control"]
    cubi=stats["cubi"]
    res=stats["resplan"]
    legacy=before["stats"]["cubi"]
    checks={
        "public30_strict":stats["passes"]>=22,
        "cubi_dangling":cubi["dangling"]<20,
        "cubi_accuracy":all(cubi[k]>=legacy[k] for k in ("wall_precision","wall_recall","passes")) and
                        all(cubi[k][0]>=legacy[k][0] for k in ("rooms","doors","windows")),
        "resplan":res["passes"]>=7 and min(res["wall_recall"],res["wall_precision"])>=99.7 and
                  sum(k.startswith("resplan") and p["wall_source"]=="plan_bands" for k,p in a.items())==12 and
                  all(r["baseline"]==r["candidate"] for r in rows if r["plan"].startswith("resplan")),
        "fixture_recall":tp+fn==147 and recall>=.72,
        "fixture_precision":precision>=.85,
        "specific_fixtures":all(fixtures[k][0]>0 for k in ("bathtub","stove","fridge","sink"))
                             and fixtures["washer_dryer"][0]>=2,
        "ant211":a["ant211"]["boxes"]["matched"]>=b["ant211"]["boxes"]["matched"],
        "host_projection":bool(hosts) and all(hosts),
        "stairs":stats["raw_stairs"]==0 and all(len(raw[k]["stair_candidates"])==1 and
                 raw[k]["stair_candidates"][0]["type"]==kind and
                 raw[k]["stair_candidates"][0].get("direction_verified") is True and
                 not raw[k]["stair_candidates"][0]["needs_review"] for k,kind in flights.items()),
        "control_checks":not failures and not regression and
                all(metric[k]["matched"]>=control[k]["matched"] for k in ("doors","windows")) and
                metric["wall_samples_within_4px"]>=control["wall_samples_within_4px"] and
                metric["junctions_connected_within_5px"]>=control["junctions_connected_within_5px"],
        "plan_a_ocr":all(sorted(label["name"] for label in p["room_labels"])==["Bedroom","Bedroom","Hall"] and
                        any(s["refLine"]["x1"]==s["refLine"]["x2"] and abs(s["refLengthMeters"]-12.8016)<.01
                            for s in p["scale_suggestions"]) for p in repeated),
        "public_scale_coverage":scale>=18,
        "ocr_time":max(ocr)<350,
        "glb_reload":len(glbs)>=61 and all(r["meshes"]>0 and r["triangles"]>0 and
                         r["bytes"]==(NEW/name).stat().st_size for name,r in glbs.items()),
        "windows":budget("windows_budget"),
        "docker":budget("container_peak"),
        "candidate_inventory":not package()["commercial_blockers"],
    }
    report=dict(before=before,after=after,geometry=rows,checks=checks,
                regressions=regression,calibration_failures=failures,public_scale=scale,host_count=len(hosts),
                real_scan=dict(before=baseline,after=scans,precision=precision,recall=recall),
                ocr_ms=np.percentile(ocr,[50,95,100]).tolist())
    (NEW/"comparison.json").write_text(json.dumps(report,indent=2))
    print(json.dumps(checks,indent=2))
    if not all(checks.values()):raise SystemExit("Candidate blocked. See failed metrics in comparison.json.")


if __name__=="__main__":
    compare()
