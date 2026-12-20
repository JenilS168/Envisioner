"""Optional CPU-stage counters for a serial benchmark worker."""
from functools import wraps
import json
import time


def instrument(namespace, log=False):
    # The server handles one image at a time. OCR runs on a separate thread.
    # thread_time excludes CPU consumed by that thread from the other stages.
    durations={}
    calls={}

    def measure(name,fn):
        @wraps(fn)
        def wrapper(*args,**kwargs):
            start=time.thread_time()
            try:
                return fn(*args,**kwargs)
            finally:
                durations[name]=durations.get(name,0)+time.thread_time()-start
                calls[name]=calls.get(name,0)+1
        return wrapper

    for name in ("_model","detect_furniture","suggestions","cad_details","mixed_items",
                 "supplemental_items","read_plan_text","run_wall_extraction","detect_stairs",
                 "refine_windows","align_openings","resolve_seating","class_mask",
                 "sheet_items","reconcile_openings","reconcile_symbols"):
        if name in namespace:
            namespace[name]=measure(name,namespace[name])
    if log:
        original=namespace["run_inference"]

        @wraps(original)
        def convert(*args,**kwargs):
            durations.clear()
            calls.clear()
            result=original(*args,**kwargs)
            # No image, OCR content or file names in the diagnostic log.
            report=dict(thread_ms={k:round(t*1000) for k,t in durations.items()},calls=calls)
            print("[CPU stages] "+json.dumps(report),flush=True)
            return result

        namespace["run_inference"]=convert
    return durations,calls
