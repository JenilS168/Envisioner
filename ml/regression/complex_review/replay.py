"""Replay source-panel crops. Landmark coordinates are in crop pixels."""
import sys, json
from pathlib import Path
import numpy as np
import torch

HERE = Path(__file__).resolve().parent
ML = HERE.parents[1]
sys.path.insert(0,str(ML))
import server

# Marked source centerlines include openings along straight host walls.
SPANS = {
    "garage": [(407,119,534,119),(536,120,536,284),(383,285,535,285),(382,179,382,283),
               (250,45,333,45),(335,48,335,116),(335,118,306,143),(266,144,304,144),
               (62,59,62,176),(16,146,16,284),(161,203,161,283),(214,177,214,239),(260,220,260,278)],
    "stairs": [(29,46,308,46),(308,47,308,287),(29,48,29,376),(162,47,162,180),
               (29,183,122,183),(122,184,122,240),(29,240,122,240),(221,222,307,222),
               (29,332,215,332),(29,380,156,380),(251,327,307,327)],
    "compact":[(66,46,400,46),(66,47,66,344),(401,46,401,344),(66,345,400,345),
               (198,47,198,104),(236,47,236,224),(351,47,351,111),(237,112,400,112),
               (66,190,192,190),(237,225,400,225),(236,226,236,344)],
    "color":[(27,19,346,19),(27,21,27,413),(346,20,346,304),(27,147,345,147),
             (186,20,186,145),(100,153,100,302),(28,239,100,239),(27,305,345,305),(186,308,186,413)]
}

def evaluate(segments, spans):
    hit=total=0
    for x,y,X,Y in spans:
        v=np.array([X-x,Y-y])
        pts=np.array([x,y])+np.linspace(0,1,int(np.linalg.norm(v))+1)[:,None]*v
        ok=np.zeros(len(pts),bool)
        for seg in segments:
            a=np.array([seg["x1"],seg["y1"]])
            d=np.array([seg["x2"],seg["y2"]])-a
            n=d@d
            if not n or abs(v@d)<.97*np.linalg.norm(v)*np.sqrt(n):continue
            t=np.clip((pts-a)@d/n,0,1)
            ok |= np.linalg.norm(pts-a-t[:,None]*d,axis=1)<=4
        hit+=int(ok.sum()); total+=len(ok)
    return [hit,total]

if __name__=="__main__":
    import argparse
    parser=argparse.ArgumentParser()
    parser.add_argument("label")
    parser.add_argument("--checkpoint",type=Path,default=ML/"baseline_frozen/model_best_val_loss_var.pkl")
    args=parser.parse_args()
    server._device=torch.device("cuda" if torch.cuda.is_available() else "cpu")
    server._model=server.load_model(str(args.checkpoint),server._device)
    server._checkpoint_path=str(args.checkpoint)
    for name in SPANS:
        result=server.run_inference((HERE/(name+".png")).read_bytes(),name+".png")
        (HERE/(args.label+"_"+name+".json")).write_text(json.dumps(result))
        print(name,evaluate(result["segments_original_px"],SPANS[name]),result["counts"]["graph_true_dangling"],[i["type"] for i in result.get("furniture_candidates",[])],flush=True)
