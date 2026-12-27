"""Drive a fresh 2 GiB container over HTTP and read its cgroup high-water mark."""
from io import BytesIO
import json
import os
from pathlib import Path
import subprocess
import sys
import time
from urllib.request import Request,urlopen

from PIL import Image, ImageDraw

ML = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ML))
from test_server import _multipart_body


def clean_control():
    """Two rooms, a swinging door with jamb clearance and two glazed spans."""
    page=Image.new("L",(256,256),255)
    ink=ImageDraw.Draw(page)
    ink.rectangle((14,16,242,220),outline=20,width=5)
    ink.line((128,16,128,220),fill=20,width=5)
    for x in (54,174):
        ink.rectangle((x,16,x+35,20),fill=255)
        for y in (16,20):
            ink.line((x,y,x+35,y),fill=20)
    ink.rectangle((126,82,130,105),fill=255)
    ink.line((128,84,148,84),fill=20)
    ink.arc((108,64,148,104),0,90,fill=20)
    return page


def verify_clean(endpoint):
    data=BytesIO()
    clean_control().save(data,format="PNG")
    body,ct=_multipart_body("image","ink.png",data.getvalue(),"image/png")
    response=json.load(urlopen(Request(endpoint+"/convert",body,{"Content-Type":ct}),timeout=120))
    assert response["input"]["wall_source"]=="plan_bands"
    assert sorted(c["type"] for c in response["opening_candidates"])==["door","window","window"]


def http_checks(endpoint,v17=False):
    for attempt in range(90):
        try:
            health = json.load(urlopen(endpoint+"/health",timeout=3))
            break
        except OSError:
            if attempt==89:
                raise
            time.sleep(1)
    assert health["pipeline_version"]==("plan-symbols-17" if v17 else "plan-symbols-16")
    verify_clean(endpoint)
    times = []
    for case in ("complex-color","symbol-stepped","symbol-compact","style-plan1","style-plan2"):
        kind,key=case.split("-")
        path=ML/"regression"/(kind+"_review")/(key+".png")
        body,ct=_multipart_body("image",path.name,path.read_bytes(),"image/png")
        start=time.perf_counter()
        result=json.load(urlopen(Request(endpoint+"/convert",body,{"Content-Type":ct}),timeout=240))
        assert result["segments_original_px"] and result["input"]["semantic_inference"]
        assert not any("Plan text unavailable" in s for s in result["warnings"])
        elapsed=round(time.perf_counter()-start,3)
        times.append(dict(plan=case,seconds=elapsed,under_target=elapsed<3.5,timings=result["timings"]))
    for size,square in ((512,False),(1500,False),(3500,False),(4000,False),(4000,True),(512,False)):
        with Image.open(ML/"fixtures/plan_a_colored_residential.jpg") as im:
            im = im.resize(tuple(round(n*size/max(im.size)) for n in im.size))
            if square:
                page = Image.new("RGB",(size,size),"white")
                page.paste(im,((size-im.width)//2,0))
                # Also exercise the full 16MP semantic + high-detail route,
                # independently of the soft enlarged color controls.
                im = page.convert("L")
            data = BytesIO()
            im.save(data,format="PNG")
        body,ct = _multipart_body("image","control.png",data.getvalue(),"image/png")
        start = time.perf_counter()
        response = json.load(urlopen(Request(endpoint+"/convert",body,{"Content-Type":ct}),timeout=240))
        times.append(dict(pixels=im.size,seconds=round(time.perf_counter()-start,3),
                          tiles=response["input"]["detail_tiles"],
                          dangling=response["counts"]["graph_true_dangling"]))
        assert response["segments_original_px"] and "scale_suggestions" in response
        assert not any("Plan text unavailable" in s for s in response["warnings"])
        if square:
            assert 0<response["input"]["detail_tiles"]<=(6 if v17 else 2)
            assert sorted(r["name"] for r in response["room_labels"])==["Bedroom","Bedroom","Hall"]
            assert any(s["refLine"]["x1"]==s["refLine"]["x2"] and
                       abs(s["refLengthMeters"]-12.8016)<.01 for s in response["scale_suggestions"])
        if size>=1500 and not square:
            assert 0<=response["input"]["detail_tiles"]<=(6 if v17 else 0)
            assert sorted(r["name"] for r in response["room_labels"])==["Bedroom","Bedroom","Hall"]
            assert any(r["refLine"]["x1"]==r["refLine"]["x2"] and abs(r["refLengthMeters"]-12.8016)<.01
                       for r in response["scale_suggestions"])
    for row in times:
        row["under_target"]=row["seconds"]<3.5
    return health,times


def check(endpoint,container,v17=False):
    health,times=http_checks(endpoint,v17)
    def cgroup(name):
        return subprocess.check_output(["docker","exec",container,"cat","/sys/fs/cgroup/"+name]).decode()
    peak = int(cgroup("memory.peak"))
    limit = int(cgroup("memory.max"))
    events = dict(row.split() for row in cgroup("memory.events").splitlines())
    quota,period=cgroup("cpu.max").split()
    assert quota!="max" and int(quota)==int(period)>0
    logs=subprocess.check_output(["docker","logs",container],text=True)
    stages=[json.loads(s.removeprefix("[CPU stages] ")) for s in logs.splitlines()
            if s.startswith("[CPU stages] ")]
    if stages:
        assert len(stages)>=len(times)
        for sample,profile in zip(times,stages[-len(times):]):
            sample.update(profile)
            if v17:
                assert profile["calls"]["bands"]==0 and 1<=profile["calls"]["fields"]<=7,profile
                if "tiles" in sample:assert profile["calls"]["fields"]==sample["tiles"]+1
            else:
                assert profile["calls"].get("sheet_items")==1,profile
    if v17 or os.getenv("GITHUB_ACTIONS"):
        assert stages
    report = dict(health=health,requests=times,peak_bytes=peak,peak_MiB=peak/2**20,
                  limit_bytes=limit,events=events)
    if v17:
        import statistics
        from hashlib import sha256
        elapsed=[r["seconds"] for r in times]
        manifest=subprocess.check_output(["docker","exec",container,"cat","/app/models/v17/SHA256SUMS"])
        assert manifest==(ML/"models/v17/SHA256SUMS").read_bytes()
        report.update(median=statistics.median(elapsed),p95=statistics.quantiles(elapsed,n=100,method="inclusive")[94],
                      manifest=sha256(manifest).hexdigest(),cpus=1)
    print(json.dumps(report))
    if os.getenv("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"],"a") as f:
            f.write("### Conversion smoke test\n\n```json\n"+json.dumps(report,indent=2)+"\n```\n")
    assert 0<peak<limit==2*1024**3
    assert int(events["oom"])==0 and int(events["oom_kill"])==0
    if v17:
        assert report["median"]<=3.5 and report["p95"]<=5
        dest=ML/"training/external_cache/v17/container_peak.json"
        dest.parent.mkdir(parents=True,exist_ok=True)
        dest.write_text(json.dumps(report,indent=2))
    else:
        assert all(r["under_target"] for r in times),[r for r in times if not r["under_target"]]


if __name__=="__main__":
    check(*sys.argv[1:3],v17="--v17" in sys.argv)
