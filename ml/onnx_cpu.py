"""Load the FP32 graph derived from the matching frozen structural checkpoint."""
from hashlib import sha256
from pathlib import Path
import os

import onnxruntime as ort
import torch


def structural_predictor(checkpoint):
    with open(checkpoint,"rb") as f:
        from hashlib import file_digest
        digest = file_digest(f,sha256).hexdigest()
    if digest!="29fd27c0ac6d789f37fc3617c73149de371cfc6b20252f822ea8651496c48f44":
        raise ValueError("The FP32 export requires the frozen envisioner_review.pkl checkpoint")
    options = ort.SessionOptions()
    options.intra_op_num_threads = max(1,int(os.environ.get("ENVISIONER_CPU_THREADS","2")))
    # Fixed batch and bounded shapes (<=512 px). Reuse allocations across
    # the serial full sheet and the two identical 384px crop shapes.
    options.enable_cpu_mem_arena = True
    options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    options.enable_mem_pattern = True
    session = ort.InferenceSession(str(Path(__file__).with_name("models")/"phase2"/"structure.onnx"),
                                   sess_options=options,providers=["CPUExecutionProvider"])
    def predict(tensor):
        return torch.from_numpy(session.run(None,{"image":tensor.numpy()})[0])
    return predict
