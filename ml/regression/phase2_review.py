"""Build an offline comparison of 51 paired cases."""
import json
import sys
from pathlib import Path
from compare_phase2 import RUNS, ROOT, VERSIONS, read

ML = Path(__file__).resolve().parents[1]
if "--v17" in sys.argv:
    VERSIONS=["plan-symbols-16","plan-symbols-17"]


def source(key,domain):
    if domain=="public30":
        return ROOT/"public30"/(key+".png")
    if key=="color":
        return ML/"fixtures/plan_a_colored_residential.jpg"
    if key=="shaded":
        return ML/"fixtures/shaded_family_plan.png"
    if "-" in key:
        folder,name = key.split("-",1)
        return ML/"regression"/(folder+"_review")/(name+".png")
    return ROOT/(key+".png")


def build():
    import os
    dest = RUNS/VERSIONS[-1]
    report = read(dest/"comparison.json")
    pages = {}
    for key,stats in report["after"]["pages"].items():
        domain = stats["domain"]
        image = source(key,domain)
        if not image.is_file():
            raise FileNotFoundError(image)
        page = dict(image=Path(os.path.relpath(image,dest)).as_posix(),base=domain+"/"+key,versions=[])
        for version,label in zip(VERSIONS,["before","after"]):
            folder = RUNS/version/domain
            raw = read(folder/(key+".raw.json"))
            geometry = read(folder/(key+".geometry.json"))
            w,h = (raw["input"]["original_"+d] for d in ("width","height"))
            page.update(width=w,height=h)
            page["versions"].append(dict(stats=report[label]["pages"][key],geometry=geometry,
                symbols=raw["furniture_candidates"],stairs=raw["stair_candidates"],
                names=raw["room_labels"],dims=raw["scale_suggestions"]))
        pages[key] = page
    template = Path(__file__).with_name("phase2_review.html").read_text(encoding="utf8")
    if "--v17" in sys.argv:
        template=template.replace("v16","v17").replace("v15","v16")
    data = json.dumps(pages,separators=(",",":")).replace("<",r"\u003c")
    (dest/"review.html").write_text(template.replace("/*PAGES*/{}",data),encoding="utf8")


if __name__=="__main__":
    build()

