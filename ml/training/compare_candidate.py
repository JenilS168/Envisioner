"""Compare two checkpoints on a saved v2 split and the partial real-plan reference."""
import argparse
import json
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageDraw

import train
import server


def real_coverage(result, reference):
    segments = result["segments_original_px"]
    hits = total = 0
    for x1, y1, x2, y2 in reference["walls"]:
        a = np.array([x1, y1])
        delta = np.array([x2-x1, y2-y1])
        points = a + np.linspace(0, 1, int(np.linalg.norm(delta))+1)[:, None] * delta
        covered = np.zeros(len(points), dtype=bool)
        for s in segments:
            start = np.array([s["x1"], s["y1"]])
            direction = np.array([s["x2"], s["y2"]]) - start
            length = np.linalg.norm(direction)
            if not length or abs(delta @ direction) < .966 * np.linalg.norm(delta) * length:
                continue
            t = np.clip((points-start) @ direction / length**2, 0, 1)
            covered |= np.linalg.norm(points-start-t[:,None]*direction, axis=1) <= 4
        hits += int(covered.sum())
        total += len(points)
    scores = {"wall_samples_matched": hits, "wall_samples_total": total}
    for kind in ["door", "window"]:
        remaining = [c["centroid_orig_px"] for c in result["opening_candidates"] if c["type"] == kind]
        matched = 0
        for ref in reference[kind+"s"]:
            distances = [np.hypot(p["x"]-ref[0], p["y"]-ref[1]) for p in remaining]
            if distances and min(distances) <= 6:
                remaining.pop(int(np.argmin(distances)))
                matched += 1
        scores[kind] = [matched, len(reference[kind+"s"])]
    return scores


def evaluate(path, run, data, ids, label):
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model = server.load_model(str(path), device)
    dataset = train.SynthDataset(data, ids)
    counts = np.zeros((3, 3), dtype=np.int64)
    loss = 0.
    with torch.inference_mode():
        for i in range(0, len(ids), 2):
            batch = dataset.collate([dataset[j] for j in range(i, min(i+2, len(ids)))])
            out = model(batch["image"].to(device))
            targets = [batch[k].to(device) for k in ["room_seg","icon_seg","icon_mask"]]
            loss += float(train.compute_loss(out,*targets)[0]) * len(out)
            room = out[:,21:33].argmax(1)
            icon = out[:,33:].argmax(1)
            for j,(pred,gt) in enumerate([(room==2, targets[0]==2),(icon==2,targets[1]==2),(icon==1,targets[1]==1)]):
                # The generator supplies the full wall band, including known non-wall interior.
                counts[j] += [int((pred & gt).sum()), int(pred.sum()), int(gt.sum())]
    fixture = train.ML_DIR / "fixtures"
    ref = json.loads((fixture / "plan_a_review_landmarks.json").read_text())
    image = fixture / ref["image"]
    server._device, server._model, server._checkpoint_path = device, model, str(path)
    result = server.run_inference(image.read_bytes(), image.name)
    (run / (label+"_fixture.json")).write_text(json.dumps(result,indent=2))
    overlay = Image.open(image).convert("RGB")
    draw = ImageDraw.Draw(overlay)
    for s in result["segments_original_px"]:
        draw.line((s["x1"],s["y1"],s["x2"],s["y2"]),fill="magenta",width=2)
    for c in result["opening_candidates"]:
        p = c["centroid_orig_px"]
        x,y = p["x"],p["y"]
        draw.ellipse((x-3,y-3,x+3,y+3),fill="blue" if c["type"]=="window" else "orange")
    overlay.save(run / (label+"_fixture.png"))
    return {"synthetic_loss":loss/len(ids), "synthetic_pixel_f1":dict(zip(["wall","door","window"],
            (2*counts[:,0]/(counts[:,1]+counts[:,2])).tolist())), "real_landmarks":real_coverage(result,ref),
            "real_segments":len(result["segments_original_px"]), "real_opening_candidates":len(result["opening_candidates"])}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("run",type=Path)
    args = parser.parse_args()
    manifest = json.loads((args.run/"split_manifest.json").read_text())
    export = train.export_inference(args.run/"checkpoints/best.pt", args.run/"envisioner_candidate.pkl")
    results = {name:evaluate(path,args.run,Path(manifest["data_dir"]),manifest["val"],name)
               for name,path in [("baseline",train.BASELINE_FROZEN),("candidate",export)]}
    (args.run/"comparison.json").write_text(json.dumps(results,indent=2))
    print(json.dumps(results,indent=2))
