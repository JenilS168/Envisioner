FROM python:3.11-slim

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

COPY requirements-cpu.txt ./requirements-cpu.txt
RUN pip install --no-cache-dir -r requirements-cpu.txt

COPY . .
RUN cd /app/models && sha256sum --check SHA256SUMS && cd phase2 && \
    sha256sum --check SHA256SUMS SHA256SUMS.v11 SHA256SUMS.v12 SHA256SUMS.v14 SHA256SUMS.v15 SHA256SUMS.v16

EXPOSE 7860

CMD ["python", "server.py", "--device", "cpu", "--host", "0.0.0.0"]
