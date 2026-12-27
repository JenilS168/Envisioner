"""Diagnostic for Windows hosts without Docker. Run as a fresh Python process.

The job caps committed memory. Linux cgroup usage still requires container_peak.py.
Only this worker and its descendants enter the anonymous job.
"""
import ctypes as ct
import json
import os
from pathlib import Path
import sys
import time

import psutil

ML=Path(__file__).resolve().parents[1]
CACHE=ML/"training/external_cache"
LIMIT=2*1024**3


def limit_worker():
    from ctypes.wintypes import BOOL, DWORD, HANDLE
    from ctypes import c_size_t as SIZE_T, c_longlong as LARGE_INTEGER
    api=ct.WinDLL("kernel32",use_last_error=True)
    # JOBOBJECT_EXTENDED_LIMIT_INFORMATION includes BASIC_LIMIT_INFORMATION
    # followed by six IO_COUNTERS and four byte counts.
    class Limits(ct.Structure):
        _fields_=[("process_time",LARGE_INTEGER),("job_time",LARGE_INTEGER),("flags",DWORD),
                  ("min_ws",SIZE_T),("max_ws",SIZE_T),("process_limit",DWORD),("affinity",SIZE_T),
                  ("priority",DWORD),("scheduling",DWORD),("io",ct.c_ulonglong*6),
                  ("process_bytes",SIZE_T),("job_bytes",SIZE_T),("peak_process",SIZE_T),("peak_job",SIZE_T)]

    def call(name,returns,*params):
        func=getattr(api,name)
        func.restype=returns
        func.argtypes=params
        return func
    create=call("CreateJobObjectW",HANDLE,ct.c_void_p,ct.c_wchar_p)
    configure=call("SetInformationJobObject",BOOL,HANDLE,ct.c_int,ct.c_void_p,DWORD)
    query=call("QueryInformationJobObject",BOOL,HANDLE,ct.c_int,ct.c_void_p,DWORD,ct.c_void_p)
    assign=call("AssignProcessToJobObject",BOOL,HANDLE,HANDLE)
    current=call("GetCurrentProcess",HANDLE)
    job=create(None,None)
    if not job:
        raise ct.WinError(ct.get_last_error())
    info=Limits()
    info.flags=0x200  # JOB_OBJECT_LIMIT_JOB_MEMORY
    info.job_bytes=LIMIT
    extended=9
    if not configure(job,extended,ct.byref(info),ct.sizeof(info)) or not assign(job,current()):
        raise ct.WinError(ct.get_last_error())

    def peak():
        data=Limits()
        if not query(job,extended,ct.byref(data),ct.sizeof(data),None):
            raise ct.WinError(ct.get_last_error())
        assert data.flags&0x200 and data.job_bytes==LIMIT
        return data.peak_job
    return peak


def main():
    if sys.platform!="win32":
        raise SystemExit("Use container_peak.py with Docker on Linux")
    os.environ.update(OMP_NUM_THREADS="1",OMP_THREAD_LIMIT="1",ENVISIONER_CPU_THREADS="1",
                      ENVISIONER_BACKEND="onnx",ENVISIONER_MAX_PIXELS="16000000")
    proc=psutil.Process()
    allowed=proc.cpu_affinity()
    proc.cpu_affinity([allowed[min(2,len(allowed)-1)]])
    peak=limit_worker()
    print("Worker CPU",proc.cpu_affinity(),"commit limit",LIMIT,"bytes, startup peak",peak(),flush=True)
    sys.path.insert(0,str(ML))
    import cv2
    cv2.setNumThreads(1)
    v17="--v17" in sys.argv
    if v17:
        import server17 as server
        server.engine("fields")
        server.engine("bands")
    else:
        import server
        import onnx_cpu
        import torch
        torch.set_num_threads(1)
        server._device=torch.device("cpu")
        server._checkpoint_path=str(ML/"models/envisioner_review.pkl")
        server._model=onnx_cpu.structural_predictor(server._checkpoint_path)
    rows=[]
    for path in (ML/"fixtures/plan_a_colored_residential.jpg", CACHE/"public30/cc5k_7037.scan.png",
                 CACHE/"square16mp.png", CACHE/"public30/cc5k_1319.scan.png",
                 CACHE/"public30/cc5k_287.scan.png", CACHE/"public30/cc5k_5100.scan.png",
                 CACHE/"public30/cc5k_7606.scan.png", CACHE/"square16mp.png"):
        start=time.perf_counter()
        response=server.run_inference(path.read_bytes(),path.name)
        assert response["schema_version"]=="1.1" and response["segments_original_px"]
        assert not any("text unavailable" in w.lower() for w in response["warnings"])
        if path.stem=="square16mp":
            assert sorted(r["name"] for r in response["room_labels"])==["Bedroom","Bedroom","Hall"]
            assert any(abs(r["refLengthMeters"]-12.8016)<.01 for r in response["scale_suggestions"])
        rows.append(dict(plan=path.name,seconds=round(time.perf_counter()-start,3),peak_job=peak()))
        print(rows[-1],flush=True)
    assert len(proc.cpu_affinity())==1 and 0<peak()<=LIMIT
    result=dict(version=server.PIPELINE_VERSION,limit=LIMIT,peak_committed=peak(),
                peak_working_set=proc.memory_info().peak_wset,requests=rows)
    dest=CACHE/"v16/windows_budget.json"
    if v17:
        import statistics
        from hashlib import sha256
        dest=CACHE/"v17/windows_budget.json"
        times=[r["seconds"] for r in rows]
        result.update(median=statistics.median(times),p95=statistics.quantiles(times,n=100,method="inclusive")[94],
                      manifest=sha256((ML/"models/v17/SHA256SUMS").read_bytes()).hexdigest(),cpus=1)
    dest.parent.mkdir(parents=True,exist_ok=True)
    dest.write_text(json.dumps(result,indent=2))
    if v17:
        assert peak()<LIMIT and result["median"]<=3.5 and result["p95"]<=5


if __name__=="__main__":
    main()
