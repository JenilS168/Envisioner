"""Isolate CPU work from HTTP and UI noise on compact and high-resolution controls.

Use --full for the warmed 51-case comparison including a square 16 MP memory probe.
On Windows, psutil provides the Python worker's peak resident working set.

Run from the repo root after phase2_extra.py. Each worker loads one revision
and runs a small warm-up first. No changes to the checkout or to either model.
"""
import json
from pathlib import Path
import os
import shutil
import subprocess
import sys
import tempfile
import time

ML = Path(__file__).resolve().parents[1]
CACHE = ML/"training/external_cache"
BASE = "d9ec134"


def worker(folder, reverse, full=False):
    sys.path.insert(0,str(folder))
    import psutil
    proc=psutil.Process()
    if hasattr(proc,"cpu_affinity"):
        allowed=proc.cpu_affinity()
        proc.cpu_affinity([allowed[min(2,len(allowed)-1)]])
    import server
    import torch
    import cv2
    import onnx_cpu
    torch.set_num_threads(1)
    cv2.setNumThreads(1)
    server._device = torch.device("cpu")
    server._checkpoint_path = str(folder/"models/envisioner_review.pkl")
    server._model = onnx_cpu.structural_predictor(server._checkpoint_path)
    sys.path.append(str(ML))
    from cpu_profile import instrument
    stages,calls=instrument(vars(server))
    server.run_inference((ML/"fixtures/plan_a_colored_residential.jpg").read_bytes(),"warmup.jpg")
    readings = {}
    paths = {size:CACHE/f"stress{size}.png" for size in (1500,3500,4000)}
    for case in ("complex-color","symbol-stepped","symbol-compact","style-plan1","style-plan2"):
        kind,key=case.split("-")
        paths[case]=ML/"regression"/(kind+"_review")/(key+".png")
    if os.environ.get("ENVISIONER_BENCH_COMPACT")=="1":
        paths={key:path for key,path in paths.items() if isinstance(key,str)}
    if not full and os.environ.get("ENVISIONER_BENCH_SCANS")=="1":
        paths.update({str(n):CACHE/f"public30/cc5k_{n}.scan.png" for n in (287,6483,7037,7980)})
        paths["square16mp"]=CACHE/"square16mp.png"
    if full:
        from phase2_review import source
        import numpy as np
        report = json.loads((CACHE/"phase2/plan-symbols-14/comparison.json").read_bytes())
        pages = report["after"]["pages"]
        paths = {name:source(name,p["domain"]) for name,p in pages.items()}
    ordered = list(reversed(paths)) if reverse else list(paths)
    for size in ordered:
        path = paths[size]
        data = path.read_bytes()
        stages.clear()
        calls.clear()
        start,cpu = time.perf_counter(),time.process_time()
        result = server.run_inference(data,path.name)
        readings[size] = dict(seconds=round(time.perf_counter()-start,3),
                              cpu_seconds=round(time.process_time()-cpu,3),
                              thread_ms={k:round(t*1000) for k,t in stages.items()},calls=dict(calls),
                              tiles=result["input"]["detail_tiles"],timings=result["timings"],
                              dangling=result["counts"]["graph_true_dangling"],
                              doors=sum(c["type"]=="door" for c in result["opening_candidates"]),
                              windows=sum(c["type"]=="window" for c in result["opening_candidates"]))
    if full:
        if sys.platform=="win32":
            import psutil
            peak=psutil.Process().memory_info().peak_wset
        else:
            import resource
            peak=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss*(1 if sys.platform=="darwin" else 1024)
        seconds=[readings[k]["seconds"] for k in pages if pages[k]["domain"]=="public30"]
        readings=dict(public30_median=float(np.median(seconds)),public30_p95=float(np.percentile(seconds,95)),
                      peak_bytes=peak,cases=readings)
    print(json.dumps({server.PIPELINE_VERSION:readings}),flush=True)


def compare():
    def git(*args):
        return subprocess.check_output(["git",*args],cwd=ML.parent)
    with tempfile.TemporaryDirectory(dir=CACHE) as tmp:
        frozen = Path(tmp)
        for path in git("ls-tree","--name-only",BASE+":ml").decode().splitlines():
            if path.endswith(".py") and path==Path(path).name:
                (frozen/path).write_bytes(git("show",BASE+":ml/"+path))
        for folder in ("models","ocrdata"):
            shutil.copytree(ML/folder,frozen/folder)
        (CACHE/"v14").mkdir(exist_ok=True)
        (CACHE/"phase2/plan-symbols-14").mkdir(parents=True,exist_ok=True)
        results = {}
        env = dict(os.environ,OMP_NUM_THREADS="1",OMP_THREAD_LIMIT="1",ENVISIONER_CPU_THREADS="1",ENVISIONER_BACKEND="onnx",
                   ENVISIONER_BENCH_SCANS="1" if "--scans" in sys.argv else "0",
                   ENVISIONER_BENCH_COMPACT="1" if "--compact" in sys.argv else "0",
                   ENVISIONER_MAX_PIXELS="16000000")
        for folder,reverse in ((frozen,False),(ML,True)):
            cmd = [sys.executable,"-B","-X","utf8",__file__,str(folder),str(int(reverse)),str(int("--full" in sys.argv))]
            data = json.loads(subprocess.check_output(cmd,env=env))
            results.update(data)
            print({version:{k:v for k,v in row.items() if k!="cases"} for version,row in data.items()},flush=True)
        name = "paired_full.json" if "--full" in sys.argv else (
            "paired_compact.json" if "--compact" in sys.argv else "paired_cpu.json")
        (CACHE/"phase2/plan-symbols-14"/name).write_text(json.dumps(results,indent=2))


if __name__=="__main__":
    if len(sys.argv)==4 and not sys.argv[1].startswith("--"):
        worker(Path(sys.argv[1]),bool(int(sys.argv[2])),bool(int(sys.argv[3])))
    else:
        compare()

