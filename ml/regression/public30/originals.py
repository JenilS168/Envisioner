"""Fetch just the selected aligned scan images from CubiCasa's public ZIP64 archive."""
import io
import json
from pathlib import Path
from urllib.request import Request, urlopen
import zipfile

HERE = Path(__file__).resolve().parent
CACHE = HERE.parents[1] / "training/external_cache/public30"
ARCHIVE = "https://zenodo.org/api/records/2613548/files/cubicasa5k.zip/content"


class RemoteZip(io.RawIOBase):
    def __init__(self, length):
        self.length = length
        self.pos = self.offset = 0
        self.block = b""

    def seek(self, offset, whence=0):
        self.pos = [0, self.pos, self.length][whence] + offset
        return self.pos

    def tell(self):
        return self.pos

    def read(self, size=-1):
        end = self.length if size < 0 else min(self.pos + size, self.length)
        if end <= self.pos:
            return b""
        if self.pos < self.offset or end > self.offset + len(self.block):
            last = min(self.length, max(end, self.pos + 131072)) - 1
            request = Request(ARCHIVE, headers={"Range": f"bytes={self.pos}-{last}"})
            with urlopen(request, timeout=60) as response:
                if response.headers.get("Content-Range") != f"bytes {self.pos}-{last}/{self.length}":
                    raise ValueError("Archive server returned a different byte range")
                self.block = response.read()
            self.offset = self.pos
        result = self.block[self.pos-self.offset:end-self.offset]
        self.pos = end
        return result


if __name__ == "__main__":
    with urlopen(Request(ARCHIVE, headers={"Range": "bytes=0-0"}), timeout=60) as response:
        length = int(response.headers["Content-Range"].split("/")[-1])
    with zipfile.ZipFile(RemoteZip(length)) as archive:
        scans = {Path(s).parent.name:s for s in archive.namelist() if s.endswith("/F1_scaled.png")}
        for case in json.loads((HERE / "manifest.json").read_text()):
            if case["source"] == "cubi":
                member = scans[case["id"].split("/")[-1]]
                target = CACHE / (case["key"]+".scan.png")
                if not target.exists():
                    target.write_bytes(archive.read(member))
                svg = CACHE / (case["key"]+".svg")
                if not svg.exists():
                    svg.write_bytes(archive.read(member.replace("F1_scaled.png", "model.svg")))
                print(member, target.stat().st_size, flush=True)
