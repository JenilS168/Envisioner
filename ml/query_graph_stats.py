"""Quick query of graph stats fields from the updated server."""
import urllib.request, json

with open('ml/fixtures/plan_a_colored_residential.jpg', 'rb') as f:
    file_bytes = f.read()

boundary = b'----PythonTestBoundary1234'
body = (
    b'--' + boundary +
    b'\r\nContent-Disposition: form-data; name="image"; filename="plan_a.jpg"\r\n'
    b'Content-Type: image/jpeg\r\n\r\n' +
    file_bytes +
    b'\r\n--' + boundary + b'--\r\n'
)
req = urllib.request.Request(
    'http://127.0.0.1:7437/convert', data=body,
    headers={
        'Content-Type': 'multipart/form-data; boundary=' + boundary.decode(),
        'Origin': 'http://localhost:5173',
    }, method='POST'
)
with urllib.request.urlopen(req, timeout=120) as resp:
    d = json.loads(resp.read())

c = d['counts']
print(f"schema:                     {d['schema_version']}")
print(f"graph_segments:             {c.get('graph_segments')}")
print(f"graph_vertices:             {c.get('graph_vertices')}")
print(f"graph_edges:                {c.get('graph_edges')}")
print(f"graph_true_dangling:        {c.get('graph_true_dangling')}")
print(f"graph_splits_intersections: {c.get('graph_splits_intersections')}")
print(f"graph_splits_tjunctions:    {c.get('graph_splits_tjunctions')}")
print(f"graph_degree_hist:          {c.get('graph_degree_hist')}")
print(f"opening_candidates:         {len(d.get('opening_candidates',[]))}")
for oc in d.get('opening_candidates', []):
    print(f"  {oc['type']:8s}  area={oc['area_proc_px']:5d}px  centroid_orig=({oc['centroid_orig_px']['x']},{oc['centroid_orig_px']['y']})")

