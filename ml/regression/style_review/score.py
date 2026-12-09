"""Count one-to-one bed center matches inside visible bed outlines in crop pixels."""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
BEDS = {
    1: [(311,98,371,152), (82,310,133,376), (306,302,371,354)],
    2: [], 3: [],
    4: [(29,43,82,87)],
    5: [(42,41,96,102), (16,250,77,302)],
    6: [(51,27,90,75), (177,26,217,75), (84,141,130,182)],
    7: [(74,28,101,85), (166,28,195,86), (18,158,76,211)],
}


def bed_score(items, reference):
    remaining = list(reference)
    matched = extra = 0
    for item in items:
        if item["type"] != "bed":
            continue
        x,y = item["cx"],item["cy"]
        box = next((b for b in remaining if b[0]<=x<=b[2] and b[1]<=y<=b[3]),None)
        if box is None:
            extra += 1
        else:
            matched += 1
            remaining.remove(box)
    return dict(matched=matched, extra=extra, missed=len(remaining))


if __name__ == "__main__":
    scores = {}
    for number, ref in BEDS.items():
        row = {}
        for label in ("baseline","final"):
            result=json.loads((HERE/f"{label}_plan{number}.json").read_text())
            items=result["furniture_candidates"]
            accepted=[x for x in items if not x.get("needs_review")]
            row[label] = dict(beds=bed_score(accepted,ref), all_candidate_beds=bed_score(items,ref),
                              imported=len(accepted), review=len(items)-len(accepted),
                              stair_flights=len(result["stair_candidates"]),
                              loose_ends=result["counts"]["graph_true_dangling"])
        scores[number]=row
    (HERE/"scores.json").write_text(json.dumps(scores,indent=2))
    for n,row in scores.items():
        print(n,row["baseline"],row["final"])
