"""Start the packaged Envisioner app with the installed ML interpreter."""
import json
import socket
import subprocess
import sys
import time
import webbrowser
from pathlib import Path
from urllib.error import URLError
from urllib.request import ProxyHandler, build_opener

ROOT = Path(__file__).resolve().parent
LOCAL = build_opener(ProxyHandler({}))
UI = "http://localhost:5173"
HEALTH = "http://127.0.0.1:7437/health"


def ready(url):
    try:
        with LOCAL.open(url, timeout=1) as response:
            body = response.read(16384)
    except (URLError, OSError):
        return False
    if url == HEALTH:
        return json.loads(body).get("pipeline_version") == "plan-symbols-2"
    return b"<title>envisioner</title>" in body.lower()


def start(url, port, args, children):
    if ready(url):
        return
    for host in ("127.0.0.1", "localhost"):
        try:
            with socket.create_connection((host, port), timeout=.5):
                raise RuntimeError(f"Port {port} is occupied. Close the other service and retry.")
        except OSError:
            pass
    child = subprocess.Popen([sys.executable, "-B", *args], cwd=ROOT)
    children.append(child)
    for _ in range(120):
        if ready(url):
            return
        if child.poll() is not None:
            break
        time.sleep(.5)
    raise RuntimeError(f"Service on port {port} failed to start. See the output above.")


def main():
    children = []
    try:
        backend = ROOT if (ROOT / "server.py").is_file() else ROOT.parents[1]
        weights = backend / "envisioner_review.pkl"
        if not weights.is_file():
            weights = backend / "training/runs/v2_20261125_114009/envisioner_review.pkl"
        start(HEALTH, 7437, [str(backend / "server.py"), "--checkpoint", str(weights)], children)
        start(UI, 5173, ["-m", "http.server", "5173", "--bind", "127.0.0.1", "--directory", "app"], children)
        print("Envisioner is ready at " + UI, flush=True)
        webbrowser.open(UI)
        if children:
            print("Keep this window open while using the converter. Press Ctrl+C to stop.")
            while all(child.poll() is None for child in children):
                time.sleep(1)
    except KeyboardInterrupt:
        pass
    finally:
        for child in children:
            if child.poll() is None:
                child.terminate()
                child.wait()


if __name__ == "__main__":
    main()
