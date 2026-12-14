"""Isolate CPU work from HTTP and UI noise on the three high-resolution controls.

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
BASE = "5f1b090"


def worker(folder, reverse):
    sys.path.insert(0,str(folder))
    import server
    import torch
    import cv2
    import onnx_cpu
    torch.set_num_threads(2)
    cv2.setNumThreads(1)
    server._device = torch.device("cpu")
    server._checkpoint_path = str(folder/"models/envisioner_review.pkl")
    server._model = onnx_cpu.structural_predictor(server._checkpoint_path)
    server.run_inference((ML/"fixtures/plan_a_colored_residential.jpg").read_bytes(),"warmup.jpg")
    readings = {}
    sizes = (1500,3500,4000)
    for size in reversed(sizes) if reverse else sizes:
        path = CACHE/f"stress{size}.png"
        data = path.read_bytes()
        start,cpu = time.perf_counter(),time.process_time()
        result = server.run_inference(data,path.name)
        readings[size] = dict(seconds=round(time.perf_counter()-start,3),
                              cpu_seconds=round(time.process_time()-cpu,3),
                              tiles=result["input"]["detail_tiles"],timings=result["timings"],
                              dangling=result["counts"]["graph_true_dangling"],
                              doors=sum(c["type"]=="door" for c in result["opening_candidates"]),
                              windows=sum(c["type"]=="window" for c in result["opening_candidates"]))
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
        results = {}
        env = dict(os.environ,OMP_NUM_THREADS="2",OMP_THREAD_LIMIT="2",ENVISIONER_BACKEND="onnx",
                   ENVISIONER_MAX_PIXELS="16000000")
        for folder,reverse in ((frozen,False),(ML,True)):
            cmd = [sys.executable,"-B","-X","utf8",__file__,str(folder),str(int(reverse))]
            data = json.loads(subprocess.check_output(cmd,env=env))
            results.update(data)
            print(data,flush=True)
        (CACHE/"phase2/plan-symbols-10/paired_cpu.json").write_text(json.dumps(results,indent=2))


if __name__=="__main__":
    if len(sys.argv)==3:
        worker(Path(sys.argv[1]),bool(int(sys.argv[2])))
    else:
        compare()

