"""Evaluate candidate v17 in isolation without updating v16 measurements."""
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import time
from urllib.request import urlopen
import psutil

ML=Path(__file__).resolve().parents[1]
ROOT=ML/"training/external_cache/v17"
RUN=ROOT.parent/"phase2/plan-symbols-17"
PY=[sys.executable,"-B","-X","utf8","-u"]
ENV=dict(os.environ,ENVISIONER_PIPELINE="plan-symbols-17",ENVISIONER_MAX_PIXELS="16000000",ENVISIONER_PROFILE_CPU="1",
         OMP_NUM_THREADS="1",OMP_THREAD_LIMIT="1",OPENBLAS_NUM_THREADS="1",ENVISIONER_CPU_THREADS="1")

def call(name,cmd,required=True):
    with (ROOT/(name+".log")).open("w",encoding="utf8") as stream:
        result=subprocess.run(cmd,cwd=ML.parent,stdout=stream,stderr=stream,env=ENV)
    print(name,result.returncode,flush=True)
    if required:result.check_returncode()
    return result.returncode

def measure():
    from hashlib import sha256
    manifest=ML/"models/v17/SHA256SUMS"
    digest=sha256(manifest.read_bytes()).hexdigest()
    RUN.mkdir(parents=True,exist_ok=True)
    (RUN/"measured.json").write_text(json.dumps({"complete":False}))
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        port=str(sock.getsockname()[1])
    worker=("import sys,runpy,psutil;sys.path.insert(0,'ml');p=psutil.Process();"
            "p.cpu_affinity([p.cpu_affinity()[0]]);runpy.run_path('ml/server.py',run_name='__main__')")
    with (ROOT/"http.log").open("w",encoding="utf8") as f:
        proc=subprocess.Popen([*PY,"-c",worker,"--port",port,"--host","127.0.0.1"],env=ENV,
            cwd=ML.parent,stdout=f,stderr=f,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        root=psutil.Process(proc.pid)
        try:
            for _ in range(120):
                if proc.poll() is not None:raise RuntimeError("check http.log")
                try:
                    with urlopen("http://127.0.0.1:"+port+"/health",timeout=5) as r:
                        assert json.load(r)["pipeline_version"]=="plan-symbols-17"
                    break
                except OSError:time.sleep(1)
            else:raise TimeoutError("startup")
            for name in ("test_server","regression/public30/phase2","regression/phase2_extra"):
                call(Path(name).name,PY+["ml/"+name+".py",port,"--v17"])
            if sha256(manifest.read_bytes()).hexdigest()!=digest:raise RuntimeError("Model changed during replay")
            (RUN/"measured.json").write_text(json.dumps({"complete":True,"manifest":digest}))
            if sys.platform=="win32":
                peaks=[p.memory_info().peak_wset for p in [root,*root.children(recursive=True)]]
                (ROOT/"peaks.json").write_text(json.dumps(peaks))
        finally:
            if proc.poll() is None:
                for child in root.children(recursive=True):
                    if child.is_running():child.terminate()
                if proc.poll() is None:proc.terminate()
                proc.wait(timeout=10)

def exports():
    bad=call("calibrated",["node","ml/training/check_conversion.mjs","--phase2-extra","--v17"],False)
    call("geometry",PY+["ml/training/score_geometry.py","--phase2-extra","--v17"])
    call("glbs",["node","ml/regression/validate_glbs.mjs","--v17"])
    if bad:raise SystemExit("One or more calibrated checks failed. See calibrated.log")

if __name__=="__main__":
    ROOT.mkdir(exist_ok=True,parents=True)
    if "--exports" not in sys.argv:measure()
    exports()
