"""Preserve the clean linework structural branch without importing Torch at runtime."""
import json
import torch
import onnxruntime as ort
import numpy as np
from pages17 import ROOT, CACHE, digest
from plan_bands import predictor, MODEL

EXPECTED="ac328e7549a1da10dbbc57ad254d84158e8d9e1c62692210c6a42dbd9d74bdba"

def export():
    if digest(MODEL)!=EXPECTED:
        raise ValueError("band model changed")
    torch.set_num_threads(1)
    net=predictor().eval()
    dest=ROOT/"bands.onnx"
    x=torch.zeros(1,1,256,256)
    with torch.no_grad():
        torch.onnx.export(net,x,dest,input_names=["ink"],output_names=["bands"],dynamo=False,opset_version=17)
        options=ort.SessionOptions()
        options.intra_op_num_threads=1
        sess=ort.InferenceSession(str(dest),options,providers=["CPUExecutionProvider"])
        bands=np.load(CACHE/"v11/bands.npy",mmap_mode="r")
        rows=json.loads((CACHE/"v11/bands-split.json").read_bytes())["validation"]
        errors=[]
        for row in rows[:16]:
            batch=torch.from_numpy(bands[row["index"]:row["index"]+1,:1].copy()).float()/255
            a=sess.run(None,{"ink":batch.numpy()})[0]
            errors.append(float(np.max(np.abs(a-net(batch).numpy()))))
        if max(errors)>.002:raise ValueError("clean model parity")
    print(max(errors),digest(dest))
    (ROOT/"band_export.json").write_text(json.dumps(dict(source=EXPECTED,sha256=digest(dest),errors=errors)))

if __name__=="__main__":
    export()
