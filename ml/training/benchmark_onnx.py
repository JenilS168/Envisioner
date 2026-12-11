"""Compare CPU exports against all frozen PyTorch networks on actual plan inputs."""
import json
from pathlib import Path
import sys
from time import perf_counter

import numpy as np
import onnxruntime as ort
from onnxruntime.quantization import QuantType, quantize_dynamic
from PIL import Image
import torch
from torch.nn import functional as F

ML = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ML))
import server
import cad_furniture
import window_strips


def main():
    output = ML/"training/external_cache/phase2/onnx"
    output.mkdir(parents=True,exist_ok=True)
    torch.set_num_threads(2)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    plans = [Image.open(ML/"fixtures"/name).convert("RGB") for name in
             ("plan_a_colored_residential.jpg","shaded_family_plan.png")]
    structure = server.load_model(str(ML/"models/envisioner_review.pkl"),torch.device("cpu"))
    # Export every skip connection with a shape-driven resize. Under eager
    # execution equal sizes are an identity and odd-size skips interpolate.
    import types
    structure._upsample_add = types.MethodType(
        lambda self,a,b:F.interpolate(a,size=b.shape[-2:],mode="bilinear",align_corners=False)+b,structure)
    models = {"structure":(structure,[server.preprocess(p)[0] for p in plans]),
              "cad":(cad_furniture.production_model()[0],[
                  1-torch.from_numpy(cad_furniture.plan_input(p)[0]).float()[None,None]/255 for p in plans]),
              "window":(window_strips.classifier(),[
                  1-torch.from_numpy(np.asarray(p.convert("L").resize((w,33))).copy()).float()[None]/255
                  for p,w in zip(plans,(128,240))])}
    results = {}
    for name,(model,inputs) in models.items():
        fp = output/(name+".onnx")
        axes = {2:"width"} if name=="window" else {2:"height",3:"width"}
        torch.onnx.export(model,inputs[0],str(fp),input_names=["image"],output_names=["logits"],
                          dynamic_axes={"image":axes},opset_version=17,dynamo=False)
        # Compare against the original eager skip logic.
        if name=="structure":
            del structure._upsample_add
        with torch.inference_mode():
            expected = [model(x).numpy() for x in inputs]
        int8 = output/(name+".int8.onnx")
        quantize_dynamic(str(fp),str(int8),weight_type=QuantType.QUInt8)
        for path in (fp,int8):
            try:
                sess = ort.InferenceSession(str(path),sess_options=options,providers=["CPUExecutionProvider"])
                checks = []
                for tensor,reference in zip(inputs,expected):
                    feed = {"image":tensor.numpy()}
                    sess.run(None,feed)
                    start = perf_counter()
                    actual = sess.run(None,feed)[0]
                    latency = perf_counter()-start
                    checks.append(dict(seconds=latency,max_abs=float(np.max(np.abs(actual-reference))),
                                       close=bool(np.allclose(actual,reference,atol=.002,rtol=.001))))
                results[path.name] = checks
                del sess
            except Exception as exc:
                results[path.name] = dict(error=str(exc))
            (output/"results.json").write_text(json.dumps(results,indent=2))


if __name__=="__main__":
    main()
