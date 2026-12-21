"""Replay the installed candidate on a private, one-core CPU HTTP server.
Run from repo root. Requires the public30, v14, and review caches.
Host working-set sampling is diagnostic only. Docker uses container_peak.py.
"""
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import time
from urllib.request import urlopen

import psutil


def run():
    ml=Path(__file__).resolve().parents[1]
    logs=ml/"training/external_cache/v15"
    logs.mkdir(parents=True,exist_ok=True)
    env=dict(os.environ,OMP_NUM_THREADS="1",OMP_THREAD_LIMIT="1",ENVISIONER_CPU_THREADS="1",
             ENVISIONER_BACKEND="onnx",ENVISIONER_MAX_PIXELS="16000000",ENVISIONER_PROFILE_CPU="1")
    python=[sys.executable,"-B","-u","-X","utf8"]
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        port=str(sock.getsockname()[1])
    worker=("import sys,runpy,psutil; sys.path.insert(0,'ml'); p=psutil.Process(); "
            "cores=p.cpu_affinity(); p.cpu_affinity([cores[min(2,len(cores)-1)]]); "
            "runpy.run_path('ml/server.py',run_name='__main__')")
    logname="probe_http.log" if "--probe" in sys.argv else "http15.log"
    with (logs/logname).open("w",encoding="utf8") as log:
        proc=subprocess.Popen([*python,"-c",worker,"--host","127.0.0.1","--port",port,"--device","cpu"],
                              cwd=ml.parent,env=env,stdout=log,stderr=log,
                              creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        root=psutil.Process(proc.pid)
        try:
            for _ in range(120):
                if proc.poll() is not None:
                    raise RuntimeError(f"Server exited. See {log.name}")
                try:
                    with urlopen("http://127.0.0.1:"+port+"/health",timeout=12) as response:
                        health=json.load(response)
                    break
                except OSError:
                    time.sleep(1)
            else:
                raise TimeoutError("Startup failed")
            if health["pipeline_version"]!="plan-symbols-15":
                raise RuntimeError(health)
            print(health,flush=True)
            if "--probe" in sys.argv:
                from container_peak import http_checks
                _,requests=http_checks("http://127.0.0.1:"+port)
                sample=dict(platform=sys.platform,requests=requests,health=health)
                if sys.platform=="win32":
                    sample["process_peaks"]=[s.memory_info().peak_wset for s in [root,*root.children(recursive=True)]]
                (logs/"host_probe.json").write_text(json.dumps(sample,indent=2))
                print([(r.get("plan",r.get("pixels")),r["seconds"]) for r in requests])
                return
            for script in ("ml/test_server.py","ml/regression/public30/phase2.py","ml/regression/phase2_extra.py"):
                with (logs/(Path(script).stem+".log")).open("w",encoding="utf8") as f:
                    subprocess.run([*python,script,port],check=True,cwd=ml.parent,stdout=f,stderr=f,env=env)
                if sys.platform=="win32":
                    peaks=[s.memory_info().peak_wset for s in [root,*root.children(recursive=True)]]
                    (logs/"peaks.json").write_text(json.dumps(peaks))
                print(script,"completed",flush=True)
        finally:
            if proc.poll() is None:
                for child in root.children(recursive=True):
                    if child.is_running():
                        child.terminate()
                if proc.poll() is None:
                    proc.terminate()
                proc.wait(timeout=10)
    steps=[[*python,"ml/regression/compare_phase2.py"],[*python,"ml/regression/phase2_review.py"],
           ["node","ml/training/check_conversion.mjs","--phase2-extra"],
           [*python,"ml/training/score_geometry.py","--phase2-extra"],
           ["node","ml/regression/validate_glbs.mjs"]]
    for cmd in steps:
        with (logs/(next(Path(a).stem for a in cmd if a.startswith("ml/"))+".log")).open("w",encoding="utf8") as f:
            subprocess.run(cmd,check=True,cwd=ml.parent,stdout=f,stderr=f,env=env)
        print(f.name,flush=True)


if __name__=="__main__":
    run()
