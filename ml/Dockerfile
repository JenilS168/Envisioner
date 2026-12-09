FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HOST=0.0.0.0 \
    PORT=7437 \
    ENVISIONER_ALLOWED_ORIGINS="*"

WORKDIR /app

COPY requirements-cpu.txt ./requirements-cpu.txt
RUN pip install --no-cache-dir -r requirements-cpu.txt

COPY . .

EXPOSE 7437

CMD ["python", "server.py", "--device", "cpu", "--host", "0.0.0.0"]
