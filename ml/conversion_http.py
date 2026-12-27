"""Shared v1.1 HTTP transport. Subclasses supply health and conversion."""
from __future__ import annotations
import cgi
import io
import json
import os
import secrets
import shutil
import tempfile
from http.server import BaseHTTPRequestHandler
from PIL import Image

MAX_IMAGE_BYTES=15*1024*1024
MAX_IMAGE_DIM=8000
_DEFAULT_ORIGINS = {
    "http://localhost:5173",
    "http://127.0.0.1:5173",
}
_ENV_ORIGINS = {
    o.strip().rstrip("/")
    for o in os.environ.get("ENVISIONER_ALLOWED_ORIGINS", "").split(",")
    if o.strip()
}
ALLOWED_ORIGINS = _DEFAULT_ORIGINS | _ENV_ORIGINS

class ConversionHandler(BaseHTTPRequestHandler):
    """Minimal HTTP/1.1 request handler — no Flask/FastAPI dependency."""

    # Silence default access log to keep terminal readable; remove to restore.
    def log_message(self, fmt: str, *args: object) -> None:
        pass

    # ------------------------------------------------------------------
    # CORS helpers
    # ------------------------------------------------------------------

    def _origin(self) -> str:
        return self.headers.get("Origin", "")

    def _origin_allowed(self, origin: str) -> bool:
        if "*" in ALLOWED_ORIGINS:
            return True
        return origin in ALLOWED_ORIGINS

    def _add_cors(self) -> None:
        origin = self._origin()
        if "*" in ALLOWED_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin or "*")
            if origin:
                self.send_header("Vary", "Origin")
        elif origin in ALLOWED_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header(
            "Access-Control-Allow-Headers",
            "Content-Type, Content-Disposition",
        )
        self.send_header("Access-Control-Max-Age", "3600")

    def _reject_origin(self) -> bool:
        """Return True (and send 403) when Origin is non-empty and not allowed."""
        origin = self._origin()
        if origin and not self._origin_allowed(origin):
            self._send_json({"error": "Origin not allowed"}, 403)
            return True
        return False

    # ------------------------------------------------------------------
    # Response helpers
    # ------------------------------------------------------------------

    def _send_json(self, obj: dict, status: int = 200) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self._add_cors()
        self.end_headers()
        self.wfile.write(body)

    # ------------------------------------------------------------------
    # Routing
    # ------------------------------------------------------------------

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._add_cors()
        self.end_headers()

    def do_GET(self) -> None:
        if self.path in ("/", "/health"):
            if self.path == "/health" and self._reject_origin():
                return
            self._handle_health()
        else:
            if self._reject_origin():
                return
            self._send_json({"error": "Not found"}, 404)

    def do_POST(self) -> None:
        if self._reject_origin():
            return
        if self.path == "/convert":
            self._handle_convert()
        else:
            self._send_json({"error": "Not found"}, 404)

    # ------------------------------------------------------------------
    # GET /health
    # ------------------------------------------------------------------

    # ------------------------------------------------------------------
    # POST /convert
    # ------------------------------------------------------------------

    def _handle_convert(self) -> None:
        run_id = secrets.token_hex(12)

        # --- Check Content-Length early ---
        content_length_hdr = self.headers.get("Content-Length", "")
        if content_length_hdr:
            try:
                cl = int(content_length_hdr)
                if cl > MAX_IMAGE_BYTES + 65536:  # 15 MB + generous header headroom
                    self._send_json(
                        {"error": "Request body too large (max 15 MB image)", "run_id": run_id},
                        400,
                    )
                    return
            except ValueError:
                self._send_json({"error":"Invalid Content-Length","run_id":run_id},400)
                return
        if not content_length_hdr or cl<=0:
            self._send_json({"error":"Expected image payload","run_id":run_id},400)
            return

        # --- Parse multipart/form-data ---
        content_type_hdr = self.headers.get("Content-Type", "")
        if not content_type_hdr.startswith("multipart/form-data"):
            self._send_json(
                {"error": "Expected multipart/form-data", "run_id": run_id}, 400
            )
            return

        # cgi.FieldStorage reads from rfile; wrap headers
        environ = {
            "REQUEST_METHOD": "POST",
            "CONTENT_TYPE": content_type_hdr,
        }
        try:
            form = cgi.FieldStorage(
                fp=self.rfile,
                headers=self.headers,
                environ=environ,
            )
        except Exception as exc:
            self._send_json(
                {"error": f"Failed to parse multipart body: {exc}", "run_id": run_id}, 400
            )
            return

        if "image" not in form:
            self._send_json(
                {"error": "Missing 'image' field in multipart form", "run_id": run_id}, 400
            )
            return

        field = form["image"]
        if isinstance(field,list) or field.file is None:
            self._send_json({"error":"Expected a single image","run_id":run_id},400)
            return
        filename = getattr(field, "filename", None) or "upload"

        # Validate Content-Type of the part
        part_ct = field.headers.get("Content-Type", "") if field.headers else ""
        if part_ct and not part_ct.startswith("image/"):
            self._send_json(
                {"error": f"Unsupported image Content-Type: {part_ct}", "run_id": run_id}, 400
            )
            return

        image_bytes = field.file.read()

        # Size check
        if len(image_bytes) > MAX_IMAGE_BYTES:
            self._send_json(
                {"error": f"Image too large: {len(image_bytes)} bytes (max {MAX_IMAGE_BYTES})", "run_id": run_id},
                400,
            )
            return

        if len(image_bytes) == 0:
            self._send_json({"error": "Empty image file", "run_id": run_id}, 400)
            return

        # Decode and dimension check (use a temp file to satisfy PIL)
        tmpdir = tempfile.mkdtemp(prefix="ml_server_")
        try:
            try:
                pil_check = Image.open(io.BytesIO(image_bytes))
                w, h = pil_check.size
            except Exception as exc:
                self._send_json(
                    {"error": f"Cannot decode image: {exc}", "run_id": run_id}, 400
                )
                return

            max_pixels = int(os.environ.get("ENVISIONER_MAX_PIXELS", MAX_IMAGE_DIM**2))
            if w*h > max_pixels:
                self._send_json({"error": f"Image exceeds {max_pixels:,} pixels. Reduce the resolution and retry.",
                                 "run_id": run_id}, 400)
                return
            if w > MAX_IMAGE_DIM or h > MAX_IMAGE_DIM:
                self._send_json(
                    {
                        "error": (
                            f"Image dimensions {w}×{h} exceed maximum "
                            f"{MAX_IMAGE_DIM}×{MAX_IMAGE_DIM}"
                        ),
                        "run_id": run_id,
                    },
                    400,
                )
                return

            # --- Run inference ---
            try:
                result = self.convert(image_bytes, filename)
            except Exception as exc:
                import traceback
                traceback.print_exc()
                self._send_json(
                    {"error": f"Inference error: {exc}", "run_id": run_id}, 500
                )
                return

        finally:
            shutil.rmtree(tmpdir, ignore_errors=True)

        self._send_json(result, 200)
