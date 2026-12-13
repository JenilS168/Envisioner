"""Drive a fresh 2 GiB container over HTTP and read its cgroup high-water mark."""
from io import BytesIO
import json
import os
from pathlib import Path
import subprocess
import sys
import time
from urllib.request import Request,urlopen

from PIL import Image

ML = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ML))
from test_server import _multipart_body


def check(endpoint,container):
    for attempt in range(90):
        try:
            health = json.load(urlopen(endpoint+"/health",timeout=3))
            break
        except OSError:
            if attempt==89:
                raise
            time.sleep(1)
    assert health["pipeline_version"]=="plan-symbols-9"
    times = []
    for size in (512,1500,4000,512):
        with Image.open(ML/"fixtures/plan_a_colored_residential.jpg") as im:
            im = im.resize(tuple(round(n*size/max(im.size)) for n in im.size))
            data = BytesIO()
            im.save(data,format="PNG")
        body,ct = _multipart_body("image","control.png",data.getvalue(),"image/png")
        start = time.perf_counter()
        response = json.load(urlopen(Request(endpoint+"/convert",body,{"Content-Type":ct}),timeout=240))
        times.append((size,round(time.perf_counter()-start,3)))
        assert response["segments_original_px"] and "scale_suggestions" in response
        assert not any("Plan text unavailable" in s for s in response["warnings"])
        assert size<1500 or response["input"]["detail_tiles"]>0
    peak = int(subprocess.check_output(["docker","exec",container,"cat","/sys/fs/cgroup/memory.peak"]))
    report = dict(health=health,http_seconds=times,peak_bytes=peak,peak_MiB=peak/2**20)
    print(json.dumps(report))
    if os.getenv("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"],"a") as f:
            f.write("### Conversion smoke test\n\n```json\n"+json.dumps(report,indent=2)+"\n```\n")
    assert 0<peak<2*1024**3


if __name__=="__main__":
    check(*sys.argv[1:])
