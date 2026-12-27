FROM python:3.11-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HOST=0.0.0.0 \
    PORT=7860 \
    ENVISIONER_CPU_THREADS=1 \
    OMP_NUM_THREADS=1 \
    OMP_THREAD_LIMIT=1 \
    MALLOC_ARENA_MAX=2 \
    ENVISIONER_MAX_PIXELS=16000000 \
    ENVISIONER_BACKEND=onnx \
    ENVISIONER_ALLOWED_ORIGINS="*"

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    libgomp1 libtesseract-dev libleptonica-dev pkg-config g++ \
    libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

FROM runtime AS candidate17
COPY requirements-v17.txt ./
RUN pip install --no-cache-dir -r requirements-v17.txt
COPY server17.py v17_contract.py fields17.py vector17.py text17.py stairs17.py turning_stairs.py conversion_http.py preprocessing.py band_geometry.py plan_text.py wallgraph.py ./
COPY models/v17/ ./models/v17/
COPY ocrdata/ ./ocrdata/
COPY training/verify17.py ./
RUN cd /app/models/v17 && sha256sum --check SHA256SUMS && test -s NOTICE.md && \
    test "$(find . -type f | wc -l)" -eq 5 && cd /app && \
    python verify17.py && \
    python -c 'import server17, tesserocr; server17.engine("fields"); server17.engine("bands")'
EXPOSE 7860
CMD ["python", "server17.py", "--device", "cpu", "--host", "0.0.0.0"]

# Keep the verified service as the default until all v17 gates pass.
FROM runtime AS v16
COPY requirements-cpu.txt ./requirements-cpu.txt
RUN pip install --no-cache-dir -r requirements-cpu.txt

COPY *.py ./
COPY symbols/ ./symbols/
COPY models/phase2/ ./models/phase2/
COPY models/SHA256SUMS models/*.pt models/*.pkl models/*.npz ./models/
COPY ocrdata/ ./ocrdata/
RUN cd /app/models && sha256sum --check SHA256SUMS && cd phase2 && \
    sha256sum --check SHA256SUMS SHA256SUMS.v11 SHA256SUMS.v12 SHA256SUMS.v14 SHA256SUMS.v15 SHA256SUMS.v16

EXPOSE 7860

CMD ["python", "server.py", "--device", "cpu", "--host", "0.0.0.0"]
