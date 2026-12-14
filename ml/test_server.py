"""
test_server.py — Quick smoke test of the running ML service.

Sends plan_a_colored_residential.jpg to http://127.0.0.1:7437/convert
and prints key counts for comparison with run_20261106d (standalone script).

Expected baseline (run_20261106d):
  raw Hough segments : 46
  merged segments    : 18
  orientation        : 7H / 7V / 4D
"""

import json
import sys
import urllib.request
import urllib.error
import os

FIXTURE = os.path.join(os.path.dirname(__file__), "fixtures", "plan_a_colored_residential.jpg")
PORT = sys.argv[1] if __name__ == "__main__" and len(sys.argv) > 1 else os.environ.get("ML_TEST_PORT", "7437")
ENDPOINT = "http://127.0.0.1:%d/convert" % int(PORT)

def _multipart_body(field_name, filename, file_bytes, content_type="image/jpeg"):
    boundary = b"----PythonTestBoundary1234"
    body = (
        b"--" + boundary + b"\r\n"
        b'Content-Disposition: form-data; name="' + field_name.encode() + b'"; filename="' + filename.encode() + b'"\r\n'
        b"Content-Type: " + content_type.encode() + b"\r\n"
        b"\r\n"
        + file_bytes
        + b"\r\n--" + boundary + b"--\r\n"
    )
    return body, b"multipart/form-data; boundary=" + boundary


def main():
    if not os.path.exists(FIXTURE):
        print(f"ERROR: fixture not found: {FIXTURE}")
        sys.exit(1)

    with open(FIXTURE, "rb") as f:
        file_bytes = f.read()

    print(f"[test] Sending {len(file_bytes)/1024:.1f} KB to {ENDPOINT}")

    body, content_type = _multipart_body("image", "plan_a_colored_residential.jpg", file_bytes)

    req = urllib.request.Request(
        ENDPOINT,
        data=body,
        headers={
            "Content-Type": content_type.decode(),
            "Origin": "http://localhost:5173",
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            status = resp.status
            data = json.loads(resp.read())
    except urllib.error.HTTPError as e:
        err_body = e.read().decode(errors="replace")
        print(f"HTTP {e.code}: {err_body}")
        sys.exit(1)
    except Exception as ex:
        print(f"Request error: {ex}")
        sys.exit(1)

    print(f"\n[test] HTTP {status}")
    print(f"  run_id    : {data.get('run_id')}")
    print(f"  provider  : {data.get('provider')}")
    print(f"  model     : {data.get('model_checkpoint')}")

    inp = data.get("input", {})
    print(f"\n  Input")
    print(f"    original    : {inp.get('original_width')} x {inp.get('original_height')} px")
    print(f"    processing  : {inp.get('processing_width')} x {inp.get('processing_height')} px")
    print(f"    scale       : {inp.get('scale'):.4f}")

    t = data.get("timings", {})
    print(f"\n  Timings")
    print(f"    preprocess  : {t.get('preprocess_ms')} ms")
    print(f"    inference   : {t.get('inference_ms')} ms")
    print(f"    extraction  : {t.get('extraction_ms')} ms")
    print(f"    total       : {t.get('total_ms')} ms")

    c = data.get("counts", {})
    print(f"\n  Counts")
    print(f"    wall pixels : {c.get('wall_pixels')}  ({c.get('wall_pct')}%)")
    print(f"    skeleton px : {c.get('skeleton_pixels')}")
    print(f"    junctions   : {c.get('junction_local_maxima_thr03')}")
    print(f"    raw Hough   : {c.get('raw_hough_segments')}")
    print(f"    merged      : {c.get('merged_segments')}  (baseline: 18)")
    print(f"    H/V/D       : {c.get('h_segments')}/{c.get('v_segments')}/{c.get('diagonal_segments')}  (baseline: 7/7/4)")
    print(f"    rooms active: {c.get('room_classes_active')}")

    segs = data.get("segments_original_px", [])
    print(f"\n  Segments ({len(segs)} total)")
    for s in segs[:5]:
        print(f"    ({s['x1']},{s['y1']}) -> ({s['x2']},{s['y2']})  {s['orientation']}  {s['length_px']:.1f}px")
    if len(segs) > 5:
        print(f"    ... and {len(segs)-5} more")

    oe = data.get("opening_evidence", {})
    print(f"\n  Opening evidence")
    print(f"    door px     : {oe.get('door_pixels')}")
    print(f"    window px   : {oe.get('window_pixels')}")

    warns = data.get("warnings", [])
    if warns:
        print(f"\n  Warnings: {warns}")

    lims = data.get("limitations", [])
    if lims:
        print(f"\n  Limitations: {lims}")

    print("\n[test] PASS")


if __name__ == "__main__":
    main()

